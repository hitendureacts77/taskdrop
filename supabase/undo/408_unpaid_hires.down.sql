-- Undo for 20261217100000_408_unpaid_hires.sql. Run by hand only (see README.md here).
-- Stops the job, puts the 24 hour limit and the functions of 292, 337 and 382 back. Notices and alerts already sent
-- stay, and so does the empty-able column task_holds.reminded_at (nothing reads it any more).
begin;

do $$ begin
  if exists (select 1 from cron.job where jobname = 'unpaid-hires') then perform cron.unschedule('unpaid-hires'); end if;
end $$;
delete from private.cron_jobs where job = 'unpaid-hires';

do $$
begin
  update public.settings set value = to_jsonb(24) where key = 'plan_b_unpaid_hours' and value = to_jsonb(72);
  if found then
    update public.task_holds set expires_at = expires_at - interval '48 hours'
     where status in ('awaiting_payment', 'held') and expires_at is not null;
  end if;
end $$;

create or replace function public.plan_b_expire_unpaid()
returns integer
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_hold  record;
  v_fund  record;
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
        v_body := v_name || ': a day passed without a payment. You can accept a find again within a day.';
      else
        v_title := 'Your find was not paid for';
        v_body := v_name || ': the customer did not pay within a day. They can still accept your find.';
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

drop function if exists private.run_unpaid_hires();
drop function if exists private.end_unpaid_hire(uuid);
drop function if exists private.hire_money_seen(uuid);

commit;
