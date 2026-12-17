-- 408: an unpaid hire no longer blocks a task for good, and money is never touched by a timer (B21, owner 16 Dec 2026).
--
-- What was there: an unpaid hold ended after 24 hours (plan_b_expire_unpaid, called hourly by Inngest's money-moves).
-- What was missing, and is added here:
--   1. The time to pay is 3 days (settings.plan_b_unpaid_hours 24 -> 72), with ONE reminder after 24 hours to whoever
--      must act: the worker while their UPI or bank is missing, else the customer. When the worker adds it, the
--      customer's own 3 days start (migration 331, unchanged), so the customer can get one reminder too.
--   2. A hire with no payment hold at all (three on staging) never ended. It now reopens after 3 days as well.
--   3. Any sign of money stops the timer: private.hire_money_seen. Such a hire is never reopened or cancelled here;
--      after 3 days it goes to the team once, as an admin alert (kind 'hire_money_stuck').
--   4. The sweep locks the task before the hold, in the order plan_b_mark_paid uses, and takes at most 200 a run.
--   5. A Hunt that can no longer be accepted tells its poster once. Other open tasks past their date already get one
--      notice and stay open (run_task_reminders, 331); that is unchanged.
--
-- A payment that arrives after the hire ended: plan_b_mark_paid finds the hold by its own order id, sees 'expired',
-- and asks for a full refund; a newer hire has its own hold and order, so it is never marked paid by it (195). A
-- late payment of the wrong amount is not refunded by itself: it is now an admin alert too.
--
-- Adds only: one column, one setting value, functions, one pg_cron job. Undo: supabase/undo/408_unpaid_hires.down.sql.

alter table public.task_holds add column if not exists reminded_at timestamptz;
comment on column public.task_holds.reminded_at is
  '408: when the one reminder for this unpaid hire was sent. Older than the current time to pay = not reminded yet.';

-- The hired-since clock is expires_at minus this setting (free_cancel_from, 335), so live holds move with it.
do $$
begin
  update public.settings set value = to_jsonb(72) where key = 'plan_b_unpaid_hours' and value = to_jsonb(24);
  if found then
    update public.task_holds set expires_at = expires_at + interval '48 hours'
     where status in ('awaiting_payment', 'held') and expires_at is not null;
  end if;
end $$;

-- ------------------------------------------------------------------ is there money? ---

/**
 * Has any money been paid, held or authorised for this task and not fully settled? True means: no timer may reopen
 * or cancel it. Doubt counts as money: a wrong-amount payment, a refund still on its way, an old payment link that
 * was made and could still be paid. Money for a promotion is not money for the hire.
 */
create or replace function private.hire_money_seen(p_task_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.tasks t where t.id = p_task_id and t.funded_at is not null)
      or exists (select 1 from public.task_holds h
                  where h.task_id = p_task_id
                    and (h.status in ('held', 'release_asked', 'refund_asked', 'split_asked', 'failed')
                         or (h.status in ('awaiting_payment', 'expired')
                             and (h.provider_payment_id is not null or h.paid_at is not null))))
      or exists (select 1 from public.task_funds f
                  where f.task_id = p_task_id and f.status in ('authorized', 'capture_asked'))
      or exists (select 1 from public.payments p
                  where p.task_id = p_task_id and p.purpose = 'escrow' and p.status in ('created', 'paid')
                    and coalesce(p.refunded_minor, 0) < p.amount_minor);
$$;
revoke all on function private.hire_money_seen(uuid) from public, anon, authenticated, service_role;

-- ------------------------------------------------------------------ ending one unpaid hire ---

/**
 * End one hire that ran out of time without any money, and tell both people. The same steps as "Pick someone else"
 * (plan_b_drop_unpaid_hire, 332): the hold turns 'expired', the offer stays and the task takes offers again.
 * Everything is checked again under the locks (task first, then the hold, as plan_b_mark_paid does), so a payment
 * that is being recorded right now wins. Returns false when there was nothing to end.
 */
create or replace function private.end_unpaid_hire(p_task_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_hours  integer := private.setting_num('plan_b_unpaid_hours', 72)::int;
  v_wait   text := case when v_hours % 24 = 0 and v_hours > 24 then (v_hours / 24) || ' days'
                        when v_hours = 24 then 'a day' else v_hours || ' hours' end;
  v_task   public.tasks;
  v_hold   public.task_holds;
  v_worker uuid;
  v_since  timestamptz;
  v_ready  boolean;
begin
  select * into v_task from public.tasks where id = p_task_id for update skip locked;
  if not found then return false; end if;
  select * into v_hold from public.task_holds
   where task_id = p_task_id and status = 'awaiting_payment'
   order by created_at desc limit 1 for update;
  if private.hire_money_seen(p_task_id) then return false; end if;

  if v_hold.id is not null then
    if v_hold.expires_at is null or v_hold.expires_at >= now() then return false; end if;
    v_worker := v_hold.worker_id;
    update public.task_holds set status = 'expired', settled_at = now(), updated_at = now() where id = v_hold.id;
  else
    if v_task.status <> 'LOCKED' then return false; end if;
    select a.worker_id, a.created_at into v_worker, v_since from public.assignments a
     where a.task_id = p_task_id and a.status = 'assigned'
     order by a.created_at desc limit 1;
    if coalesce(v_since, v_task.updated_at) >= now() - make_interval(hours => v_hours) then return false; end if;
  end if;

  update public.assignments set status = 'refunded'
   where task_id = p_task_id and worker_id = v_worker and status = 'assigned';
  update public.bids set is_locked = false where task_id = p_task_id and worker_id = v_worker;
  if v_task.status <> 'LOCKED' then return true; end if;

  -- Without a hold the task trigger would tell the customer "<worker> left your task"; quiet it, as 332 does.
  if v_hold.id is null then perform set_config('taskdrop.hunt_accept', 'unpaid', true); end if;
  update public.tasks set status = 'OPEN', locked_bid_id = null, locked_minor = null where id = p_task_id;
  if v_hold.id is null then perform set_config('taskdrop.hunt_accept', '', true); end if;

  v_ready := private.payee_ready(v_worker);
  perform private.notify(v_task.poster_id, 'hire_expired', 'Your hire waited too long',
    case when v_ready then 'This hire was not paid within ' || v_wait
         else private.who(v_worker, 'The worker') || ' did not add their UPI or bank within ' || v_wait end
      || ', so ' || private.label(v_task.title) || ' is open for offers again. Nothing was charged.', p_task_id);
  perform private.notify(v_worker, 'hire_expired', 'That hire has ended',
    case when v_ready then private.label(v_task.title) || ' was not paid within ' || v_wait
                           || ', so it is taking offers again. Your offer is still there.'
         else 'You had not added your UPI or bank within ' || v_wait || ', so ' || private.label(v_task.title)
              || ' is taking offers again. Your offer is still there. Add it now so you can be hired next time.' end,
    p_task_id);
  return true;
end;
$$;
revoke all on function private.end_unpaid_hire(uuid) from public, anon, authenticated, service_role;

-- From 292: the hires go through end_unpaid_hire, oldest first and at most 200 a run; invite rounds as before.
create or replace function public.plan_b_expire_unpaid()
returns integer
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_hire  record;
  v_fund  record;
  v_count integer := 0;
begin
  perform private.assert_service();
  for v_hire in
    select x.task_id
      from (select h.task_id, h.expires_at as ended
              from public.task_holds h
             where h.status = 'awaiting_payment' and h.expires_at < now()
            union all
            -- A hire with no live hold at all: nobody can pay it, so it would wait for ever.
            select t.id, c.since + c.wait
              from public.tasks t
              cross join lateral (
                select coalesce((select max(a.created_at) from public.assignments a
                                  where a.task_id = t.id and a.status = 'assigned'), t.updated_at) as since,
                       make_interval(hours => private.setting_num('plan_b_unpaid_hours', 72)::int) as wait) c
             where t.status = 'LOCKED' and t.funded_at is null
               and c.since + c.wait < now()
               and not exists (select 1 from public.task_holds h
                                where h.task_id = t.id and h.status in ('awaiting_payment', 'held'))) x
     -- Left out here, not only in end_unpaid_hire, so hires with money never fill the batch.
     where not private.hire_money_seen(x.task_id)
     order by x.ended
     limit 200
  loop
    if private.end_unpaid_hire(v_hire.task_id) then v_count := v_count + 1; end if;
  end loop;

  -- 292: invite rounds.
  for v_fund in
    select f.id, f.status, f.task_id, f.poster_id from public.task_funds f
     where f.status in ('awaiting_payment', 'authorized') and f.expires_at < now()
     for update skip locked
  loop
    if v_fund.status = 'awaiting_payment' then
      update public.task_funds set status = 'cancelled', settled_at = now(), updated_at = now() where id = v_fund.id;
      update public.task_invites set status = 'expired', updated_at = now()
       where fund_id = v_fund.id and status = 'waiting_payment';
    else
      update public.task_funds set status = 'lapsed', settled_at = now(), updated_at = now() where id = v_fund.id;
      update public.task_invites set status = 'expired', updated_at = now()
       where fund_id = v_fund.id and status = 'invited';
      perform private.notify(v_fund.poster_id, 'invites_expired', 'Nobody accepted in time',
        'None of the helpers you invited accepted, so nothing was taken. Your money is released back automatically. You can invite others.',
        v_fund.task_id);
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.plan_b_expire_unpaid() from public, anon, authenticated;
grant execute on function public.plan_b_expire_unpaid() to service_role;

-- ------------------------------------------------------------------ reminders and alerts (pg_cron, hourly) ---

create or replace function private.run_unpaid_hires()
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_wait     interval := make_interval(hours => private.setting_num('plan_b_unpaid_hours', 72)::int);
  r          record;
  v_reminded integer := 0;
  v_alerted  integer := 0;
  v_hunts    integer := 0;
begin
  perform private.assert_service_caller();

  -- 1. One reminder, 24 hours into the time to pay. Not while money is paused: nobody can act then.
  if not private.money_paused() then
    for r in
      select h.id as hold_id, h.task_id, h.poster_id, h.worker_id, h.expires_at, t.title,
             private.payee_ready(h.worker_id) as ready
        from public.tasks t
        join public.task_holds h on h.task_id = t.id
       where t.status = 'LOCKED' and t.funded_at is null
         and h.status = 'awaiting_payment' and h.provider_payment_id is null
         and h.expires_at > now()
         and h.expires_at - v_wait <= now() - interval '24 hours'
         and (h.reminded_at is null or h.reminded_at < h.expires_at - v_wait)
       order by h.expires_at
       limit 200
       for update of t skip locked
    loop
      update public.task_holds set reminded_at = now()
       where id = r.hold_id and status = 'awaiting_payment' and provider_payment_id is null
         and expires_at = r.expires_at
         and (reminded_at is null or reminded_at < expires_at - v_wait);
      if not found then continue; end if;
      if r.ready then
        perform private.notify(r.poster_id, 'payee_ready', 'Still waiting for your payment',
          'Pay for ' || private.label(r.title) || ' by ' || to_char(r.expires_at at time zone 'Asia/Kolkata', 'FMDD Mon')
            || ' so ' || private.who(r.worker_id, 'your worker')
            || ' can start. After that the hire ends and the task takes offers again.', r.task_id);
      else
        perform private.notify(r.worker_id, 'payee_needed', 'Add your UPI to keep this task',
          'You were chosen for ' || private.label(r.title) || '. Add your UPI or bank by '
            || to_char(r.expires_at at time zone 'Asia/Kolkata', 'FMDD Mon')
            || ', or the hire ends and the task takes offers again.', r.task_id);
      end if;
      v_reminded := v_reminded + 1;
    end loop;
  end if;

  -- 2. Money is there but the hire does not move: a person decides, never this job. Once per hire (team alerts are
  --    kept 30 days, so one still stuck after that is raised again).
  for r in
    select x.task_id, x.ref, left(x.title, 120) as title, x.why, x.since
      from (select t.id as task_id, coalesce(h.id, t.id) as ref, t.title,
                   case when t.funded_at is not null then 'paid, but the worker has not started'
                        else 'money was paid, held or may still arrive, but the hire is not marked paid' end as why,
                   case when t.funded_at is not null then greatest(t.funded_at, t.due_at)
                        else coalesce(h.created_at, (select max(a.created_at) from public.assignments a
                                                      where a.task_id = t.id and a.status = 'assigned'), t.updated_at)
                   end as since,
                   interval '3 days' as patience
              from public.tasks t
              left join lateral (select th.id, th.created_at from public.task_holds th
                                  where th.task_id = t.id and th.status in ('awaiting_payment', 'held')
                                  order by th.created_at desc limit 1) h on true
             where t.status = 'LOCKED' and private.hire_money_seen(t.id)
            union all
            -- A wrong amount was paid: told at once, whatever the task does now. It is not refunded by itself.
            select h.task_id, h.id, t.title, 'a payment of the wrong amount arrived and was not accepted or refunded',
                   h.updated_at, interval '0'
              from public.task_holds h join public.tasks t on t.id = h.task_id
             where h.status in ('awaiting_payment', 'expired') and h.provider_payment_id is not null
               and h.paid_at is null and h.updated_at > now() - interval '7 days') x
     where x.since <= now() - x.patience
       and not exists (select 1 from public.admin_alerts a
                        where a.kind = 'hire_money_stuck' and a.data ->> 'ref' = x.ref::text)
     order by x.since
     limit 50
  loop
    -- The same hold can be in both halves.
    if exists (select 1 from public.admin_alerts a
                where a.kind = 'hire_money_stuck' and a.data ->> 'ref' = r.ref::text) then continue; end if;
    perform public.record_admin_alert('hire_money_stuck', 'A hire with money needs a decision',
      '"' || r.title || '": ' || r.why || '. Nothing was reopened or cancelled. Open the task and decide.',
      jsonb_build_object('task_id', r.task_id, 'ref', r.ref, 'since', r.since::text));
    v_alerted := v_alerted + 1;
  end loop;

  -- 3. An open Hunt whose finds can no longer be accepted (the limits of hunt_accept_find, 339). A Hunt has no date
  --    to move, so its poster closes it or posts a new one. Only those that ended in the last 3 days.
  for r in
    select t.id, t.poster_id, t.title
      from public.tasks t
      cross join lateral (
        select least(greatest(t.hunt_until, private.hunt_hire_ended(t.id)) + interval '24 hours',
                     t.hunt_until + interval '7 days') as ends_at) e
     where t.status = 'OPEN' and t.hunt_window is not null
       and e.ends_at < now() and e.ends_at > now() - interval '3 days'
       and not exists (select 1 from public.notifications n
                        where n.task_id = t.id and n.user_id = t.poster_id and n.kind = 'date_passed')
     order by t.hunt_until
     limit 200
  loop
    perform private.notify(r.poster_id, 'date_passed', 'Your Hunt has ended',
      private.label(r.title) || ' takes no more finds. Close it, or post a new Hunt if you still need it.', r.id);
    v_hunts := v_hunts + 1;
  end loop;

  return jsonb_build_object('reminded', v_reminded, 'alerted', v_alerted, 'hunts_ended', v_hunts);
end;
$$;
revoke all on function private.run_unpaid_hires() from public, anon, authenticated, service_role;

-- ------------------------------------------------------------------ a Hunt's words ---

-- From 337; only "a day" became "3 days" in the two 'hire_expired' lines.
create or replace function private.hunt_notice_words()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task  public.tasks;
  v_name  text;
  v_mine  boolean;
  v_title text := new.title;
  v_body  text := new.body;
begin
  select * into v_task from public.tasks where id = new.task_id;
  if not found or v_task.hunt_window is null then return new; end if;
  v_name := private.label(v_task.title);
  v_mine := new.user_id = v_task.poster_id;

  case new.kind
    when 'payee_needed' then
      v_title := 'Your find was accepted: add your UPI to be paid';
      v_body := 'For ' || v_name || '. Add your UPI or bank so the customer can pay. It takes a minute.';
    when 'payee_ready' then
      v_title := 'Ready: pay to open the find';
      v_body := 'The finder added their UPI or bank for ' || v_name || '. TaskDrop holds your money until you approve.';
    when 'payee_waiting' then
      v_body := replace(new.body, 'pick someone else', 'accept another find');
    when 'funded' then
      v_title := private.who(v_task.poster_id, 'The customer') || ' paid for your find';
      v_body := v_name || ': TaskDrop holds your money. You are paid when they approve, or after '
        || private.setting_num('review_window_days', 3)::int || ' days.';
    when 'payment_held' then
      if exists (select 1 from public.hunt_finds f where f.task_id = v_task.id and f.status = 'accepted') then
        v_title := 'Paid. Your find is open';
        v_body := v_name || ': look at the find, then approve it or report a problem. TaskDrop holds '
          || private.rupees(v_task.funded_minor) || ' until then.';
      else
        v_body := private.rupees(v_task.funded_minor) || ' for ' || v_name
          || ' is held by TaskDrop. Tap "Open the find" on the task to see it.';
      end if;
    when 'hire_dropped' then
      v_body := 'They accepted your find for ' || v_name || ' but did not pay, and want to look at the other finds. '
        || 'They can still accept yours.'
        || case when private.payee_ready(new.user_id) then '' else ' Add your UPI or bank so they can pay you.' end;
    when 'hire_expired' then
      if v_mine then
        v_title := 'The find was not paid for';
        v_body := v_name || ': 3 days passed without a payment. You can accept a find again within a day.';
      else
        v_title := 'Your find was not paid for';
        v_body := v_name || ': the customer did not pay within 3 days. They can still accept your find.';
      end if;
    when 'reopened' then
      v_body := replace(replace(new.body, 'so new offers can come in', 'so you can accept another find'),
                        'pick someone else', 'accept another find');
    else
      null;
  end case;
  new.title := coalesce(v_title, new.title);
  new.body := coalesce(v_body, new.body);
  return new;
exception when others then
  return new; -- wording must never stop a notice
end;
$$;
revoke all on function private.hunt_notice_words() from public, anon, authenticated;

-- ------------------------------------------------------------------ the job ---

insert into private.cron_jobs (job, max_gap, money, timeout, once_per_ist_day) values
  ('unpaid-hires', interval '3 hours', false, interval '1 minute', false)
on conflict (job) do update
  set max_gap = excluded.max_gap, money = excluded.money, timeout = excluded.timeout,
      once_per_ist_day = excluded.once_per_ist_day;

-- Body from 382 plus the one new case.
create or replace function private.cron_dispatch(p_job text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
begin
  case p_job
    when 'job-watchdog' then
      return private.run_job_watchdog();
    when 'housekeeping' then
      return public.run_housekeeping();
    when 'outbox-prune' then
      return to_jsonb(public.outbox_prune());
    when 'user-sync-repair' then
      return public.user_sync_repair();
    when 'crm-rules' then
      return to_jsonb(public.run_crm_rules());
    when 'overdue-tasks' then
      return to_jsonb(public.run_overdue_tasks());
    when 'task-reminders' then
      return public.run_task_reminders();
    when 'sms-pumping-watch' then
      return public.run_sms_pumping_watch();
    when 'daily-digest' then
      return private.run_daily_digest();
    when 'public-snapshots' then
      return private.run_public_snapshots();
    when 'outbox-watchdog' then
      return public.run_outbox_watchdog();
    -- money sweeps (migration 202)
    when 'auto-complete-due' then
      return jsonb_build_object('completed', private.auto_complete_due());
    when 'settle-finished-campaigns' then
      return jsonb_build_object('settled', public.settle_finished_campaigns());
    -- chat window (migration 215)
    when 'chat-purge' then
      return private.purge_ended_chats(500);
    -- task alerts posted in quiet hours (migration 322)
    when 'task-alerts-morning' then
      return private.run_task_alerts_morning();
    -- one alert when a dispute waited over 48 hours (migration 382)
    when 'dispute-late-alert' then
      return private.run_dispute_late_alert();
    -- unpaid hires: one reminder, and stuck money to the team (migration 408)
    when 'unpaid-hires' then
      return private.run_unpaid_hires();
    when 'selftest-ok' then
      return jsonb_build_object('ok', true);
    when 'selftest-fail' then
      raise exception 'self-test failure on purpose: %', repeat('x', 400) using errcode = 'P0001';
    else
      raise exception 'cron job % has no case in private.cron_dispatch', p_job using errcode = '22023';
  end case;
end;
$fn$;
revoke all on function private.cron_dispatch(text) from public, anon, authenticated, service_role;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'unpaid-hires') then
    perform cron.unschedule('unpaid-hires');
  end if;
  perform cron.schedule('unpaid-hires', '46 * * * *',
    $c$set statement_timeout = '1min'; select private.run_cron_job('unpaid-hires')$c$);
end $$;
