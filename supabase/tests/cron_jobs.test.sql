-- Plan task 3.5c: the pg_cron job runner (migration 198 onward).
--
-- What is asserted:
--   1. An unknown job raises.
--   2. A failing job (selftest-fail) leaves one `failed` run row with its SQLSTATE and at most 300
--      characters of message, one `job_failed` team alert and one `job.failed` outbox row whose data
--      holds only job, sqlstate, run_id and money.
--   3. A second failure within the hour adds a run row but no second alert or event.
--   4. The wrapper takes a non-blocking advisory lock (one test session cannot open a second one,
--      so the source is checked).
--   5. A watched job past its max_gap is reported once as STALE by the watchdog; cron_health lists
--      it and says `report` once, then not again within the hour.
--   6. A once-a-day job run twice on one India date: ok, then skipped.
--   7. job-watchdog runs green through the wrapper and is scheduled every 10 minutes.
--   8. The private functions are closed to anon, authenticated and service_role; cron_health is
--      closed to anon and authenticated and open to service_role.
--   9. Every scheduled pg_cron job of ours calls the wrapper with a statement_timeout, and every
--      job it names is listed in private.cron_jobs and has a case in private.cron_dispatch.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/cron_jobs.test.sql

begin;

-- ---- 1. unknown job -----------------------------------------------------------
do $$
begin
  begin
    perform private.run_cron_job('no-such-job');
    raise exception 'FAIL: an unknown job did not raise';
  exception when sqlstate '22023' then
    null;
  end;
end $$;

-- ---- 2 + 3. a failing job -------------------------------------------------------
do $$
declare
  v_out    jsonb;
  v_row    private.job_runs%rowtype;
  v_keys   text[];
  v_alerts integer;
  v_events integer;
begin
  delete from public.admin_alerts where kind = 'job_failed';
  delete from private.outbox where kind = 'job.failed';

  v_out := private.run_cron_job('selftest-fail');
  if v_out ->> 'status' <> 'failed' then
    raise exception 'FAIL: selftest-fail did not report failed: %', v_out;
  end if;

  select * into v_row from private.job_runs where id = (v_out ->> 'run')::bigint;
  if v_row.status <> 'failed' or v_row.sqlstate <> 'P0001' then
    raise exception 'FAIL: the failed run row is wrong: % %', v_row.status, v_row.sqlstate;
  end if;
  if length(v_row.error) > 300 or length(v_row.error) < 30 then
    raise exception 'FAIL: the error text is not cut to 300 characters: %', length(v_row.error);
  end if;

  select count(*) into v_alerts from public.admin_alerts where kind = 'job_failed' and data ->> 'job' = 'selftest-fail';
  if v_alerts <> 1 then
    raise exception 'FAIL: expected one job_failed alert, found %', v_alerts;
  end if;

  select count(*) into v_events from private.outbox where kind = 'job.failed' and data ->> 'job' = 'selftest-fail';
  if v_events <> 1 then
    raise exception 'FAIL: expected one job.failed event, found %', v_events;
  end if;
  select array_agg(k order by k) into v_keys
    from private.outbox o, jsonb_object_keys(o.data) k
   where o.kind = 'job.failed' and o.data ->> 'job' = 'selftest-fail';
  if v_keys is distinct from array['job', 'money', 'run_id', 'sqlstate'] then
    raise exception 'FAIL: the job.failed event carries more than ids and codes: %', v_keys;
  end if;
  if (select data -> 'money' from private.outbox where kind = 'job.failed' limit 1) <> 'false'::jsonb then
    raise exception 'FAIL: a non-money job was marked money';
  end if;

  -- 3. A second failure within the hour: one more run row, no second alert or event.
  perform private.run_cron_job('selftest-fail');
  if (select count(*) from private.job_runs where job = 'selftest-fail' and status = 'failed') < 2 then
    raise exception 'FAIL: the second failure left no run row';
  end if;
  if (select count(*) from public.admin_alerts where kind = 'job_failed' and data ->> 'job' = 'selftest-fail') <> 1 then
    raise exception 'FAIL: a second failure within the hour added another alert';
  end if;
  if (select count(*) from private.outbox where kind = 'job.failed' and data ->> 'job' = 'selftest-fail') <> 1 then
    raise exception 'FAIL: a second failure within the hour added another event';
  end if;
end $$;

-- ---- 4. one run at a time ---------------------------------------------------------
do $$
begin
  if pg_get_functiondef('private.run_cron_job(text)'::regprocedure) not like '%pg_try_advisory_xact_lock%' then
    raise exception 'FAIL: run_cron_job does not take a non-blocking advisory lock';
  end if;
end $$;

-- ---- 5. a stopped job ---------------------------------------------------------------
do $$
declare
  v_health jsonb;
begin
  delete from public.admin_alerts where kind = 'job_failed';
  delete from public.settings where key = 'cron_health_reported_at';
  update private.cron_jobs set max_gap = interval '5 minutes', created_at = now() - interval '1 day'
   where job = 'selftest-ok';
  delete from private.job_runs where job = 'selftest-ok';

  perform private.run_job_watchdog();
  if (select count(*) from public.admin_alerts
       where kind = 'job_failed' and data ->> 'job' = 'selftest-ok' and data ->> 'sqlstate' = 'STALE') <> 1 then
    raise exception 'FAIL: a job past its max_gap was not reported once as STALE';
  end if;
  perform private.run_job_watchdog();
  if (select count(*) from public.admin_alerts where kind = 'job_failed' and data ->> 'job' = 'selftest-ok') <> 1 then
    raise exception 'FAIL: a stopped job was reported twice within 6 hours';
  end if;

  v_health := public.cron_health();
  if not (v_health -> 'stopped') @> '[{"job":"selftest-ok"}]'::jsonb or (v_health ->> 'report')::boolean is not true then
    raise exception 'FAIL: cron_health did not list the stopped job with report=true: %', v_health;
  end if;
  v_health := public.cron_health();
  if (v_health ->> 'report')::boolean then
    raise exception 'FAIL: cron_health said report twice within the hour';
  end if;

  -- A green run makes it fresh again.
  perform private.run_cron_job('selftest-ok');
  if exists (select 1 from private.stopped_cron_jobs() where job = 'selftest-ok') then
    raise exception 'FAIL: a job with a fresh ok run still counts as stopped';
  end if;
  update private.cron_jobs set max_gap = null where job = 'selftest-ok';
end $$;

-- ---- 6. once a day ----------------------------------------------------------------------
do $$
declare
  v_first  jsonb;
  v_second jsonb;
begin
  update private.cron_jobs set once_per_ist_day = true where job = 'selftest-ok';
  delete from private.job_runs where job = 'selftest-ok';
  v_first := private.run_cron_job('selftest-ok');
  v_second := private.run_cron_job('selftest-ok');
  if v_first ->> 'status' <> 'ok' or v_second ->> 'status' <> 'skipped' or v_second ->> 'reason' <> 'done today' then
    raise exception 'FAIL: a once-a-day job ran twice: % then %', v_first, v_second;
  end if;
  update private.cron_jobs set once_per_ist_day = false where job = 'selftest-ok';
end $$;

-- ---- 7. the watchdog itself -------------------------------------------------------------
do $$
declare
  v_out jsonb;
begin
  v_out := private.run_cron_job('job-watchdog');
  if v_out ->> 'status' <> 'ok' then
    raise exception 'FAIL: job-watchdog did not run green: %', v_out;
  end if;
  if not exists (select 1 from cron.job
                  where jobname = 'job-watchdog' and schedule = '4-59/10 * * * *'
                    and command like '%select private.run_cron_job(''job-watchdog'')%') then
    raise exception 'FAIL: job-watchdog is not scheduled every 10 minutes through the wrapper';
  end if;
end $$;

-- ---- 8. who may call what ---------------------------------------------------------------
do $$
declare
  v_fn   text;
  v_role text;
begin
  foreach v_fn in array array[
    'private.run_cron_job(text)', 'private.cron_dispatch(text)', 'private.run_job_watchdog()',
    'private.report_job_failure(text,text,bigint)', 'private.stopped_cron_jobs()'] loop
    foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
      if has_function_privilege(v_role, v_fn, 'execute') then
        raise exception 'FAIL: % can execute %', v_role, v_fn;
      end if;
    end loop;
  end loop;
  foreach v_role in array array['anon', 'authenticated'] loop
    if has_function_privilege(v_role, 'public.cron_health()', 'execute') then
      raise exception 'FAIL: % can execute cron_health', v_role;
    end if;
    if has_table_privilege(v_role, 'private.job_runs', 'select') or has_table_privilege(v_role, 'private.cron_jobs', 'select') then
      raise exception 'FAIL: % can read the job tables', v_role;
    end if;
  end loop;
  if not has_function_privilege('service_role', 'public.cron_health()', 'execute') then
    raise exception 'FAIL: service_role cannot execute cron_health';
  end if;
end $$;

-- ---- 9. every scheduled job goes through the wrapper -------------------------------------
do $$
declare
  v_cmd text;
  v_job text;
begin
  for v_cmd in select command from cron.job where command like '%run_cron_job%' loop
    if v_cmd !~ $re$^set statement_timeout = '[0-9]+min'; select private\.run_cron_job\('[a-z0-9-]+'\)\Z$re$ then
      raise exception 'FAIL: a pg_cron command does not have the wrapper shape: %', v_cmd;
    end if;
    v_job := substring(v_cmd from $re$run_cron_job\('([a-z0-9-]+)'\)$re$);
    if not exists (select 1 from private.cron_jobs where job = v_job) then
      raise exception 'FAIL: scheduled job % is not in private.cron_jobs', v_job;
    end if;
    if pg_get_functiondef('private.cron_dispatch(text)'::regprocedure) not like '%''' || v_job || '''%' then
      raise exception 'FAIL: scheduled job % has no case in cron_dispatch', v_job;
    end if;
  end loop;
end $$;

-- ---- 10. the moved jobs: each runs green through the wrapper and is scheduled as planned ----------
do $$
declare
  r     record;
  v_out jsonb;
begin
  for r in
    select * from (values
      -- PR 2 (migration 199)
      ('housekeeping',             'housekeeping',     '19 * * * *'),
      ('outbox-prune',             'outbox-prune',     '49 22 * * *'),
      ('outbox-prune-catchup',     'outbox-prune',     '49 23 * * *'),
      ('user-sync-repair',         'user-sync-repair', '40 21 * * *'),
      ('user-sync-repair-catchup', 'user-sync-repair', '40 22 * * *'),
      ('crm-rules',                'crm-rules',        '0 */3 * * *'),
      ('overdue-tasks',            'overdue-tasks',    '1-59/10 * * * *'),
      -- PR 3 (migration 200)
      ('task-reminders',           'task-reminders',    '2-59/15 * * * *'),
      ('sms-pumping-watch',        'sms-pumping-watch', '8,26,38,56 * * * *'),
      ('daily-digest',             'daily-digest',      '30 3 * * *'),
      ('daily-digest-catchup',     'daily-digest',      '30 4 * * *'),
      ('public-snapshots',         'public-snapshots',  '3-59/10 * * * *'),
      -- PR 4 (migration 201)
      ('outbox-watchdog',          'outbox-watchdog',   '5-59/10 * * * *')
    ) as t(jobname, job, schedule)
  loop
    if not exists (select 1 from cron.job
                    where jobname = r.jobname and schedule = r.schedule and active
                      and command like '%select private.run_cron_job(''' || r.job || ''')') then
      raise exception 'FAIL: pg_cron job % is not scheduled at % through the wrapper', r.jobname, r.schedule;
    end if;
  end loop;

  for r in select unnest(array['housekeeping', 'outbox-prune', 'user-sync-repair', 'crm-rules', 'overdue-tasks',
                                   'task-reminders', 'sms-pumping-watch', 'public-snapshots', 'outbox-watchdog']) as job loop
    delete from private.job_runs where job = r.job;
    v_out := private.run_cron_job(r.job);
    if v_out ->> 'status' <> 'ok' then
      raise exception 'FAIL: % did not run green through the wrapper: % (%)', r.job, v_out,
        (select error from private.job_runs where id = (v_out ->> 'run')::bigint);
    end if;
  end loop;
end $$;

-- ---- 11. the daily digest: the same words as the old Inngest job, once a day --------------------
do $$
declare
  v_alert jsonb;
  v_out   jsonb;
begin
  -- The fixed input and expected text of the old digestAlert test (supabase/functions/inngest/jobs.test.ts).
  v_alert := private.digest_alert(jsonb_build_object(
    'date', '2026-10-12', 'people_total', 40, 'new_people', 3, 'jobs_posted', 7, 'jobs_finished', 5,
    'earned_rupees', 1234.5,
    'open_disputes', 1, 'open_help_requests', 4));
  if v_alert ->> 'kind' <> 'digest' or v_alert ->> 'title' <> 'Morning brief, 2026-10-12' then
    raise exception 'FAIL: digest kind or title changed: %', v_alert;
  end if;
  if v_alert ->> 'body' <> E'3 new people (40 in all)\n7 jobs posted, 5 finished\nTaskDrop earned ₹1,234.5\n1 open disputes, 4 open help requests
Needs a look:
• 1 open dispute' then
    raise exception 'FAIL: digest words changed: %', v_alert ->> 'body';
  end if;
  if private.digest_alert('{}'::jsonb) ->> 'title' <> 'Morning brief, today' then
    raise exception 'FAIL: a digest with no date does not say today';
  end if;
  if private.inr(1234567.891) <> '₹12,34,567.89' or private.inr(0) <> '₹0' or private.inr(999) <> '₹999'
     or private.inr(1000) <> '₹1,000' or private.inr(null) <> '₹0' then
    raise exception 'FAIL: rupees are not written the Indian way: % % % %', private.inr(1234567.891), private.inr(0), private.inr(999), private.inr(1000);
  end if;

  delete from public.admin_alerts where kind = 'digest';
  delete from private.job_runs where job = 'daily-digest';
  v_out := private.run_cron_job('daily-digest');
  if v_out ->> 'status' <> 'ok' then
    raise exception 'FAIL: the digest did not run green: %', v_out;
  end if;
  v_out := private.run_cron_job('daily-digest');   -- the catch-up an hour later
  if v_out ->> 'status' <> 'skipped' then
    raise exception 'FAIL: the digest catch-up ran a second time: %', v_out;
  end if;
  if (select count(*) from public.admin_alerts where kind = 'digest') <> 1 then
    raise exception 'FAIL: expected one digest alert';
  end if;
end $$;

-- ---- 12. the public lists' age check --------------------------------------------------------------
do $$
declare
  v_out jsonb;
  v_marker timestamptz;
begin
  delete from public.admin_alerts where kind in ('public_snapshots_stale', 'job_failed');

  -- 40 minutes old: one stale alert and one failure report.
  insert into public.settings (key, value) values ('public_snapshots_last_ok', to_jsonb(now() - interval '40 minutes'))
  on conflict (key) do update set value = excluded.value;
  v_out := private.run_public_snapshots();
  if (select count(*) from public.admin_alerts where kind = 'public_snapshots_stale') <> 1 then
    raise exception 'FAIL: a 40-minute-old copy did not leave one stale alert';
  end if;
  if (select count(*) from public.admin_alerts where kind = 'job_failed' and data ->> 'job' = 'public-snapshots') <> 1 then
    raise exception 'FAIL: a 40-minute-old copy was not reported';
  end if;
  -- The refresh moved the marker.
  select (value #>> '{}')::timestamptz into v_marker from public.settings where key = 'public_snapshots_last_ok';
  if v_marker < now() - interval '1 minute' then
    raise exception 'FAIL: a finished refresh did not move the marker';
  end if;

  -- 50 minutes old: a report, but no new stale alert.
  delete from public.admin_alerts where kind = 'job_failed';
  update public.settings set value = to_jsonb(now() - interval '50 minutes') where key = 'public_snapshots_last_ok';
  v_out := private.run_public_snapshots();
  if (select count(*) from public.admin_alerts where kind = 'public_snapshots_stale') <> 1 then
    raise exception 'FAIL: a 50-minute-old copy left another stale alert';
  end if;
  if (select count(*) from public.admin_alerts where kind = 'job_failed' and data ->> 'job' = 'public-snapshots') <> 1 then
    raise exception 'FAIL: a 50-minute-old copy was not reported';
  end if;

  -- Not a time: treated as never recorded, no alert.
  delete from public.admin_alerts where kind in ('public_snapshots_stale', 'job_failed');
  update public.settings set value = '"not a time"'::jsonb where key = 'public_snapshots_last_ok';
  perform private.run_public_snapshots();
  if exists (select 1 from public.admin_alerts where kind in ('public_snapshots_stale', 'job_failed')) then
    raise exception 'FAIL: an unreadable marker raised an alert';
  end if;
end $$;

-- ---- 13. the outbox watchdog (25 minutes) and the nightly money check heartbeat --------------------
do $$
declare
  v_out jsonb;
begin
  delete from private.outbox where sent_at is null;
  delete from public.admin_alerts where kind in ('outbox_stuck', 'job_failed');

  -- 20 minutes unsent: not stuck yet under the 25-minute rule.
  insert into private.outbox (kind, data, created_at) values ('test.young', '{}'::jsonb, now() - interval '20 minutes');
  v_out := private.run_cron_job('outbox-watchdog');
  if v_out ->> 'status' <> 'ok' or exists (select 1 from public.admin_alerts where kind = 'outbox_stuck') then
    raise exception 'FAIL: a 20-minute-old event was called stuck: %', v_out;
  end if;

  -- 30 minutes unsent: one alert, and a second run stays quiet.
  insert into private.outbox (kind, data, created_at) values ('test.old', '{}'::jsonb, now() - interval '30 minutes');
  perform private.run_cron_job('outbox-watchdog');
  perform private.run_cron_job('outbox-watchdog');
  if (select count(*) from public.admin_alerts where kind = 'outbox_stuck') <> 1 then
    raise exception 'FAIL: a 30-minute-old event did not leave exactly one alert';
  end if;

  -- No reconciliation_runs row in 26 hours: nightly-reconcile is reported once.
  delete from public.reconciliation_runs;
  perform private.run_job_watchdog();
  perform private.run_job_watchdog();
  if (select count(*) from public.admin_alerts
       where kind = 'job_failed' and data ->> 'job' = 'nightly-reconcile' and data ->> 'sqlstate' = 'STALE') <> 1 then
    raise exception 'FAIL: a missing nightly money check was not reported exactly once';
  end if;

  -- A recent row: quiet.
  delete from public.admin_alerts where kind = 'job_failed';
  insert into public.reconciliation_runs (kind, from_day, to_day) values ('internal', current_date - 3, current_date);
  v_out := private.run_job_watchdog();
  if (v_out ->> 'reconcile_ran')::boolean is not true
     or exists (select 1 from public.admin_alerts where kind = 'job_failed' and data ->> 'job' = 'nightly-reconcile') then
    raise exception 'FAIL: a recent money check was reported as missing: %', v_out;
  end if;
end $$;

-- ---- 14. the money sweeps (migration 202): on pg_cron through the wrapper, money = true, safe twice ----
do $$
declare
  r        record;
  v_out    jsonb;
  v_wallet text;
  v_counts bigint[];
  v_event  jsonb;
begin
  for r in
    select * from (values
      ('auto-complete-due',         '12-59/15 * * * *', interval '45 minutes'),
      ('settle-finished-campaigns', '7 * * * *',    interval '2 hours')
    ) as t(job, schedule, max_gap)
  loop
    if not exists (select 1 from cron.job
                    where jobname = r.job and schedule = r.schedule and active
                      and command = format('set statement_timeout = ''5min''; select private.run_cron_job(%L)', r.job)) then
      raise exception 'FAIL: money sweep % is not scheduled at % through the wrapper', r.job, r.schedule;
    end if;
    if not exists (select 1 from private.cron_jobs
                    where job = r.job and money and max_gap = r.max_gap and not once_per_ist_day) then
      raise exception 'FAIL: money sweep % is not listed as a money job with max_gap %', r.job, r.max_gap;
    end if;
  end loop;

  -- The old names and bare commands are gone.
  if exists (select 1 from cron.job where jobname = 'settle-cleared-earnings')
     or exists (select 1 from cron.job
                 where command ~ '(auto_complete_due|settle_cleared_earnings|settle_finished_campaigns)\(\)') then
    raise exception 'FAIL: a bare money sweep is still scheduled outside the wrapper';
  end if;

  -- Each sweep runs green through the wrapper, and a second run right after changes no money.
  for r in select unnest(array['auto-complete-due', 'settle-finished-campaigns']) as job loop
    delete from private.job_runs where job = r.job;
    v_out := private.run_cron_job(r.job);
    if v_out ->> 'status' <> 'ok' then
      raise exception 'FAIL: % did not run green through the wrapper: % (%)', r.job, v_out,
        (select error from private.job_runs where id = (v_out ->> 'run')::bigint);
    end if;

    select coalesce(md5(string_agg(w::text, ',' order by w.user_id)), '') into v_wallet from public.wallets w;
    v_counts := array[(select count(*) from public.money_ledger), (select count(*) from public.platform_ledger),
                      (select count(*) from public.wallet_adjustments)];
    v_out := private.run_cron_job(r.job);
    if v_out ->> 'status' <> 'ok' then
      raise exception 'FAIL: % second run was not green: %', r.job, v_out;
    end if;
    if (select coalesce(md5(string_agg(w::text, ',' order by w.user_id)), '') from public.wallets w) <> v_wallet
       or array[(select count(*) from public.money_ledger), (select count(*) from public.platform_ledger),
                (select count(*) from public.wallet_adjustments)] <> v_counts then
      raise exception 'FAIL: a second % run right after the first changed money', r.job;
    end if;
    if (select coalesce((select value::text::bigint from jsonb_each(result) limit 1), 0)
          from private.job_runs where id = (v_out ->> 'run')::bigint) <> 0 then
      raise exception 'FAIL: a second % run found due work the first one left: %', r.job,
        (select result from private.job_runs where id = (v_out ->> 'run')::bigint);
    end if;
  end loop;

  -- A failing money sweep is reported as a money job (Sentry "fatal").
  delete from public.admin_alerts where kind = 'job_failed';
  delete from private.outbox where kind = 'job.failed';
  perform private.report_job_failure('settle-finished-campaigns', 'P0001', null);
  select data into v_event from private.outbox where kind = 'job.failed' order by created_at desc limit 1;
  if v_event is null or (v_event ->> 'money')::boolean is not true or v_event ->> 'job' <> 'settle-finished-campaigns' then
    raise exception 'FAIL: a failing money sweep was not reported as a money job: %', v_event;
  end if;
  if not exists (select 1 from public.admin_alerts where kind = 'job_failed' and data ->> 'job' = 'settle-finished-campaigns') then
    raise exception 'FAIL: a failing money sweep left no team alert';
  end if;

  -- 339: the clearing sweep is gone from pg_cron and the dispatcher; its line in the list stays, may never count as late.
  if exists (select 1 from cron.job where jobname = 'settle-cleared-often') then
    raise exception 'FAIL: settle-cleared-often is still scheduled in pg_cron';
  end if;
  if pg_get_functiondef('private.cron_dispatch(text)'::regprocedure) like '%settle-cleared-often%'
     or pg_get_functiondef('private.cron_dispatch(text)'::regprocedure) like '%settle_cleared_earnings%' then
    raise exception 'FAIL: cron_dispatch still knows the clearing sweep';
  end if;
  if not exists (select 1 from private.cron_jobs where job = 'settle-cleared-often' and max_gap = interval '100 years') then
    raise exception 'FAIL: settle-cleared-often must stay in private.cron_jobs with a 100 year max_gap';
  end if;
  if exists (select 1 from private.stopped_cron_jobs() where job = 'settle-cleared-often') then
    raise exception 'FAIL: the retired clearing sweep shows as stopped';
  end if;
end $$;

-- ---- 15. one start a minute (migration 319) -----------------------------------------------
-- Each start opens a connection and pg_cron gives up after 10 s ("job startup timeout"), so no two jobs share a
-- minute. The minute field is expanded here: a number, a list, or a-b/n and */n.
do $$
declare
  v_clash text;
begin
  with jobs as (
    select jobname, split_part(schedule, ' ', 1) as f, split_part(schedule, ' ', 2) as h
      from cron.job where command like '%run_cron_job%'
  ), parts as (
    select jobname, h, unnest(string_to_array(f, ',')) as p from jobs
  ), minutes as (
    select jobname, h, m
      from parts, lateral (
        select generate_series(
          case when split_part(p, '/', 1) = '*' then 0 else split_part(split_part(p, '/', 1), '-', 1)::int end,
          case when p like '%/%' then 59 else split_part(p, '-', 1)::int end,
          case when p like '%/%' then split_part(p, '/', 2)::int else 1 end) as m) g
  )
  -- Two jobs clash when they share a minute and their hour fields can meet: either runs every hour (or every few
  -- hours), or both name the same hour.
  select string_agg(a.jobname || ' and ' || b.jobname || ' at :' || a.m, ', ') into v_clash
    from minutes a join minutes b on a.m = b.m and a.jobname < b.jobname
   where a.h = b.h or a.h like '*%' or b.h like '*%';
  if v_clash is not null then
    raise exception 'FAIL: pg_cron jobs start in the same minute: %', v_clash;
  end if;
end $$;

-- ---- 16. a stall is one report (migration 319) -------------------------------------------
do $$
declare
  v_out jsonb;
  v_job record;
  v_n   integer := 0;
begin
  delete from cron.job_run_details where status = 'failed';
  delete from public.admin_alerts where kind = 'job_failed';

  -- Two jobs that never started: left alone.
  for v_job in select jobid, command from cron.job where jobname in ('housekeeping', 'crm-rules') loop
    insert into cron.job_run_details (jobid, runid, database, username, command, status, return_message, start_time)
    values (v_job.jobid, 9000000 + v_job.jobid, current_database(), current_user, v_job.command, 'failed',
            'job startup timeout', now() - interval '1 minute');
  end loop;
  v_out := private.run_job_watchdog();
  if exists (select 1 from public.admin_alerts where kind = 'job_failed' and data ->> 'sqlstate' = 'CRON') then
    raise exception 'FAIL: one or two unstarted runs were reported: %', v_out;
  end if;

  -- A third: one report for the stall, none per job. A real failure is still reported for its own job.
  for v_job in select jobid, command from cron.job where jobname = 'overdue-tasks' loop
    insert into cron.job_run_details (jobid, runid, database, username, command, status, return_message, start_time)
    values (v_job.jobid, 9000000 + v_job.jobid, current_database(), current_user, v_job.command, 'failed',
            'job startup timeout', now() - interval '1 minute');
  end loop;
  for v_job in select jobid, command from cron.job where jobname = 'task-reminders' loop
    insert into cron.job_run_details (jobid, runid, database, username, command, status, return_message, start_time)
    values (v_job.jobid, 9000000 + v_job.jobid, current_database(), current_user, v_job.command, 'failed',
            'connection to server was lost', now() - interval '1 minute');
  end loop;
  v_out := private.run_job_watchdog();
  v_out := private.run_job_watchdog();
  select count(*) into v_n from public.admin_alerts where kind = 'job_failed' and data ->> 'sqlstate' = 'CRON';
  if v_n <> 2
     or not exists (select 1 from public.admin_alerts where kind = 'job_failed' and data ->> 'job' = 'pg-cron-startup'
                     and title = 'Timed jobs could not start')
     or not exists (select 1 from public.admin_alerts where kind = 'job_failed' and data ->> 'job' = 'task-reminders') then
    raise exception 'FAIL: a stall was not reported once beside the real failure (% reports): %', v_n, v_out;
  end if;
end $$;

-- ---- 17. the Inngest pace warning (migration 319) ----------------------------------------
do $$
begin
  delete from public.admin_alerts where kind = 'inngest_runs';
  delete from private.outbox where created_at > now() - interval '7 days';
  -- Timers alone: 234 a day (money-payouts adds 4, migration 341), well under 70% of 50,000.
  if private.inngest_month_estimate() <> 7020 then
    raise exception 'FAIL: the idle estimate is not 234 a day: %', private.inngest_month_estimate();
  end if;
  if private.warn_inngest_runs() then
    raise exception 'FAIL: an idle month raised the runs warning';
  end if;
  -- 7,000 pushes in a week add 30,000 a month.
  insert into private.outbox (kind, data) select 'notification.created', '{}'::jsonb from generate_series(1, 7000);
  insert into private.outbox (kind, data) select 'user.updated', '{}'::jsonb from generate_series(1, 700);
  if private.inngest_month_estimate() <> 37020 then
    raise exception 'FAIL: pushes were not counted once each: %', private.inngest_month_estimate();
  end if;
  if not private.warn_inngest_runs() or private.warn_inngest_runs() then
    raise exception 'FAIL: the runs warning was not raised exactly once';
  end if;
  if (select count(*) from public.admin_alerts where kind = 'inngest_runs') <> 1 then
    raise exception 'FAIL: the runs warning left no single team alert';
  end if;
  if has_function_privilege('service_role', 'private.warn_inngest_runs(integer)', 'execute')
     or has_function_privilege('authenticated', 'private.inngest_month_estimate()', 'execute') then
    raise exception 'FAIL: the pace functions are callable from outside';
  end if;
end $$;

rollback;
