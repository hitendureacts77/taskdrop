-- 319: timed jobs start one at a time, the wallet sweep runs hourly, and a database stall is reported once
-- (full app review G9 and G10).
--
-- G10 cause (staging, 27 Nov to 3 Dec): every failed row in cron.job_run_details says "job startup timeout".
-- pg_cron here connects like any other client (cron.use_background_workers is off) and gives up after 10 s. The
-- clusters are times when the whole database was stalled (simple queries took 10 to 17 s and the API answered 5xx,
-- for about four and a half hours on 3 Dec, after a burst of test traffic on the free compute). A stall cannot be
-- fixed from SQL; the compute size does that. What SQL can do: ask for fewer connections at once (up to five jobs
-- started in the same minute), start fewer runs, and not send one alert per job for one stall.
--
-- G9: settle_cleared_earnings() moves wallet-era earnings from "clearing" to "balance" when clear_at passes. It is
-- not dead: tasks paid under money_flow = 'wallet' still clear through it (staging has some waiting), and the wallet
-- path stays until the owner removes it. The clearing period is days, so hourly is soon enough; every 5 minutes was
-- 288 runs a day for nothing. Under Plan B a run finds no rows through tasks_due_to_clear_idx.
--
-- H10: Inngest's free plan allows 50,000 executions a month and nothing warned before it ran out (16 Nov). The
-- watchdog now estimates the month's pace once an hour from our own events and leaves a team alert at 70%.
--
-- Money rules do not change: no sweep function is touched, only when it is started.
-- Undo: supabase/undo/319_cron_spread_and_wallet_sweep.down.sql.

update private.cron_jobs set max_gap = interval '3 hours' where job = 'settle-cleared-often';
update private.cron_jobs set max_gap = interval '25 minutes' where job = 'job-watchdog';

-- ---- the start minutes -------------------------------------------------------------------------------
-- With these, no two jobs start in the same minute. job-watchdog keeps a start before minute 5 (:04), which is when
-- it prunes the run history. The command of each job is left as it is.
do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('job-watchdog',          '4-59/10 * * * *'),
      ('auto-complete-due',     '12-59/15 * * * *'),
      ('settle-cleared-often',  '29 * * * *'),
      ('sms-pumping-watch',     '8,26,38,56 * * * *'),
      ('housekeeping',          '19 * * * *'),
      ('outbox-prune',          '49 22 * * *'),
      ('outbox-prune-catchup',  '49 23 * * *')
    ) as t(jobname, schedule)
  loop
    perform cron.alter_job(j.jobid, schedule => r.schedule) from cron.job j where j.jobname = r.jobname;
  end loop;
end $$;

-- ---- the Inngest pace warning (H10) --------------------------------------------------------------------
-- An estimate, not Inngest's own count (their Billing > Usage page is the truth). Timers: about 230 executions a
-- day (docs/INNGEST.md, "Run budget"). Events: the last 7 days of private.outbox, times what each kind costs.
-- Retries are not counted. Change the numbers here when the Inngest functions change.
create or replace function private.inngest_month_estimate()
returns integer
language sql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
  select ((230 + coalesce(sum(case
              when o.kind = 'user.deleted' then 3
              when o.kind in ('notification.created', 'money.move', 'job.failed', 'support.opened',
                              'withdrawal.requested', 'payout.failed', 'dispute.opened', 'money.mismatch',
                              'money.move_failed') then 1
              else 0
            end), 0) / 7.0) * 30)::integer
    from private.outbox o
   where o.created_at > now() - interval '7 days';
$fn$;
revoke all on function private.inngest_month_estimate() from public, anon, authenticated, service_role;

create or replace function private.warn_inngest_runs(p_limit integer default 50000)
returns boolean
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  v_estimate integer := private.inngest_month_estimate();
begin
  if v_estimate < p_limit * 0.7
     or exists (select 1 from public.admin_alerts a
                 where a.kind = 'inngest_runs' and a.created_at > now() - interval '7 days') then
    return false;
  end if;
  perform public.record_admin_alert(
    'inngest_runs',
    'Background job runs may run out this month',
    'At the pace of the last 7 days, Inngest would use about ' || v_estimate || ' of ' || p_limit
      || ' executions a month (an estimate). Check Billing, then Usage, in the Inngest dashboard.',
    jsonb_build_object('estimate', v_estimate, 'limit', p_limit));
  return true;
end;
$fn$;
revoke all on function private.warn_inngest_runs(integer) from public, anon, authenticated, service_role;

-- ---- the watchdog: one report for one stall ------------------------------------------------------------
-- As migration 198, except for runs that failed because they never started. Those are one stall of the database,
-- not a fault of each job: three or more in 15 minutes are reported once, as 'pg-cron-startup'. One or two are left
-- alone (the next run does the work). A job that really stays down is still reported on its own as STALE.
create or replace function private.run_job_watchdog()
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  v_job       text;
  v_stale     text[] := '{}';
  v_cron      text[] := '{}';
  v_unstarted integer := 0;
  v_pruned    integer := 0;
  v_details   integer := 0;
  v_reconcile boolean := true;
begin
  for v_job in select s.job from private.stopped_cron_jobs() s loop
    perform private.report_job_failure(v_job, 'STALE', null);
    v_stale := v_stale || v_job;
  end loop;

  for v_job in
    select distinct substring(d.command from $re$run_cron_job\('([a-z0-9-]+)'\)$re$)
      from cron.job_run_details d
     where d.status = 'failed'
       and d.return_message is distinct from 'job startup timeout'
       and d.start_time > now() - interval '15 minutes'
       and d.command like '%private.run_cron_job(%'
  loop
    if v_job is not null then
      perform private.report_job_failure(v_job, 'CRON', null);
      v_cron := v_cron || v_job;
    end if;
  end loop;

  select count(*) into v_unstarted
    from cron.job_run_details d
   where d.status = 'failed'
     and d.return_message = 'job startup timeout'
     and d.start_time > now() - interval '15 minutes'
     and d.command like '%private.run_cron_job(%';
  if v_unstarted >= 3 then
    perform private.report_job_failure('pg-cron-startup', 'CRON', null);
    v_cron := v_cron || 'pg-cron-startup'::text;
  end if;

  -- Inngest's nightly-reconcile writes a reconciliation_runs row every night (02:30 IST).
  if not exists (select 1 from public.reconciliation_runs r where r.ran_at > now() - interval '26 hours') then
    perform private.report_job_failure('nightly-reconcile', 'STALE', null);
    v_reconcile := false;
  end if;

  if extract(minute from now() at time zone 'UTC') < 5 then
    delete from private.job_runs where started_at < now() - interval '30 days';
    get diagnostics v_pruned = row_count;
    delete from cron.job_run_details where end_time < now() - interval '7 days';
    get diagnostics v_details = row_count;
    begin
      perform private.warn_inngest_runs();
    exception when others then
      null; -- a warning must never stop the watchdog
    end;
  end if;

  return jsonb_build_object('stale', to_jsonb(v_stale), 'cron_failed', to_jsonb(v_cron), 'unstarted', v_unstarted,
                            'reconcile_ran', v_reconcile,
                            'pruned_runs', v_pruned, 'pruned_cron_details', v_details);
end;
$fn$;
revoke all on function private.run_job_watchdog() from public, anon, authenticated, service_role;

-- The same report as migration 198, with its own words for the stall.
create or replace function private.report_job_failure(p_job text, p_sqlstate text, p_run_id bigint default null)
returns boolean
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  v_money  boolean;
  v_window interval;
  v_state  text := left(coalesce(p_sqlstate, 'XXXXX'), 10);
  v_job    text := left(p_job, 80);
begin
  select c.money into v_money from private.cron_jobs c where c.job = v_job;
  v_money := coalesce(v_money, false);
  v_window := case
                when v_state = 'STALE' then interval '6 hours'
                when v_money then interval '15 minutes'
                else interval '1 hour'
              end;

  if exists (select 1 from public.admin_alerts a
              where a.kind = 'job_failed'
                and a.data ->> 'job' = v_job
                and ((a.data ->> 'sqlstate') = 'STALE') = (v_state = 'STALE')
                and a.created_at > now() - v_window) then
    return false;
  end if;

  perform public.record_admin_alert(
    'job_failed',
    case when v_job = 'pg-cron-startup' then 'Timed jobs could not start' else 'Background job failed: ' || v_job end,
    case
      when v_job = 'pg-cron-startup'
        then 'The database was too busy to start several timed jobs. Their next runs try again. If this repeats, the database needs a bigger compute size.'
      when v_state = 'STALE' then 'The database job "' || v_job || '" has not finished a run in time. It may have stopped.'
      when v_state = 'CRON'  then 'The database job "' || v_job || '" failed inside pg_cron itself (see cron.job_run_details).'
      else 'The database job "' || v_job || '" failed with code ' || v_state || '. Its work was rolled back; the next run tries again.'
    end
      || case when v_money then ' It is a money job.' else '' end,
    jsonb_build_object('job', v_job, 'sqlstate', v_state, 'run_id', p_run_id, 'money', v_money));

  perform private.emit_event('job.failed',
    jsonb_build_object('job', v_job, 'sqlstate', v_state, 'run_id', p_run_id, 'money', v_money));
  return true;
end;
$fn$;
revoke all on function private.report_job_failure(text, text, bigint) from public, anon, authenticated, service_role;
