-- 382 -- plan task 1.41, owner decisions 3 and 8 (answered 9 Dec 2026).
--
--   1. A dispute that has waited more than 48 hours raises ONE team alert (kind 'dispute_late'), never repeated
--      for the same dispute. The 48 hours match NEEDS_DEADLINE_HOURS.dispute in the admin repo. pg_cron job
--      'dispute-late-alert' runs hourly at :20 through private.run_cron_job, like the other watchdogs.
--   2. Support and Viewer may open the Payouts list WITHOUT bank details: two new read functions, the same rows
--      as admin_worker_payout_queue / _totals, but the UPI id and account number are masked in every status, and
--      IFSC and holder name are never returned. The existing functions (Admin and Finance only) are untouched.
--      Marking paid stays Admin/Finance only (admin_mark_payout_sent is unchanged). Sales is refused, as for money.
-- Adds only. Undo: supabase/undo/382_dispute_late_alert.down.sql.

-- ================================================================ 1. late dispute alert ===
create or replace function private.run_dispute_late_alert()
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  r record;
  v_n integer := 0;
begin
  for r in
    select t.id as task_id, left(t.title, 120) as title,
           coalesce(max(d.created_at), t.updated_at) as since
      from public.tasks t
      left join public.task_disputes d on d.task_id = t.id
     where t.status = 'DISPUTED'
     group by t.id, t.title, t.updated_at
    having coalesce(max(d.created_at), t.updated_at) < now() - interval '48 hours'
       -- Only disputes that went late in the last day: the hourly run catches each one; older ones (171 on staging
       -- when this shipped, mostly test data) stay in Needs you as late without a burst of alerts.
       and coalesce(max(d.created_at), t.updated_at) >= now() - interval '72 hours'
  loop
    -- One per dispute: the same task disputed again later has a new "since" and may alert once more.
    if not exists (select 1 from public.admin_alerts a
                    where a.kind = 'dispute_late' and a.data ->> 'task_id' = r.task_id::text
                      and a.data ->> 'since' = r.since::text) then
      insert into public.admin_alerts (kind, title, body, data)
      values ('dispute_late', 'A dispute is more than 48 hours late',
              '"' || r.title || '" has waited more than 48 hours for a decision. Open the task and decide it.',
              jsonb_build_object('task_id', r.task_id, 'since', r.since::text));
      v_n := v_n + 1;
    end if;
  end loop;
  return jsonb_build_object('alerted', v_n);
end;
$fn$;
revoke all on function private.run_dispute_late_alert() from public, anon, authenticated, service_role;

insert into private.cron_jobs (job, max_gap, money, timeout, once_per_ist_day) values
  ('dispute-late-alert', interval '3 hours', false, interval '1 minute', false)
on conflict (job) do update
  set max_gap = excluded.max_gap, money = excluded.money, timeout = excluded.timeout,
      once_per_ist_day = excluded.once_per_ist_day;

-- Body from 339 plus the one new case.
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

do $$
begin
  if exists (select 1 from cron.job where jobname = 'dispute-late-alert') then
    perform cron.unschedule('dispute-late-alert');
  end if;
  perform cron.schedule('dispute-late-alert', '20 * * * *',
    $c$set statement_timeout = '1min'; select private.run_cron_job('dispute-late-alert')$c$);
end $$;

-- ====================================================== 2. payouts list without bank details ===
create or replace function private.assert_money_viewer()
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor  uuid := auth.uid();
  v_claims jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  v_mfa    boolean;
begin
  if v_actor is null or not private.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  if private.is_money_blind() then
    raise exception 'Your staff role (Sales) does not include company money' using errcode = '42501';
  end if;
  select s.value = 'true'::jsonb into v_mfa from public.settings s where s.key = 'admin_require_mfa';
  if coalesce(v_mfa, true) and coalesce(v_claims ->> 'aal', '') <> 'aal2' then
    raise exception 'Verify your authenticator code first (Security page in the admin panel)'
      using errcode = '42501';
  end if;
  return v_actor;
end;
$$;
revoke all on function private.assert_money_viewer() from public, anon, authenticated;

create or replace function public.admin_worker_payout_queue_masked(p_status text default 'due')
returns table (id uuid, task_id uuid, task_title text, worker_id uuid, worker_name text, amount_minor bigint,
               kind text, rail text, status text, method text, upi text, account_number text, ifsc text,
               holder_name text, utr text, note text, created_at timestamptz, sent_at timestamptz)
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_me uuid := private.assert_money_viewer();
  v_status text := coalesce(nullif(p_status, ''), 'due');
begin
  if v_status not in ('due', 'sending', 'sent', 'failed', 'cancelled') then raise exception 'Unknown payout status'; end if;
  insert into public.admin_audit_log (actor, actor_kind, action, target_table, target_id, detail)
  values (v_me, 'admin', 'money.payout_queue_view_masked', 'worker_payouts', v_status, null);
  return query
    select p.id, p.task_id, left(t.title, 120), p.worker_id, pr.display_name, p.amount_minor, p.kind, p.rail, p.status,
           d.method,
           case when d.upi is not null then '••••@' || split_part(d.upi, '@', 2) end,
           case when d.account_number is not null then '••' || right(d.account_number, 4) end,
           null::text, null::text, p.utr, p.note, p.created_at, p.sent_at
      from public.worker_payouts p
      left join public.tasks t on t.id = p.task_id
      left join public.profiles pr on pr.id = p.worker_id
      left join private.payout_destinations d on d.user_id = p.worker_id
     where p.status = v_status
     order by case when v_status in ('due', 'failed') then p.created_at end asc,
              p.created_at desc
     limit 500;
end;
$$;
revoke all on function public.admin_worker_payout_queue_masked(text) from public, anon;
grant execute on function public.admin_worker_payout_queue_masked(text) to authenticated;

create or replace function public.admin_worker_payout_totals_masked()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_me uuid := private.assert_money_viewer();
begin
  return (select jsonb_build_object(
    'due_minor', coalesce(sum(amount_minor) filter (where status in ('due', 'sending')), 0),
    'due_count', count(*) filter (where status in ('due', 'sending')),
    'sent_today_minor', coalesce(sum(amount_minor) filter (
       where status = 'sent' and sent_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'), 0),
    'failed_count', count(*) filter (where status = 'failed'))
    from public.worker_payouts);
end;
$$;
revoke all on function public.admin_worker_payout_totals_masked() from public, anon;
grant execute on function public.admin_worker_payout_totals_masked() to authenticated;
