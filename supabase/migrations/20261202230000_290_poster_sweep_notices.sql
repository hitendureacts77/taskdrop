-- 290: poster flow sweep (2 Dec 2026). Notices only; no money moves differently. Adds nothing, drops nothing.
--
--  1. Paying under Plan B sent the worker two notices at the same moment ("funded" from the task trigger and
--     "task_funded" from plan_b_mark_paid), and the trigger's line said "your payment" to the worker. Now the
--     trigger sends the worker one notice ("the payment is held"), and plan_b_mark_paid tells the POSTER the
--     payment is held (they may have closed the checkout before it confirmed).
--  2. A task approved automatically after the 3-day window told only the worker. The poster is now told too.
--     Under Plan B the worker's lines say the money goes to their bank or UPI, not "your wallet".
--  3. The "approve within 24 hours" reminder was sent once per task: after a revision and a new delivery the
--     poster got no second warning before the automatic approval. Now it is once per delivery.
--  4. A worker changing the price of an offer told nobody; the poster now hears the new price.
--  5. A refund after a cancel-after-start (or a staff split) now says why it is less than what was paid.

-- ---- 1 + 2: private.on_task_changed, body from 256 ----------------------------------------------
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

  -- 290: the one notice the worker gets for a payment (plan_b_mark_paid no longer sends its own).
  if new.funded_at is not null and old.funded_at is null then
    perform private.notify(private.task_live_worker(new.id), 'funded', v_cust || ' has paid. You can start',
      v_task || ': the payment is held safely until the work is approved.', new.id);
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
            v_task || ': approved automatically. '
              || case when private.plan_b_on() then 'Your money is being sent to your bank or UPI.'
                      else 'Your earnings will show in your wallet soon.' end, new.id);
          -- 290: the poster did nothing for 3 days; tell them it was approved for them.
          perform private.notify(new.poster_id, 'auto_completed', 'Approved for you after 3 days',
            v_task || ': you did not approve or report a problem in time, so it was approved and '
              || private.who(v_worker, 'your worker') || ' is being paid.', new.id);
        else
          perform private.notify(v_live, 'released', v_cust || ' approved your work',
            v_task || ': ' || case when private.plan_b_on() then 'your money is being sent to your bank or UPI.'
                                  else 'your earnings will show in your wallet soon.' end, new.id);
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
        -- 290: a hire that was never paid and ended now because the poster dropped it, or because it waited too
        -- long (the timed job, no signed-in caller), is not "the worker left": those paths send their own notice.
        -- Their hold turns 'expired' in this transaction. A worker walking away from an unpaid hire is still told.
        if old.status in ('LOCKED', 'TASK_STARTED', 'OVERDUE')
           and not ((auth.uid() is null or auth.uid() = new.poster_id)
                    and exists (select 1 from public.task_holds h
                                 where h.task_id = new.id and h.status = 'expired' and h.updated_at = now())) then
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

-- ---- 1: public.plan_b_mark_paid, body from 195 ---------------------------------------------------
create or replace function public.plan_b_mark_paid(p_order_id text, p_payment_id text, p_transfer_id text, p_amount_minor bigint)
returns text
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_hold    public.task_holds;
  v_task    public.tasks;
  v_task_id uuid;
begin
  perform private.assert_service();
  -- Lock the task before the hold, in the same order cancel_task and confirm_release use.
  select h.task_id into v_task_id from public.task_holds h where h.provider_order_id = p_order_id;
  if v_task_id is null then return 'unknown'; end if;
  select * into v_task from public.tasks where id = v_task_id for update;
  select * into v_hold from public.task_holds where provider_order_id = p_order_id for update;
  if v_hold.status not in ('awaiting_payment', 'expired') then return 'already'; end if;

  if p_amount_minor is distinct from v_hold.charged_minor then
    update public.task_holds
       set note = 'amount_mismatch: paid ' || coalesce(p_amount_minor::text, 'null'),
           provider_payment_id = coalesce(provider_payment_id, p_payment_id), updated_at = now()
     where id = v_hold.id;
    return 'amount_mismatch';
  end if;

  -- Paid for a hire that ended meanwhile (expired, cancelled, re-hired): send it all straight back.
  -- This hold never becomes 'held', so it cannot clash with a newer hire's live hold.
  if v_hold.status <> 'awaiting_payment' or v_task.id is null or v_task.status <> 'LOCKED'
     or v_task.funded_at is not null
     or not exists (select 1 from public.assignments a
                     where a.task_id = v_task.id and a.worker_id = v_hold.worker_id and a.status = 'assigned') then
    update public.task_holds
       set status = 'refund_asked', paid_at = now(), provider_payment_id = p_payment_id,
           provider_transfer_id = coalesce(p_transfer_id, provider_transfer_id),
           release_minor = 0, refund_minor = charged_minor, refund_key = 'refund:' || id,
           asked_at = now(), settled_at = null, updated_at = now()
     where id = v_hold.id
    returning * into v_hold;
    perform private.ledger_add(v_hold, v_hold.poster_id, 'paid', v_hold.charged_minor, 'paid:' || v_hold.id, p_payment_id);
    perform private.ledger_add(v_hold, v_hold.worker_id, 'on_hold', v_hold.worker_share_minor, 'on_hold:' || v_hold.id, p_transfer_id);
    perform private.emit_event('money.move', jsonb_build_object('hold_id', v_hold.id, 'task_id', v_hold.task_id, 'move', 'refund'));
    return 'refund';
  end if;

  update public.task_holds
     set status = 'held', paid_at = now(), provider_payment_id = p_payment_id,
         provider_transfer_id = coalesce(p_transfer_id, provider_transfer_id), updated_at = now()
   where id = v_hold.id
  returning * into v_hold;
  perform private.ledger_add(v_hold, v_hold.poster_id, 'paid', v_hold.charged_minor, 'paid:' || v_hold.id, p_payment_id);
  perform private.ledger_add(v_hold, v_hold.worker_id, 'on_hold', v_hold.worker_share_minor, 'on_hold:' || v_hold.id, p_transfer_id);

  update public.tasks
     set funded_at = now(), funded_via = 'payment', funded_minor = v_hold.charged_minor, updated_at = now()
   where id = v_task.id;

  -- 290: the worker hears it once, from the task trigger (funded_at above). The poster gets the receipt here:
  -- they may have closed the checkout before it confirmed.
  perform private.notify(v_hold.poster_id, 'payment_held', 'Payment held',
    private.rupees(v_hold.charged_minor) || ' for ' || private.label(v_task.title)
      || ' is held by the payment company until you approve the work. The worker can start now.', v_task.id);
  return 'held';
end;
$$;
revoke all on function public.plan_b_mark_paid(text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.plan_b_mark_paid(text, text, text, bigint) to service_role;

-- ---- 3: public.run_task_reminders, body from 216 --------------------------------------------------
create or replace function public.run_task_reminders()
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  r        record;
  v_review integer := 0;
  v_due    integer := 0;
  v_passed integer := 0;
begin
  perform private.assert_service_caller();

  -- One run at a time; a second caller simply does nothing.
  if not pg_try_advisory_xact_lock(hashtextextended('run_task_reminders', 0)) then
    return jsonb_build_object('review_reminders', 0, 'due_reminders', 0, 'date_passed', 0, 'skipped', true);
  end if;

  -- Poster: finished work, approved for them within 24 hours if they do nothing.
  for r in
    select t.id, t.poster_id, t.title
      from public.tasks t
     where t.status = 'WORK_DONE'
       and t.funded_at is not null
       and t.auto_complete_at is not null
       and t.auto_complete_at > now()
       and t.auto_complete_at <= now() + interval '24 hours'
       and not exists (select 1 from public.notifications n
                        where n.task_id = t.id and n.user_id = t.poster_id and n.kind = 'review_reminder'
                          -- 290: once per delivery, so work sent again after changes gets its own warning.
                          and n.created_at >= coalesce(t.work_done_at, t.created_at))
     order by t.auto_complete_at
     limit 500
  loop
    perform private.notify(
      r.poster_id, 'review_reminder',
      'Work is waiting for your approval',
      private.label(r.title) || ': approve it or report a problem. If you do nothing, it is approved for you within 24 hours.',
      r.id);
    v_review := v_review + 1;
  end loop;

  -- Worker: a started job that falls due within the hour.
  for r in
    select t.id, t.title, a.worker_id
      from public.tasks t
      join public.assignments a on a.task_id = t.id and a.status = 'started'
     where t.status = 'TASK_STARTED'
       and t.due_at is not null
       and t.due_at > now()
       and t.due_at <= now() + interval '1 hour'
       and not exists (select 1 from public.notifications n
                        where n.task_id = t.id and n.user_id = a.worker_id and n.kind = 'due_reminder')
     order by t.due_at
     limit 500
  loop
    perform private.notify(
      r.worker_id, 'due_reminder',
      'Due within the hour',
      'Send ' || private.label(r.title) || ' before the deadline.',
      r.id);
    v_due := v_due + 1;
  end loop;

  -- Poster (plan 1.19 J, owner 25 Nov): an open post whose date passed with nobody picked switches
  -- to no fixed date and stays open. The old date is kept in due_lapsed_at (the poster's banner).
  -- A crew switches together and its poster is told once. Told only when the date passed in the
  -- last 3 days, so the first run does not message about old posts. A City Hunt's time is fixed,
  -- so it is left out.
  for r in
    select distinct on (coalesce(t.crew_id, t.id)) t.id, t.poster_id, t.title, t.crew_id, t.due_at
      from public.tasks t
     where t.status = 'OPEN'
       and t.hunt_window is null
       and t.due_at is not null
       and t.due_at < now()
     order by coalesce(t.crew_id, t.id), t.due_at
     limit 500
  loop
    update public.tasks
       set due_lapsed_at = due_at, due_at = null
     where status = 'OPEN'
       and hunt_window is null
       and due_at is not null
       and due_at < now()
       and (id = r.id or (r.crew_id is not null and crew_id = r.crew_id));
    -- Someone was picked, or a new date set, since the select: nothing switched, so say nothing.
    if not found then
      continue;
    end if;
    if r.due_at > now() - interval '3 days'
       and not exists (select 1 from public.profiles p where p.id = r.poster_id and p.deleted_at is not null) then
      perform private.notify(
        r.poster_id, 'date_passed',
        'Your date passed: the task is still open',
        private.label(r.title) || ' now has no fixed date. Helpers can still offer and tell you when they can finish. Set a new date if you need it by a certain day.',
        r.id);
    end if;
    v_passed := v_passed + 1;
  end loop;

  return jsonb_build_object('review_reminders', v_review, 'due_reminders', v_due, 'date_passed', v_passed);
end;
$$;

-- ---- 5: public.plan_b_record_move, body from 255 --------------------------------------------------
create or replace function public.plan_b_record_move(p_hold_id uuid, p_part text, p_ok boolean, p_ref text, p_note text default null)
returns text
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_hold  public.task_holds;
  v_title text;
begin
  perform private.assert_service();
  if p_part not in ('release', 'refund') then raise exception 'part is release or refund'; end if;
  select * into v_hold from public.task_holds where id = p_hold_id for update;
  if not found then raise exception 'That hold does not exist'; end if;
  if v_hold.status not in ('release_asked', 'refund_asked', 'split_asked') then return v_hold.status; end if;
  select left(t.title, 60) into v_title from public.tasks t where t.id = v_hold.task_id;

  if not coalesce(p_ok, false) then
    update public.task_holds
       set failed_from = status, status = 'failed', moving_until = null,
           note = left(coalesce(p_note, 'The payment company refused'), 300), updated_at = now()
     where id = v_hold.id;
    perform private.emit_event('money.move_failed', jsonb_build_object('hold_id', v_hold.id, 'task_id', v_hold.task_id, 'part', p_part));
    return 'failed';
  end if;

  if p_part = 'release' then
    update public.task_holds set release_ref = coalesce(release_ref, p_ref), moving_until = null, updated_at = now()
     where id = v_hold.id returning * into v_hold;
    if v_hold.status = 'release_asked' then
      perform private.ledger_add(v_hold, v_hold.worker_id, 'released', v_hold.release_minor, 'released:' || v_hold.id, p_ref);
      perform private.ledger_add(v_hold, null, 'service_fee', v_hold.fee_minor, 'service_fee:' || v_hold.id, null);
      perform private.ledger_add(v_hold, null, 'commission', v_hold.charged_minor - v_hold.fee_minor - v_hold.release_minor,
                                 'commission:' || v_hold.id, null);
      perform private.notify(v_hold.worker_id, 'money_released', 'Your money is on its way',
        private.rupees(v_hold.release_minor) || ' for ' || private.label(v_title) || ' was sent to your bank or UPI.', v_hold.task_id);
    elsif coalesce(v_hold.release_key, '') like 'dispute:%' then
      -- 255: a dispute split. The worker is paid for the part done; TaskDrop keeps the commission on it
      -- (the service fee went back to the poster with the refund).
      perform private.ledger_add(v_hold, v_hold.worker_id, 'released', v_hold.release_minor, 'released:' || v_hold.id, p_ref);
      perform private.ledger_add(v_hold, null, 'commission',
                                 v_hold.charged_minor - v_hold.release_minor - coalesce(v_hold.refund_minor, 0),
                                 'commission:' || v_hold.id, null);
      perform private.notify(v_hold.worker_id, 'money_released', 'Your money is on its way',
        private.rupees(v_hold.release_minor) || ' for ' || private.label(v_title) || ' was sent to your bank or UPI.', v_hold.task_id);
    else
      perform private.ledger_add(v_hold, v_hold.worker_id, 'fine_paid', v_hold.release_minor, 'fine_paid:' || v_hold.id, p_ref);
    end if;
  else
    update public.task_holds set refund_ref = coalesce(refund_ref, p_ref), moving_until = null, updated_at = now()
     where id = v_hold.id returning * into v_hold;
    perform private.ledger_add(v_hold, v_hold.poster_id, 'refunded', v_hold.refund_minor, 'refunded:' || v_hold.id, p_ref);
    perform private.ledger_add(v_hold, v_hold.worker_id, 'hold_cancelled', v_hold.worker_share_minor, 'hold_cancelled:' || v_hold.id, null);
    perform private.notify(v_hold.poster_id, 'money_refunded', 'Your money is coming back',
      private.rupees(v_hold.refund_minor) || ' for ' || private.label(v_title) || ' is going back to the card or UPI you paid with.'
        -- 290: say why it is less than what was paid.
        || case when v_hold.refund_minor >= v_hold.charged_minor then ''
                when coalesce(v_hold.release_key, '') like 'dispute:%'
                  then ' The rest pays the worker for the part they did, as our team decided.'
                else ' ' || private.rupees(v_hold.charged_minor - v_hold.refund_minor)
                     || ' went to the worker for the time already spent, because the task was cancelled after it started.'
           end, v_hold.task_id);
  end if;

  -- Finished?
  if v_hold.status = 'release_asked' then
    update public.task_holds set status = 'released', settled_at = now(), updated_at = now() where id = v_hold.id;
    return 'released';
  elsif v_hold.status = 'refund_asked' then
    update public.task_holds set status = 'refunded', settled_at = now(), updated_at = now() where id = v_hold.id;
    return 'refunded';
  elsif v_hold.release_ref is not null and v_hold.refund_ref is not null then
    update public.task_holds set status = 'split', settled_at = now(), updated_at = now() where id = v_hold.id;
    return 'split';
  end if;
  return v_hold.status; -- a split with one half still to go
end;
$$;

-- ---- 2b: public.plan_b_expire_unpaid, body from 195: the worker whose hire ran out is told too -------------
create or replace function public.plan_b_expire_unpaid()
returns integer
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_hold  record;
  v_count integer := 0;
begin
  perform private.assert_service();
  for v_hold in
    select h.id, h.task_id, h.worker_id, h.poster_id from public.task_holds h
     where h.status = 'awaiting_payment' and h.expires_at < now()
     for update skip locked
  loop
    update public.task_holds set status = 'expired', settled_at = now(), updated_at = now() where id = v_hold.id;
    update public.assignments set status = 'refunded'
     where task_id = v_hold.task_id and worker_id = v_hold.worker_id and status = 'assigned';
    update public.bids set is_locked = false where task_id = v_hold.task_id and worker_id = v_hold.worker_id;
    update public.tasks set status = 'OPEN', locked_bid_id = null, locked_minor = null
     where id = v_hold.task_id and status = 'LOCKED' and funded_at is null;
    perform private.notify(v_hold.poster_id, 'hire_expired', 'Your hire waited too long',
      'This hire was not paid within a day, so the task is open for offers again.', v_hold.task_id);
    -- 290: until now the worker was never told; their offer stays on the task.
    perform private.notify(v_hold.worker_id, 'hire_expired', 'That hire has ended',
      'It was not paid within a day, so the task is taking offers again. Your offer is still there.',
      v_hold.task_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ---- 4: a worker changing an offer's price tells the poster -------------------------------------------
create or replace function private.on_bid_price_changed()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_task public.tasks;
begin
  if new.is_locked or new.price_minor is not distinct from old.price_minor then return new; end if;
  select * into v_task from public.tasks where id = new.task_id;
  if found and v_task.status = 'OPEN' then
    perform private.notify(
      v_task.poster_id, 'quote',
      private.who(new.worker_id, 'A worker') || ' changed their offer to ' || private.rupees(new.price_minor),
      'For ' || private.label(v_task.title) || ' (was ' || private.rupees(old.price_minor) || '). Open it to compare offers.',
      v_task.id);
  end if;
  return new;
exception when others then
  return new; -- wording must never block an offer change
end;
$$;
revoke all on function private.on_bid_price_changed() from public, anon, authenticated;

drop trigger if exists bids_price_changed on public.bids;
create trigger bids_price_changed
  after update of price_minor on public.bids
  for each row execute function private.on_bid_price_changed();

-- ---- 6: lock-screen pushes for the Plan B money notices carry no names or amounts (owner decision H42) -----
-- private.push_plain_line, body from 155, plus the money kinds; keep in step with PLAIN_PUSH in
-- supabase/functions/inngest/jobs.ts (jobs.test.ts compares the two).
create or replace function private.push_plain_line(p_kind text)
returns text[]
language sql
immutable
set search_path to 'pg_temp'
as $fn$
  select case p_kind
    when 'message'       then array['You have a new message', 'Open taskdrop to read it.']
    when 'question'      then array['You have a new question or answer', 'Open taskdrop to read it.']
    when 'payout_paid'   then array['Your payout update is ready', 'Open taskdrop to see it.']
    when 'payout_failed' then array['Your payout update is ready', 'Open taskdrop to see it.']
    when 'wallet'        then array['Your wallet has an update', 'Open taskdrop to see it.']
    when 'wallet_refund' then array['Your wallet has an update', 'Open taskdrop to see it.']
    when 'cancel_fine'   then array['Your wallet has an update', 'Open taskdrop to see it.']
    when 'money_refunded' then array['Your payment has an update', 'Open taskdrop to see it.']
    when 'money_released' then array['Your payment has an update', 'Open taskdrop to see it.']
    when 'refund_sent'   then array['Your payment has an update', 'Open taskdrop to see it.']
    when 'task_funded'   then array['Your payment has an update', 'Open taskdrop to see it.']
    when 'payment_held'  then array['Your payment has an update', 'Open taskdrop to see it.']
    when 'hire_expired'  then array['Your payment has an update', 'Open taskdrop to see it.']
    when 'support'       then array['You have an update from support', 'Open taskdrop to read it.']
    when 'security'      then array['A security alert on your account', 'Open taskdrop to check your account.']
    when 'admin_warning' then array['You have a notice from taskdrop', 'Open taskdrop to read it.']
    else null
  end;
$fn$;
revoke all on function private.push_plain_line(text) from public, anon, authenticated;
