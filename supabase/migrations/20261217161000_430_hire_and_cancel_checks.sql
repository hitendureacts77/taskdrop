-- 430: checks when hiring and cancelling.
--
--   1. An invite keeps the total the customer was shown, also when the service fee changes before it is accepted.
--   2. Nobody is hired, invited or auto-hired on a finish date that has passed.
--   3. The customer cannot cancel work that has been sent, unless the worker is late (335). They answer it instead.
--   4. A new account's limit counts only the jobs a worker finished, not ones they left.
--   5. A post our team has hidden takes no offers, hires, invites or promotions, and a running promotion stops showing it.
--   6. A deleted person cannot be hired or invited.
--
-- Each function is its latest version (050, 133, 332, 337, 339, 340, 407) with the lines marked 430 added and
-- search_path emptied. Same signatures and grants. Forward-only, safe to run twice, no data change.
-- supabase/tests/hire_and_cancel_430.test.sql.

-- ---------------------------------------------------------------------------------------------------------- hiring --

create or replace function public.lock_bid(
  p_bid_id uuid,
  p_payout_mode public.payout_mode,
  p_expected_price_minor bigint,
  p_check_due boolean,
  p_expected_due_at timestamptz
)
returns public.tasks
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_bid    public.bids;
  v_task   public.tasks;
  v_fee    numeric;
  v_escrow bigint;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into v_bid from public.bids where id = p_bid_id;
  if not found then raise exception 'Quote not found'; end if;

  select * into v_task from public.tasks where id = v_bid.task_id for update;
  if v_task.poster_id <> auth.uid() then raise exception 'Only the poster can lock a quote'; end if;
  if v_task.status <> 'OPEN' then raise exception 'This task is no longer open'; end if;

  -- 430: not on a task our team has hidden.
  if private.task_is_hidden(v_task.id) then
    raise exception 'Our team has hidden this task, so you cannot hire on it. Contact support if you think this is a mistake.';
  end if;

  -- B53: hold the offer still and read its price again, so an edit cannot slip in between.
  select * into v_bid from public.bids where id = p_bid_id for update;
  if not found then raise exception 'Quote not found'; end if;

  if v_bid.price_minor is null or v_bid.price_minor <= 0 then
    raise exception 'That quote has no valid price';
  end if;
  if p_expected_price_minor is not null and v_bid.price_minor <> p_expected_price_minor then
    raise exception 'The offer changed. Please review the new price.';
  end if;
  -- 227: the same for the finish date (read under the same row lock).
  if coalesce(p_check_due, false)
     and date_trunc('second', v_bid.proposed_due_at) is distinct from date_trunc('second', p_expected_due_at) then
    raise exception 'The helper changed their finish time. Please look again.';
  end if;

  -- B61: no hiring across a block, and no hiring a suspended person.
  if private.blocked_between(v_task.poster_id, v_bid.worker_id) then
    raise exception 'You cannot hire this person.';
  end if;
  if exists (select 1 from public.user_suspensions s
              where s.user_id = v_bid.worker_id and s.lifted_at is null)
     or exists (select 1 from public.profiles p where p.id = v_bid.worker_id and p.deleted_at is not null) then -- 430
    raise exception 'This worker cannot be hired right now.';
  end if;

  -- 430: the date that will apply has passed: the worker would be late from the first minute.
  if v_task.hunt_window is null and coalesce(v_bid.proposed_due_at, v_task.due_at) <= now() then
    if v_bid.proposed_due_at is not null then
      raise exception 'The finish date on this offer has passed, so ask the worker for a new date before you hire them.';
    end if;
    raise exception 'The finish date of this task has passed, so pick a new date and then hire.';
  end if;

  -- 337: a Hunt hires only through hunt_accept_find, so a payment always belongs to one find.
  if v_task.hunt_window is not null and coalesce(current_setting('taskdrop.hunt_accept', true), '') = '' then
    raise exception 'This is a Hunt: accept a find instead';
  end if;

  v_fee := private.setting_num('poster_service_fee_pct', 0.03);
  v_escrow := round(v_bid.price_minor * (1 + v_fee));
  if v_escrow <= 0 then raise exception 'That quote has no valid price'; end if;

  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, payout_mode)
  values (v_task.id, v_bid.id, v_bid.worker_id, v_escrow, p_payout_mode)
  on conflict (task_id, worker_id) do update
    set escrow_minor = excluded.escrow_minor, status = 'assigned', created_at = now();

  update public.bids set is_locked = true where id = v_bid.id;

  update public.tasks
     set status = 'LOCKED',
         locked_bid_id = v_bid.id,
         locked_minor = v_bid.price_minor,
         payout_mode = p_payout_mode
   where id = v_task.id;

  -- 195: opens a hold; the poster pays for this task at the payment company next.
  perform private.plan_b_open_hold(v_task.id);
  select * into v_task from public.tasks where id = v_task.id;
  return v_task;
end $function$;

create or replace function private.auto_accept_bid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task   public.tasks;
  v_fee    numeric;
  v_escrow bigint;
  v_mode   public.payout_mode;
begin
  select * into v_task from public.tasks where id = new.task_id for update;
  if not found
     or v_task.assignment_mode <> 'auto'
     or v_task.status <> 'OPEN'
     or new.price_minor is null
     or new.price_minor <= 0
     or new.price_minor > v_task.benchmark_minor
     -- 331: they ask for a later date than the poster's: the poster decides.
     or new.proposed_due_at > v_task.due_at
     -- 430: the date that will apply has passed: the poster decides.
     or coalesce(new.proposed_due_at, v_task.due_at) <= now()
     or private.blocked_between(v_task.poster_id, new.worker_id)
     or exists (select 1 from public.user_suspensions s
                 where s.user_id = new.worker_id and s.lifted_at is null)
     or not private.payee_ready(new.worker_id) then
    return new;
  end if;

  v_fee := private.setting_num('poster_service_fee_pct', 0.03);
  v_escrow := round(new.price_minor * (1 + v_fee));
  v_mode := coalesce(v_task.payout_mode, 'one_time');

  if v_escrow <= 0 then
    return new;
  end if;

  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, payout_mode)
  values (v_task.id, new.id, new.worker_id, v_escrow, v_mode)
  on conflict (task_id, worker_id) do update
    set escrow_minor = excluded.escrow_minor, status = 'assigned', created_at = now();

  update public.bids set is_locked = true where id = new.id;

  update public.tasks
     set status = 'LOCKED',
         locked_bid_id = new.id,
         locked_minor = new.price_minor,
         payout_mode = v_mode
   where id = v_task.id;

  perform private.plan_b_open_hold(v_task.id);
  perform private.notify(v_task.poster_id, 'auto_locked', 'Offer accepted: pay to start',
    private.who(new.worker_id, 'The worker') || ' will do ' || private.label(v_task.title)
      || '. Pay for this task so they can start. The money is held until you approve.', v_task.id);
  return new;
exception when others then
  return new;
end;
$$;

create or replace function public.plan_b_invite(p_task_id uuid, p_bid_ids uuid[], p_prices bigint[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me    uuid := auth.uid();
  v_task  public.tasks;
  v_fund  public.task_funds;
  v_bid   public.bids;
  v_amt   record;
  v_max   integer := greatest(1, least(private.setting_num('plan_b_max_invites', 5)::int, 10));
  v_top   bigint := 0;
  v_n     integer;
  v_live  integer;
  -- 332: what a new account may have on one task (133). The worker's accept runs into the same limit.
  v_cap   bigint := private.new_account_cap(auth.uid(), private.setting_int('new_account_max_task_minor', 500000));
  i       integer;
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  if not private.plan_b_on() then raise exception 'Invites need pay-per-task payments, which are not on yet.'; end if;
  if private.money_paused() then
    raise exception 'Payments are paused for a few minutes. Nothing was charged. Please try again soon.';
  end if;
  v_n := coalesce(array_length(p_bid_ids, 1), 0);
  if v_n = 0 then raise exception 'Pick at least one offer to invite.'; end if;
  if v_n <> coalesce(array_length(p_prices, 1), 0) then raise exception 'Each offer needs the price you saw.'; end if;
  if v_n <> (select count(distinct x) from unnest(p_bid_ids) x) then raise exception 'The same offer was picked twice.'; end if;

  select * into v_task from public.tasks where id = p_task_id for update;
  if not found or v_task.poster_id is distinct from v_me then raise exception 'Only the poster can invite helpers.'; end if;
  if v_task.status <> 'OPEN' then raise exception 'This task is no longer open'; end if;
  -- 430: not on a task our team has hidden.
  if private.task_is_hidden(v_task.id) then
    raise exception 'Our team has hidden this task, so you cannot hire on it. Contact support if you think this is a mistake.';
  end if;
  if exists (select 1 from public.task_holds h where h.task_id = p_task_id and h.status in ('awaiting_payment', 'held')) then
    raise exception 'Someone is already hired on this task.';
  end if;

  v_fund := private.live_fund(p_task_id);
  if v_fund.status = 'capture_asked' then raise exception 'A helper already accepted this task.'; end if;
  if v_fund.status = 'awaiting_payment' then
    -- Nothing paid yet: the new pick replaces the old one.
    update public.task_funds set status = 'cancelled', settled_at = now(), updated_at = now() where id = v_fund.id;
    update public.task_invites set status = 'cancelled', updated_at = now()
     where fund_id = v_fund.id and status = 'waiting_payment';
    select * into v_fund from public.task_funds where false;
  end if;

  -- Check every offer under its row lock, and price it the way lock_bid does.
  for i in 1 .. v_n loop
    select * into v_bid from public.bids where id = p_bid_ids[i] for update;
    if not found or v_bid.task_id <> p_task_id then raise exception 'Quote not found'; end if;
    if v_bid.price_minor is null or v_bid.price_minor <= 0 then raise exception 'That quote has no valid price'; end if;
    if p_prices[i] is null or v_bid.price_minor <> p_prices[i] then
      raise exception 'The offer changed. Please review the new price.';
    end if;
    if v_bid.worker_id = v_me then raise exception 'You cannot invite yourself.'; end if;
    if private.blocked_between(v_me, v_bid.worker_id) then raise exception 'You cannot hire this person.'; end if;
    if exists (select 1 from public.user_suspensions s where s.user_id = v_bid.worker_id and s.lifted_at is null)
       or exists (select 1 from public.profiles p where p.id = v_bid.worker_id and p.deleted_at is not null) then -- 430
      raise exception 'This worker cannot be hired right now.';
    end if;
    -- 430: the date that will apply has passed: the invite could not be accepted.
    if v_task.hunt_window is null and coalesce(v_bid.proposed_due_at, v_task.due_at) <= now() then
      if v_bid.proposed_due_at is not null then
        raise exception 'The finish date on this offer has passed, so ask the worker for a new date before you invite them.';
      end if;
      raise exception 'The finish date of this task has passed, so pick a new date and then invite.';
    end if;
    -- 332: refuse now what could never be accepted, before anything is paid.
    if v_cap is not null and greatest(v_bid.price_minor, coalesce(v_task.benchmark_minor, 0)) > v_cap then
      raise exception 'Your account is new, so for now you can hire for up to % a task. Invite someone with a lower offer. The limit grows as you finish tasks.',
        private.rupees(v_cap);
    end if;
    if private.crew_hired_elsewhere(p_task_id, v_bid.worker_id) then
      raise exception 'This worker is already hired for another spot on this task.';
    end if;
    select * into v_amt from private.plan_b_amounts(v_bid.price_minor);
    if v_fund.id is not null and v_amt.charged > v_fund.amount_minor then
      raise exception 'This offer costs more than you paid. Cancel the invites and pay again to invite it.';
    end if;
    v_top := greatest(v_top, v_amt.charged);
  end loop;

  if v_fund.id is null then
    insert into public.task_funds (task_id, poster_id, provider, amount_minor, expires_at)
    values (p_task_id, v_me, private.money_provider(), v_top,
            now() + make_interval(hours => private.setting_num('plan_b_unpaid_hours', 24)::int))
    returning * into v_fund;
  end if;

  select count(*) into v_live from public.task_invites
   where fund_id = v_fund.id and status in ('waiting_payment', 'invited');
  if v_live + v_n > v_max then raise exception 'You can invite up to % helpers at a time.', v_max; end if;

  for i in 1 .. v_n loop
    select * into v_bid from public.bids where id = p_bid_ids[i];
    select * into v_amt from private.plan_b_amounts(v_bid.price_minor);
    insert into public.task_invites (fund_id, task_id, bid_id, worker_id, offer_minor, charged_minor, status,
                                     proposed_due_at, due_saved)
    values (v_fund.id, p_task_id, v_bid.id, v_bid.worker_id, v_bid.price_minor, v_amt.charged,
            case when v_fund.status = 'authorized' then 'invited' else 'waiting_payment' end,
            v_bid.proposed_due_at, true)
    on conflict (fund_id, worker_id) do update
      set bid_id = excluded.bid_id, offer_minor = excluded.offer_minor, charged_minor = excluded.charged_minor,
          status = excluded.status, proposed_due_at = excluded.proposed_due_at, due_saved = true, updated_at = now();
    if v_fund.status = 'authorized' then
      perform private.notify(v_bid.worker_id, 'task_invite', 'You''re invited: first to accept gets it',
        'The poster of ' || private.label(v_task.title) || ' paid and invited you. The money is ready. Tap Accept to take the task.',
        p_task_id);
    end if;
  end loop;

  return public.my_task_invites(p_task_id);
end;
$$;

create or replace function public.plan_b_accept_invite(p_task_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me     uuid := auth.uid();
  v_task   public.tasks;
  v_fund   public.task_funds;
  v_inv    public.task_invites;
  v_amt    record;
  v_hold   uuid;
  v_own    timestamptz;
  r        record;
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then raise exception 'That task no longer exists'; end if;
  select * into v_fund from public.task_funds
   where task_id = p_task_id and status in ('authorized', 'capture_asked') for update;
  select * into v_inv from public.task_invites where fund_id = v_fund.id and worker_id = v_me for update;
  if v_inv.fund_id is null then raise exception 'This invite is not open any more.'; end if;
  if v_fund.status = 'capture_asked' or v_inv.status = 'lost' then
    raise exception 'Someone else accepted first. Keep an eye out for the next one.';
  end if;
  if v_inv.status <> 'invited' then raise exception 'This invite is not open any more.'; end if;
  if v_fund.expires_at <= now() then raise exception 'This invite has ended.'; end if;
  if v_task.status <> 'OPEN' then raise exception 'This task is no longer open'; end if;
  if private.task_is_hidden(p_task_id) then raise exception 'This task is not available any more.'; end if; -- 430
  if private.money_paused() then
    raise exception 'Payments are paused for a few minutes. Please try again soon.';
  end if;
  if not private.payee_ready(v_me) then
    raise exception 'Add your UPI or bank first, then accept.'
      using hint = 'The money goes to your account, so it has to be set up before you can take the task.';
  end if;
  if private.blocked_between(v_task.poster_id, v_me) then raise exception 'You cannot take this task.'; end if;
  if exists (select 1 from public.user_suspensions s where s.user_id = v_me and s.lifted_at is null) then
    raise exception 'Your account cannot take tasks right now.';
  end if;
  if private.crew_hired_elsewhere(p_task_id, v_me) then
    raise exception 'You are already hired for another spot on this task, so you cannot take this one too.';
  end if;
  -- The offer must still be the one the poster invited, at that price and (332) that finish date.
  if not exists (select 1 from public.bids b where b.id = v_inv.bid_id and b.worker_id = v_me
                    and b.price_minor = v_inv.offer_minor
                    and (not v_inv.due_saved or b.proposed_due_at is not distinct from v_inv.proposed_due_at)) then
    raise exception 'Your offer changed after the invite. Ask the customer to invite you again.';
  end if;

  -- 430: the date that will apply has passed: they would be late from the first minute.
  select b.proposed_due_at into v_own from public.bids b where b.id = v_inv.bid_id;
  if v_own <= now() then
    raise exception 'The finish date on your offer has passed, so pick a new date and ask the customer to invite you again.';
  end if;
  if v_own is null and v_task.due_at <= now() then
    raise exception 'The finish date of this task has passed, so ask the customer for a new date.';
  end if;

  select * into v_amt from private.plan_b_amounts(v_inv.offer_minor);
  -- 430: the customer pays what they were shown when they invited, also when the service fee has changed since.
  v_amt.charged := v_inv.charged_minor;
  v_amt.fee := v_inv.charged_minor - v_inv.offer_minor;
  v_amt.worker_share := least(v_amt.worker_share, v_inv.charged_minor);

  -- 332: the others have lost before the task locks, so on a crew their offers can move to another open spot.
  update public.task_invites set status = 'lost', updated_at = now()
   where fund_id = v_fund.id and status = 'invited' and worker_id <> v_me;

  -- The hire, as lock_bid makes it.
  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, payout_mode)
  values (p_task_id, v_inv.bid_id, v_me, v_amt.charged, coalesce(v_task.payout_mode, 'one_time'))
  on conflict (task_id, worker_id) do update
    set escrow_minor = excluded.escrow_minor, status = 'assigned', created_at = now();
  update public.bids set is_locked = true where id = v_inv.bid_id;
  update public.tasks
     set status = 'LOCKED', locked_bid_id = v_inv.bid_id, locked_minor = v_inv.offer_minor,
         payout_mode = coalesce(v_task.payout_mode, 'one_time')
   where id = p_task_id;

  -- Its hold waits for the capture. No expiry: the round's own clock covers it. It gets the order id only
  -- when the capture is recorded, so Razorpay's own "captured" message cannot mark it paid before the
  -- worker's held transfer exists (plan_b_mark_paid answers 'unknown' for the round's order until then).
  insert into public.task_holds (task_id, poster_id, worker_id, provider, offer_minor, charged_minor,
                                 fee_minor, commission_minor, worker_share_minor)
  values (p_task_id, v_task.poster_id, v_me, v_fund.provider, v_inv.offer_minor, v_amt.charged,
          v_amt.fee, v_amt.commission, v_amt.worker_share)
  returning id into v_hold;

  update public.task_funds
     set status = 'capture_asked', winner_id = v_me, hold_id = v_hold, capture_key = 'capture:' || id,
         updated_at = now()
   where id = v_fund.id;
  update public.task_invites set status = 'accepted', updated_at = now() where fund_id = v_fund.id and worker_id = v_me;

  for r in
    -- An offer that moved to another spot had its own notice.
    select i.worker_id from public.task_invites i join public.bids b on b.id = i.bid_id
     where i.fund_id = v_fund.id and i.status = 'lost' and b.task_id = p_task_id
  loop
    perform private.notify(r.worker_id, 'invite_lost', 'Someone else took it',
      'Another helper accepted ' || private.label(v_task.title) || ' first. Keep an eye out for the next one.', p_task_id);
  end loop;

  perform private.notify(v_task.poster_id, 'invite_accepted', 'Accepted: your helper is on it',
    private.who(v_me, 'A helper') || ' accepted ' || private.label(v_task.title)
      || '. Your payment is now held safely until you approve the work.', p_task_id);
  perform private.emit_event('money.move', jsonb_build_object('fund_id', v_fund.id, 'task_id', p_task_id, 'move', 'capture'));
  return jsonb_build_object('ok', true, 'status', 'accepted', 'fund_id', v_fund.id, 'hold_id', v_hold);
end;
$$;

-- -------------------------------------------------------------------------------------------- the customer cancels --

create or replace function public.cancel_task(p_task_id uuid, p_reason text default null)
returns public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me        uuid := auth.uid();
  v_task      public.tasks;
  v_assign    public.assignments;
  v_is_poster boolean;
  v_phase     text;
  v_fine      bigint := 0;
  v_hold      public.task_holds;
  v_planb     boolean;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;

  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then
    raise exception 'Task not found';
  end if;

  if v_task.status in ('COMPLETED', 'AUTO_COMPLETED', 'CANCELLED') then
    raise exception 'This task is already closed';
  end if;
  if v_task.status in ('WORK_DONE', 'REVISION_REQUESTED', 'DISPUTED') then
    raise exception 'The work is already submitted — open a dispute instead';
  end if;

  select * into v_assign
  from public.assignments
  where task_id = p_task_id and status in ('assigned', 'started')
  order by created_at desc
  limit 1;

  v_is_poster := (v_me = v_task.poster_id);
  if not v_is_poster and (v_assign.worker_id is null or v_assign.worker_id <> v_me) then
    raise exception 'You were not part of this task';
  end if;

  v_phase := v_task.status::text;
  v_hold := private.task_hold(p_task_id);
  v_planb := v_hold.id is not null and v_hold.status in ('awaiting_payment', 'held');

  -- ---- worker walks away: hand the task back to the market --------------
  if not v_is_poster then
    update public.assignments set status = 'refunded' where id = v_assign.id;
    update public.bids set is_locked = false where id = v_assign.bid_id;

    if v_planb then
      perform private.plan_b_ask_refund(p_task_id, 0);
      update public.tasks
         set status = 'OPEN', locked_bid_id = null, locked_minor = null, started_at = null,
             funded_at = null, funded_via = null, funded_minor = null
       where id = p_task_id
      returning * into v_task;
    else
      update public.tasks
         set status = 'OPEN',
             locked_bid_id = null,
             locked_minor = null,
             started_at = null
       where id = p_task_id
      returning * into v_task;
    end if;

    insert into public.cancellations_log
      (task_id, cancelled_by, reason, phase, locked_minor, penalty_or_refund_minor, left_by)
    values (p_task_id, 'worker', 'normal', v_phase, v_assign.escrow_minor, 0, v_me);

    return v_task;
  end if;

  -- ---- poster cancels ----------------------------------------------------
  -- 430: the worker has sent proof for this hire and no changes were asked for since: the customer answers the work
  -- instead of cancelling it for the 5%. A late worker can still be cancelled (335), and before the start all is as before.
  if v_assign.id is not null and v_task.status in ('TASK_STARTED', 'OVERDUE')
     and not private.worker_is_late(v_task)
     and exists (select 1 from public.task_proofs p
                  where p.task_id = p_task_id and p.worker_id = v_assign.worker_id
                    and p.created_at >= v_assign.created_at
                    and p.created_at > coalesce(v_task.revision_requested_at, '-infinity'::timestamptz)) then
    raise exception 'The worker has already sent their work, so ask them in chat to mark it done, then approve it, ask for changes or report a problem.';
  end if;

  if v_assign.id is not null then
    -- Only once the worker has actually started does the fine apply, and it
    -- never exceeds what was paid in.
    -- 335: and not when the worker is late: then the customer gets everything back.
    if v_task.status in ('TASK_STARTED', 'OVERDUE') and v_task.funded_at is not null
       and not private.worker_is_late(v_task) then
      v_fine := round(coalesce(v_task.locked_minor, 0)
                      * private.setting_num('post_start_cancel_penalty_pct', 0.05))::bigint;
      v_fine := least(greatest(v_fine, 0), coalesce(v_task.funded_minor, v_assign.escrow_minor, 0));
      if v_fine > 0 and not v_planb then
        insert into public.wallets (user_id) values (v_assign.worker_id) on conflict (user_id) do nothing;
        update public.wallets
           set balance_minor = balance_minor + v_fine, updated_at = now()
         where user_id = v_assign.worker_id;
        perform private.notify(
          v_assign.worker_id, 'cancel_fine',
          private.who(v_task.poster_id, 'The customer') || ' cancelled after you started',
          'You were paid ' || private.rupees(v_fine) || ' for your time on '
            || private.label(v_task.title) || '. It is in your wallet.',
          v_task.id);
      elsif v_fine > 0 then
        perform private.notify(
          v_assign.worker_id, 'cancel_fine',
          private.who(v_task.poster_id, 'The customer') || ' cancelled after you started',
          'You get ' || private.rupees(v_fine) || ' for your time on '
            || private.label(v_task.title) || '. It is being sent to your bank or UPI.',
          v_task.id);
      end if;
    end if;

    update public.assignments set status = 'refunded' where id = v_assign.id;
    update public.bids set is_locked = false where id = v_assign.bid_id;
  end if;

  if v_planb then
    v_fine := private.plan_b_ask_refund(p_task_id, v_fine);
  end if;

  update public.tasks
     set status = 'CANCELLED',
         completed_at = now()
   where id = p_task_id
  returning * into v_task;

  -- The wallet refund trigger reads penalty_or_refund_minor and returns the
  -- escrow less the fine (wallet-paid tasks only; it ignores Plan B ones).
  insert into public.cancellations_log
    (task_id, cancelled_by, reason, phase, locked_minor, penalty_or_refund_minor)
  values (p_task_id, 'poster', 'normal', v_phase, v_task.locked_minor, v_fine);

  return v_task;
end;
$$;

-- ------------------------------------------------------------------------------------------- a new account's limit --

create or replace function private.new_account_cap(p_user uuid, p_base bigint)
returns bigint
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  v_created timestamptz;
  v_days    integer := private.setting_int('new_account_days', 30);
  v_need    integer := private.setting_int('new_account_tasks', 3);
  v_done    integer;
  v_good    integer;
begin
  select created_at into v_created from public.profiles where id = p_user;
  if v_created is null then return null; end if; -- no profile yet: nothing to judge

  select count(*) into v_done
    from public.tasks t
   where t.status in ('COMPLETED', 'AUTO_COMPLETED')
     and (t.poster_id = p_user
          or exists (select 1 from public.assignments a where a.task_id = t.id and a.worker_id = p_user
                        and a.status = 'released')); -- 430: someone who left or was replaced did not finish it

  if v_created <= now() - make_interval(days => v_days) and v_done >= v_need then
    return null; -- an established account
  end if;

  select count(distinct r.task_id) into v_good
    from public.reviews r
    join public.tasks t on t.id = r.task_id
   where r.subject_id = p_user and r.rating >= 4 and t.status in ('COMPLETED', 'AUTO_COMPLETED');

  return p_base * (1 + least(v_good, greatest(v_need, 0)));
end;
$$;

-- -------------------------------------------------------------------- hidden posts take no offers and no promotion --

create or replace function private.task_open_for_bid(t_id uuid, uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.tasks
    where id = t_id and status = 'OPEN' and poster_id <> uid and kind = 'request'
       and not private.task_is_hidden(id) -- 430
  );
$function$;

create or replace function public.start_promotion(
  p_task_id uuid,
  p_days integer,
  p_amount_minor bigint
)
returns public.task_promotions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me   uuid := auth.uid();
  v_task public.tasks;
  v_row  public.task_promotions;
  v_day  bigint;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;
  if p_days is null or p_days < 1 or p_days > 30 then
    raise exception 'Choose between 1 and 30 days';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'Choose a budget';
  end if;
  if not (p_days = any (private.promo_lengths())) then
    raise exception 'That campaign length is not offered';
  end if;
  v_day := p_amount_minor / p_days;
  if p_amount_minor % p_days <> 0 or v_day % 100 <> 0
     or v_day < private.promo_cfg('min_day_minor', 2000) or v_day > private.promo_cfg('max_day_minor', 100000) then
    raise exception 'That budget is not offered';
  end if;

  select * into v_task from public.tasks where id = p_task_id;
  if not found then
    raise exception 'That task no longer exists';
  end if;
  if v_task.poster_id <> v_me then
    raise exception 'That is not your task';
  end if;
  if v_task.status::text <> 'OPEN' then
    raise exception 'Only an open post can be promoted';
  end if;
  if private.task_is_hidden(p_task_id) then  -- 430
    raise exception 'Our team has hidden this task, so it cannot be promoted. Contact support if you think this is a mistake.';
  end if;
  if v_task.hunt_until <= now() then  -- 337
    raise exception 'This Hunt has ended, so it cannot be promoted';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('promo-start:' || p_task_id::text, 0));

  -- A payment page left open for 30 minutes no longer blocks the post.
  update public.task_promotions
     set status = 'cancelled', settled_at = now(), updated_at = now()
   where task_id = p_task_id and status = 'pending' and payment_id is null
     and not private.promotion_is_paid(task_promotions.id)
     and created_at <= now() - interval '30 minutes';

  select * into v_row from public.task_promotions
   where task_id = p_task_id and status in ('pending', 'active')
   order by created_at desc limit 1;
  if found then
    -- Asking again for the same thing while paying is not a second campaign.
    if v_row.status = 'pending' and v_row.days = p_days and v_row.amount_minor = p_amount_minor then
      return v_row;
    end if;
    raise exception 'This task already has a campaign running';
  end if;

  insert into public.task_promotions (task_id, user_id, amount_minor, days, day_budget_minor)
  values (p_task_id, v_me, p_amount_minor, p_days, v_day)
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function private.promo_candidates(p_viewer uuid, p_kind text, p_lat double precision,
  p_lng double precision, p_radius_km numeric, p_task_ids uuid[])
returns table(promotion_id uuid, task_id uuid, poster_id uuid, km numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  select p.id, p.task_id, t.poster_id,
         case when t.loc_lat is null or p_lat is null or p_lng is null then null
              else round(private.hunt_km(p_lat, p_lng, t.loc_lat, t.loc_lng)::numeric, 1) end
    from public.task_promotions p
    join public.tasks t on t.id = p.task_id
   where p_kind in ('request', 'service')
     and t.kind::text = p_kind
     and p.status = 'active' and p.starts_at <= now()
     and p.amount_minor - p.spent_minor >= greatest(private.promo_cfg('floor_minor', 20)::bigint, 1)   -- money for one more show
     and now() < private.promo_last_end(p)
     and t.status::text = 'OPEN'
     and (t.hunt_until is null or t.hunt_until > now())   -- 337: an ended Hunt takes no finds
     and t.poster_id is distinct from p_viewer
     and p.user_id is distinct from p_viewer
     and not private.blocked_between(p_viewer, t.poster_id)
     and t.poster_id <> all ((select private.suspended_person_ids())::uuid[]) -- 407
     and not private.task_is_hidden(t.id) -- 430
     and (p_task_ids is null or t.id = any (p_task_ids))
     and (t.loc_lat is null
          or (p_lat is not null and p_lng is not null
              and private.hunt_km(p_lat, p_lng, t.loc_lat, t.loc_lng) <= least(greatest(coalesce(p_radius_km, 10), 1), 100)))
   order by p.starts_at
   limit 200;
end;
$$;

create or replace function private.promo_alert(p_promotion_id uuid)
returns integer
language plpgsql security definer
set search_path = ''
as $fn$
declare
  v_promo public.task_promotions;
  v_task  public.tasks;
  v_hour  integer := extract(hour from now() at time zone 'Asia/Kolkata')::integer;
  v_day   timestamptz := private.promo_day_start();
  v_n     integer := 0;
  r       record;
begin
  select * into v_promo from public.task_promotions where id = p_promotion_id for update;
  if not found or v_promo.alerted_at is not null or v_promo.status <> 'active' or v_promo.ends_at <= now() then
    return 0;
  end if;
  select * into v_task from public.tasks where id = v_promo.task_id;
  if v_task.kind::text <> 'request' or v_task.loc_lat is null or v_task.status::text <> 'OPEN' then
    update public.task_promotions set alerted_at = now(), updated_at = now() where id = v_promo.id;
    return 0;
  end if;
  -- 407: no alerts about a suspended person's post. alerted_at stays empty, so they can go out if it is lifted in time.
  if v_task.poster_id = any (private.suspended_person_ids()) then
    return 0;
  end if;
  -- 430: nor about a post our team has hidden, the same way.
  if private.task_is_hidden(v_task.id) then
    return 0;
  end if;
  if v_hour >= 21 or v_hour < 8 then
    return 0;
  end if;

  for r in
    select pr.id, round(private.hunt_km(v_task.loc_lat, v_task.loc_lng, pr.loc_lat, pr.loc_lng)::numeric, 1) as km
      from public.profiles pr
     where pr.id <> v_task.poster_id
       and pr.deleted_at is null
       and pr.intent in ('earn', 'both')
       and pr.last_seen_at > now() - interval '7 days'
       and private.hunt_km(v_task.loc_lat, v_task.loc_lng, pr.loc_lat, pr.loc_lng) <= private.promo_cfg('alert_radius_km', 10)
       and not exists (select 1 from public.promo_alert_optout o where o.user_id = pr.id)
       and not private.blocked_between(pr.id, v_task.poster_id)
       and (select count(*) from public.notifications n
             where n.user_id = pr.id and n.kind = 'promoted_task' and n.created_at >= v_day)
           < private.promo_cfg('alert_per_person_day', 3)
     order by 2, pr.last_seen_at desc
     limit private.promo_cfg('alert_max', 30)::integer
  loop
    perform private.notify(r.id, 'promoted_task',
      'Promoted task ' || r.km || ' km from you',
      left(v_task.title, 80) || ' · ₹' || (v_task.benchmark_minor / 100), v_task.id);
    v_n := v_n + 1;
  end loop;

  update public.task_promotions set alerted_at = now(), alerted_count = v_n, updated_at = now()
   where id = v_promo.id;
  return v_n;
end;
$fn$;
