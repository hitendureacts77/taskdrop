-- Admin v2 testing pass 1, bugs B1 and B2 (29 Nov).
--
-- B1 (High). "Pause all money" (migration 195) stopped Plan B checkout and Plan B releases, but a worker could
-- still ask for a withdrawal while it was on: request_withdrawal never read money_paused. Now:
--   * request_withdrawal refuses while paused, before anything is debited;
--   * claim_payout_for_sending hands nothing to RazorpayX while paused (a withdrawal asked for before the
--     stop stays 'requested' and goes out when money is switched back on, the same as a Plan B release);
--   * pay_task_from_wallet (the old wallet flow) refuses while paused, with the words checkout uses.
-- Money that has already arrived (credit_topup, fund_task_from_payment, activate_promotion_from_payment,
-- plan_b_mark_paid) is still booked while paused: refusing it would lose track of money already taken.
-- New Payment Links (top-up, promotion, old-flow task payment) are refused in the razorpay function.
--
-- B2. "Pay the worker" on a dispute told the worker "<poster> approved your work" (the generic COMPLETED
-- notice) and told the poster nothing. admin_resolve_dispute now tells both people "The problem was decided"
-- with the reason, both ways, matching the split decision (migration 255); the generic "approved your work"
-- notice is no longer sent for a task that leaves DISPUTED, because TaskDrop decided it, not the poster.
-- Forward-only; bodies are the live ones (195 / 176) with only the marked lines added.

-- ---- B1: withdrawals --------------------------------------------------------------------------
create or replace function public.request_withdrawal(p_amount_minor bigint, p_destination text default null::text, p_destination_id uuid default null::uuid)
 returns public.payouts
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_me      uuid := auth.uid();
  v_balance bigint;
  v_min     bigint := private.setting_num('min_withdraw_minor', 10000)::bigint;
  v_max     bigint := private.setting_num('max_withdraw_minor', 10000000)::bigint;
  v_dest    public.payout_destinations;
  v_label   text;
  v_row     public.payouts;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;
  -- 256: the admin's "Pause all money" stops withdrawals too.
  if private.money_paused() then
    raise exception 'Withdrawals are paused for a few minutes. Nothing was taken from your earnings. Please try again soon.';
  end if;
  if exists (select 1 from public.user_suspensions where user_id = v_me and lifted_at is null) then
    raise exception 'Your account is suspended. Contact support.';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'Enter an amount to withdraw';
  end if;
  if p_amount_minor < v_min then
    raise exception 'The minimum withdrawal is % rupees', (v_min / 100);
  end if;
  if p_amount_minor > v_max then
    raise exception 'The most you can withdraw at once is % rupees', (v_max / 100);
  end if;

  if p_destination_id is not null then
    select * into v_dest from public.payout_destinations where id = p_destination_id and user_id = v_me;
    if not found then
      raise exception 'Choose one of your saved bank accounts or UPI IDs';
    end if;
    if v_dest.kind = 'bank' and coalesce(btrim(v_dest.account_name), '') = '' then
      raise exception 'Add the account holder''s name to this bank account first';
    end if;
    v_label := case
      when v_dest.kind = 'upi' then 'UPI · ' || v_dest.upi_id
      else 'Bank · ' || coalesce(v_dest.account_name, '') || ' · ••••' || right(coalesce(v_dest.account_number, ''), 4)
    end;
  else
    if not exists (select 1 from public.payout_destinations where user_id = v_me) then
      raise exception 'Add a bank account or UPI ID before withdrawing';
    end if;
    v_label := nullif(btrim(coalesce(p_destination, '')), '');
    if v_label is null then
      raise exception 'Choose the bank account or UPI ID to send the money to';
    end if;
  end if;

  select balance_minor into v_balance from public.wallets where user_id = v_me for update;
  if not found then
    raise exception 'No wallet found';
  end if;
  if v_balance < p_amount_minor then
    raise exception 'That is more than your earnings available to withdraw';
  end if;

  update public.wallets set balance_minor = balance_minor - p_amount_minor, updated_at = now() where user_id = v_me;

  insert into public.payouts (user_id, amount_minor, destination, destination_id)
  values (v_me, p_amount_minor, v_label, p_destination_id)
  returning * into v_row;

  return v_row;
end;
$function$;

create or replace function public.claim_payout_for_sending(p_payout_id uuid)
 returns public.payouts
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_row public.payouts;
begin
  if auth.uid() is not null and not private.is_admin() then
    raise exception 'Only the platform sends withdrawals';
  end if;
  -- 256: nothing goes out while money is paused; the withdrawal waits as 'requested'.
  if private.money_paused() then
    return null;
  end if;

  update public.payouts
     set status = 'processing',
         attempts = attempts + 1,
         last_attempt_at = now(),
         updated_at = now()
   where id = p_payout_id
     and via = 'razorpayx'
     and destination_id is not null
     and (
       status = 'requested'
       or (status = 'processing'
           and provider_payout_id is null
           and attempts < 5
           and (last_attempt_at is null or last_attempt_at < now() - interval '2 minutes'))
     )
  returning * into v_row;
  return v_row;
end;
$function$;

-- ---- B1: the old wallet flow's "pay from wallet" --------------------------------------------------
create or replace function public.pay_task_from_wallet(p_task_id uuid)
 returns public.tasks
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_poster uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if private.plan_b_on() then
    raise exception 'Pay for this task at checkout. Paying from the wallet has closed.';
  end if;
  -- 256: the same stop and words as Plan B checkout.
  if private.money_paused() then
    raise exception 'Payments are paused for a few minutes. Nothing was charged. Please try again soon.';
  end if;
  select poster_id into v_poster from public.tasks where id = p_task_id;
  if v_poster is null then raise exception 'That task no longer exists'; end if;
  if v_poster <> auth.uid() then raise exception 'Only the poster pays for a task'; end if;
  return private.fund_task_from_wallet(p_task_id);
end;
$function$;

-- ---- B2: TaskDrop's dispute decision tells both people ----------------------------------------
create or replace function public.admin_resolve_dispute(p_task_id uuid, p_outcome text, p_note text default null::text)
 returns public.tasks
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_task       public.tasks;
  v_assign     public.assignments;
  v_net        bigint := 0;
  v_back       bigint := 0;
  v_clear_days numeric := private.setting_num('clearing_period_days', 0);
  v_hold       public.task_holds;
  v_plan_b     boolean := false;
  v_title      text;
  v_reason     text;
begin
  perform private.assert_not_money_blind();
  perform private.assert_money_staff();
  if not private.is_admin() then
    raise exception 'Admins only';
  end if;
  if p_outcome not in ('worker', 'poster') then
    raise exception 'Resolve in favour of the worker or the poster';
  end if;

  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then
    raise exception 'That task no longer exists';
  end if;
  if v_task.status <> 'DISPUTED' then
    raise exception 'That task is not disputed';
  end if;

  select * into v_assign from public.assignments a
   where a.task_id = p_task_id and a.status in ('started', 'assigned')
   order by (a.status = 'started') desc, a.created_at desc
   limit 1;

  v_hold := private.task_hold(p_task_id);

  if v_hold.id is not null and v_hold.status = 'held' then
    v_plan_b := true;
    if p_outcome = 'worker' then
      if v_assign.id is null then raise exception 'No worker on this task to pay'; end if;
      perform private.plan_b_ask_release(p_task_id);
      v_net := v_hold.worker_share_minor;
      update public.assignments set status = 'released' where id = v_assign.id;
      update public.tasks
         set status = 'COMPLETED', completed_at = now(), clear_at = now(), cleared_at = now(), updated_at = now()
       where id = p_task_id;
    else
      perform private.plan_b_ask_refund(p_task_id, 0);
      v_back := v_hold.charged_minor;
      update public.assignments set status = 'refunded'
       where task_id = p_task_id and status in ('assigned', 'started');
      update public.tasks
         set status = 'CANCELLED', completed_at = now(), updated_at = now()
       where id = p_task_id;
      insert into public.cancellations_log (task_id, cancelled_by, reason, phase, locked_minor, penalty_or_refund_minor)
      values (p_task_id, 'poster', 'normal', 'DISPUTED', v_task.locked_minor, 0);
    end if;
  elsif p_outcome = 'worker' then
    if v_task.funded_at is null then
      raise exception 'Nothing was paid for this job, so there is nothing to pay the worker';
    end if;
    if v_assign.id is null then
      raise exception 'No worker on this task to pay';
    end if;

    v_net := round(coalesce(v_task.locked_minor, 0) * (1 - private.setting_num('worker_commission_pct', 0.20)));
    -- Never more than the money paid in for this job covers.
    v_net := private.cap_worker_net(p_task_id, v_net, v_assign.escrow_minor, v_task.locked_minor);
    insert into public.wallets (user_id) values (v_assign.worker_id) on conflict (user_id) do nothing;
    update public.assignments set status = 'released' where id = v_assign.id;

    if v_clear_days <= 0 then
      update public.wallets set balance_minor = balance_minor + v_net, updated_at = now()
       where user_id = v_assign.worker_id;
      update public.tasks
         set status = 'COMPLETED', completed_at = now(), clear_at = now(), cleared_at = now(), updated_at = now()
       where id = p_task_id;
    else
      update public.wallets set clearing_minor = clearing_minor + v_net, updated_at = now()
       where user_id = v_assign.worker_id;
      update public.tasks
         set status = 'COMPLETED',
             completed_at = now(),
             clear_at = now() + make_interval(days => v_clear_days::int),
             updated_at = now()
       where id = p_task_id;
    end if;
  else
    v_back := case
      when v_task.funded_via = 'wallet' and v_task.wallet_refunded_at is null then coalesce(v_task.funded_minor, 0)
      when v_task.funding_payment_id is not null then coalesce((
        select greatest(p.amount_minor - p.refunded_minor, 0) from public.payments p where p.id = v_task.funding_payment_id), 0)
      else 0
    end;

    update public.assignments set status = 'refunded'
     where task_id = p_task_id and status in ('assigned', 'started');

    update public.tasks
       set status = 'CANCELLED', completed_at = now(), updated_at = now()
     where id = p_task_id;

    insert into public.cancellations_log (task_id, cancelled_by, reason, phase, locked_minor, penalty_or_refund_minor)
    values (p_task_id, 'poster', 'normal', 'DISPUTED', v_task.locked_minor, 0);
  end if;

  insert into public.dispute_decisions (task_id, decided_by, outcome, note, worker_paid_minor, poster_refunded_minor)
  values (p_task_id, auth.uid(), p_outcome, nullif(btrim(coalesce(p_note, '')), ''), v_net, v_back);

  -- 256 (B2): both people hear TaskDrop's decision and why, as for a split (migration 255).
  v_title := private.label(v_task.title);
  v_reason := case when nullif(btrim(coalesce(p_note, '')), '') is null then ''
                   else ' Reason: ' || left(btrim(p_note), 200) end;
  if p_outcome = 'worker' then
    perform private.notify(v_assign.worker_id, 'dispute', 'The problem was decided: you are paid',
      v_title || ': TaskDrop decided this dispute for you. ' || private.rupees(v_net) || ' is being sent to you.' || v_reason,
      p_task_id);
    perform private.notify(v_task.poster_id, 'dispute', 'The problem was decided: the worker is paid',
      v_title || ': TaskDrop decided this dispute. The work stands, so the worker is paid.' || v_reason, p_task_id);
  else
    perform private.notify(v_task.poster_id, 'dispute', 'The problem was decided: refund',
      v_title || ': TaskDrop decided this dispute for you. ' || private.rupees(v_back) || ' comes back to '
        || case when v_plan_b then 'the card or UPI you paid with.' else 'you.' end || v_reason, p_task_id);
    perform private.notify(v_assign.worker_id, 'dispute', 'The problem was decided: refund',
      v_title || ': TaskDrop decided this dispute. The poster gets their money back, so this job is not paid.' || v_reason,
      p_task_id);
  end if;

  select * into v_task from public.tasks where id = p_task_id;
  return v_task;
end;
$function$;
revoke all on function public.admin_resolve_dispute(uuid, text, text) from public, anon;
grant execute on function public.admin_resolve_dispute(uuid, text, text) to authenticated;

-- ---- B2: the generic "approved your work" notice is not sent for TaskDrop's decision ----------------
-- Body from migration 176 (identical to the live one); only the COMPLETED branch changes.
create or replace function private.on_task_changed()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_worker uuid;
  v_live   uuid;
  v_closer uuid;
  v_task   text;
  v_cust   text;
begin
  if coalesce(current_setting('taskdrop.hunt_accept', true), '') <> '' then return new; end if;
  -- Set here, not in DECLARE: an error there would not be caught by the handler
  -- below, and wording must never block a task from changing state.
  v_task := private.label(new.title);
  v_cust := private.who(new.poster_id, 'The customer');

  if new.status = 'LOCKED' and old.status is distinct from 'LOCKED' then
    select b.worker_id into v_worker from public.bids b where b.id = new.locked_bid_id;
    perform private.notify(v_worker, 'picked', v_cust || ' picked you',
      'For ' || v_task || '. You can start once they have paid.', new.id);
  end if;

  if new.funded_at is not null and old.funded_at is null then
    perform private.notify(private.task_live_worker(new.id), 'funded', v_cust || ' has paid. You can start',
      v_task || ': your payment is held safely until the work is approved.', new.id);
  end if;

  if new.status is distinct from old.status then
    -- W2: notices to the worker go only to a live one. The poster's lines name the live worker,
    -- or the one who just left.
    v_live := private.task_live_worker(new.id);
    v_worker := coalesce(v_live, private.task_worker(new.id));
    -- A task closing tells the worker it had at that moment (their assignment may already be
    -- 'refunded'), and no one if it was already back to OPEN.
    v_closer := coalesce(v_live, case when old.status <> 'OPEN' then private.task_worker(new.id) end);
    case new.status
      when 'TASK_STARTED' then
        perform private.notify(new.poster_id, 'started',
          private.who(v_worker, 'Your worker') || ' started your task',
          v_task || ' is now in progress.', new.id);
      when 'WORK_DONE' then
        perform private.notify(new.poster_id, 'submitted',
          private.who(v_worker, 'Your worker') || ' sent in the work',
          'For ' || v_task || '. Approve it to pay them, or ask for changes.', new.id);
      when 'REVISION_REQUESTED' then
        perform private.notify(v_live, 'revision', v_cust || ' asked for changes',
          'On ' || v_task || '. Open it to see what to fix, then send it again.', new.id);
      when 'COMPLETED', 'AUTO_COMPLETED' then
        if old.status = 'DISPUTED' then
          -- 256 (B2): TaskDrop decided it, not the poster; the decision sends its own notice to both.
          null;
        elsif new.status = 'AUTO_COMPLETED' then
          perform private.notify(v_live, 'released', 'Your work was approved',
            v_task || ': approved automatically. Your earnings will show in your wallet soon.', new.id);
        else
          perform private.notify(v_live, 'released', v_cust || ' approved your work',
            v_task || ': your earnings will show in your wallet soon.', new.id);
        end if;
      when 'CANCELLED' then
        -- Whoever did not cancel it is the one who needs telling; both hear it,
        -- which is harmless for the person who pressed the button.
        perform private.notify(v_closer, 'cancelled', 'Task cancelled',
          v_task || ' was cancelled. You can offer on other tasks.', new.id);
        perform private.notify(new.poster_id, 'cancelled', 'Task cancelled',
          v_task || ' was cancelled.', new.id);
      when 'DISPUTED' then
        perform private.notify(v_closer, 'dispute', 'A problem was reported',
          'On ' || v_task || '. Our team is looking into it and will update you here.', new.id);
        perform private.notify(new.poster_id, 'dispute', 'A problem was reported',
          'On ' || v_task || '. Our team is looking into it and will update you here.', new.id);
      when 'OPEN' then
        if old.status in ('LOCKED', 'TASK_STARTED', 'OVERDUE') then
          perform private.notify(new.poster_id, 'reopened',
            private.who(private.task_worker(new.id), 'Your worker') || ' left your task',
            v_task || ' is open again, so new offers can come in.', new.id);
        end if;
      else
        null;
    end case;
  end if;
  return new;
exception when others then
  return new;
end;
$$;
