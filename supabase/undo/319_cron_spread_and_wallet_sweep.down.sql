-- Undo 319: the earlier start minutes and gaps, the wallet sweep every 5 minutes again, and the watchdog and the
-- failure report as before.
update private.cron_jobs set max_gap = interval '15 minutes' where job in ('settle-cleared-often', 'job-watchdog');

do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('job-watchdog',          '*/5 * * * *'),
      ('auto-complete-due',     '*/15 * * * *'),
      ('settle-cleared-often',  '*/5 * * * *'),
      ('sms-pumping-watch',     '8-59/15 * * * *'),
      ('housekeeping',          '17 * * * *'),
      ('outbox-prune',          '45 22 * * *'),
      ('outbox-prune-catchup',  '45 23 * * *')
    ) as t(jobname, schedule)
  loop
    perform cron.alter_job(j.jobid, schedule => r.schedule) from cron.job j where j.jobname = r.jobname;
  end loop;
end $$;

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
       and d.start_time > now() - interval '15 minutes'
       and d.command like '%private.run_cron_job(%'
  loop
    if v_job is not null then
      perform private.report_job_failure(v_job, 'CRON', null);
      v_cron := v_cron || v_job;
    end if;
  end loop;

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
  end if;

  return jsonb_build_object('stale', to_jsonb(v_stale), 'cron_failed', to_jsonb(v_cron),
                            'reconcile_ran', v_reconcile,
                            'pruned_runs', v_pruned, 'pruned_cron_details', v_details);
end;
$fn$;
revoke all on function private.run_job_watchdog() from public, anon, authenticated, service_role;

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
    'Background job failed: ' || v_job,
    case v_state
      when 'STALE' then 'The database job "' || v_job || '" has not finished a run in time. It may have stopped.'
      when 'CRON'  then 'The database job "' || v_job || '" failed inside pg_cron itself (see cron.job_run_details).'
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

drop function if exists private.warn_inngest_runs(integer);
drop function if exists private.inngest_month_estimate();
