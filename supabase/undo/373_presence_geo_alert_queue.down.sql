-- Undo for 20261211100030_373_presence_geo_alert_queue.sql. Run by hand only (see README.md here).
-- Puts back the index on profiles.last_seen_at and the earlier function bodies, sends any queued
-- alerts, then removes the presence copy, the alert queue and its job.

create index if not exists profiles_last_seen_at_live_idx
  on public.profiles (last_seen_at) where deleted_at is null;
alter table public.profiles reset (fillfactor);

-- The earlier function bodies (as they were live before 373).
create or replace function private.platform_highlights_live()
returns jsonb language sql stable security definer set search_path to 'public', 'pg_temp'
as $$
  select jsonb_build_object(
    'activeNow',      (select count(*) from public.profiles where last_seen_at > now() - interval '15 minutes'),
    'activeToday',    (select count(*) from public.profiles where last_seen_at > now() - interval '24 hours'),
    'openTasks',      (select count(*) from public.tasks t
                        where t.status = 'OPEN'
                          and t.kind = 'request'
                          and not exists (select 1 from public.content_hidden m where m.task_id = t.id)
                          and not exists (select 1 from public.profiles p
                                           where p.id = t.poster_id and p.deleted_at is not null)),
    'completedToday', (select count(*) from public.tasks
                        where status in ('COMPLETED', 'AUTO_COMPLETED')
                          and coalesce(completed_at, updated_at) > now() - interval '24 hours'),
    'liveWorkers',    (select count(*) from public.profiles where live_until > now())
  )
$$;

create or replace function public.live_counts(p_lat double precision default null, p_lng double precision default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_today  timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_area   text;
  v_lat    double precision;
  v_lng    double precision;
  v_radius double precision;
  v_cos    double precision;
  v_dlat   double precision;
  v_open   bigint;
  v_active bigint;
  v_posted bigint;
  v_top    bigint;
begin
  if (p_lat is null) <> (p_lng is null)
     or (p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180)) then
    raise exception 'Pick your area first';
  end if;

  if p_lat is not null then
    -- The launch area the point is in (the nearest centre when areas overlap).
    select a.name, a.lat, a.lng, a.radius_km::double precision
      into v_area, v_lat, v_lng, v_radius
      from public.launch_areas a
     where a.active
       and 111.32 * sqrt(power(a.lat - p_lat, 2) + power((a.lng - p_lng) * greatest(cos(radians(p_lat)), 0.01), 2)) <= a.radius_km
     order by 111.32 * sqrt(power(a.lat - p_lat, 2) + power((a.lng - p_lng) * greatest(cos(radians(p_lat)), 0.01), 2))
     limit 1;
    if v_area is null then
      -- Outside every area: 25 km around the point, rounded to about 10 km like the app sends it.
      v_lat := round(p_lat::numeric, 1)::double precision;
      v_lng := round(p_lng::numeric, 1)::double precision;
      v_radius := 25;
    end if;
    v_cos  := greatest(cos(radians(v_lat)), 0.01);
    v_dlat := v_radius / 111.32;
  end if;

  select count(*) into v_open
    from public.tasks t
   where t.status = 'OPEN'
     and t.kind = 'request'
     and (t.due_at is null or t.due_at > now())
     and (v_lat is null
          or t.loc_lat is null
          or (t.loc_lat between v_lat - v_dlat and v_lat + v_dlat
              and 111.32 * sqrt(power(t.loc_lat - v_lat, 2) + power((t.loc_lng - v_lng) * v_cos, 2)) <= v_radius))
     and not private.task_is_hidden(t.id);

  select count(*) into v_active
    from public.profiles p
   where p.last_seen_at > now() - interval '3 minutes'
     and p.deleted_at is null
     and p.onboarded_at is not null
     and p.skills <> '{}'
     and (v_lat is null
          or (p.loc_lat between v_lat - v_dlat and v_lat + v_dlat
              and 111.32 * sqrt(power(p.loc_lat - v_lat, 2) + power((p.loc_lng - v_lng) * v_cos, 2)) <= v_radius));

  select count(*), max(t.benchmark_minor) into v_posted, v_top
    from public.tasks t
   where t.created_at >= v_today
     and t.kind = 'request'
     and t.status <> 'CANCELLED'
     and t.benchmark_minor > 0
     and (v_lat is null
          or t.loc_lat is null
          or (t.loc_lat between v_lat - v_dlat and v_lat + v_dlat
              and 111.32 * sqrt(power(t.loc_lat - v_lat, 2) + power((t.loc_lng - v_lng) * v_cos, 2)) <= v_radius))
     and not private.task_is_hidden(t.id);

  return jsonb_build_object(
    'area', v_area,
    'openTasks', case when v_open >= 3 then v_open end,
    'activeNow', case when v_active >= 3 then v_active end,
    'topPayTodayMinor', case when v_posted >= 3 then v_top end,
    'at', now()
  );
end;
$fn$;

create or replace function public.nearby_pulse(p_lat double precision, p_lng double precision, p_radius_km double precision default 5)
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_me     uuid := private.assert_question_member();
  v_radius double precision := least(greatest(coalesce(p_radius_km, 5), 2), 25);
  v_cos    double precision;
  v_dlat   double precision;
  v_today  timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
begin
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Pick your area first';
  end if;
  v_cos  := greatest(cos(radians(p_lat)), 0.01);
  v_dlat := v_radius / 111.32;

  return jsonb_build_object(
    'doneToday', (
      select count(*) from public.tasks t
       where t.status in ('COMPLETED', 'AUTO_COMPLETED')
         and t.completed_at >= v_today
         and t.loc_lat between p_lat - v_dlat and p_lat + v_dlat
         and 111.32 * sqrt(power(t.loc_lat - p_lat, 2) + power((t.loc_lng - p_lng) * v_cos, 2)) <= v_radius
    ),
    'activeNow', (
      select count(*) from public.profiles p
       where p.last_seen_at > now() - interval '3 minutes'
         and p.id <> v_me
         and p.deleted_at is null
         and p.onboarded_at is not null
         and p.skills <> '{}'
         and p.loc_lat between p_lat - v_dlat and p_lat + v_dlat
         and 111.32 * sqrt(power(p.loc_lat - p_lat, 2) + power((p.loc_lng - p_lng) * v_cos, 2)) <= v_radius
    )
  );
end;
$fn$;

create or replace function public.guest_nearby_pulse(p_lat double precision, p_lng double precision, p_radius_km double precision default 5)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_radius double precision := least(greatest(coalesce(p_radius_km, 5), 2), 25);
  v_cos    double precision;
  v_dlat   double precision;
  v_today  timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
begin
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Pick your area first';
  end if;
  v_cos  := greatest(cos(radians(p_lat)), 0.01);
  v_dlat := v_radius / 111.32;

  return jsonb_build_object(
    'doneToday', (
      select count(*) from public.tasks t
       where t.status in ('COMPLETED', 'AUTO_COMPLETED')
         and t.completed_at >= v_today
         and t.loc_lat between p_lat - v_dlat and p_lat + v_dlat
         and 111.32 * sqrt(power(t.loc_lat - p_lat, 2) + power((t.loc_lng - p_lng) * v_cos, 2)) <= v_radius
    ),
    'activeNow', (
      select count(*) from public.profiles p
       where p.last_seen_at > now() - interval '3 minutes'
         and p.deleted_at is null
         and p.onboarded_at is not null
         and p.skills <> '{}'
         and p.loc_lat between p_lat - v_dlat and p_lat + v_dlat
         and 111.32 * sqrt(power(p.loc_lat - p_lat, 2) + power((p.loc_lng - p_lng) * v_cos, 2)) <= v_radius
    )
  );
end;
$fn$;

create or replace function public.admin_live_counters()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $function$
declare
  v_today timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_out   jsonb;
begin
  if not private.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'at', now(),
    'online_now', (select count(*) from public.profiles p
                    where p.last_seen_at > now() - interval '3 minutes' and p.deleted_at is null),
    'online_workers', (select count(*) from public.profiles p
                        where p.last_seen_at > now() - interval '3 minutes' and p.deleted_at is null
                          and p.worker_onboarded_at is not null),
    'open_tasks', (select count(*) from public.tasks t where t.status = 'OPEN'),
    'in_progress', (select count(*) from public.tasks t
                     where t.status in ('LOCKED', 'TASK_STARTED', 'OVERDUE', 'REVISION_REQUESTED')),
    'waiting_approval', (select count(*) from public.tasks t where t.status = 'WORK_DONE'),
    'overdue', (select count(*) from public.tasks t
                 where t.status = 'OVERDUE'
                    or (t.status in ('LOCKED', 'TASK_STARTED', 'REVISION_REQUESTED') and t.due_at < now())),
    'disputes_open', (select count(*) from public.tasks t where t.status = 'DISPUTED'),
    'quotes_last_hour', (select count(*) from public.bids b where b.created_at > now() - interval '1 hour'),
    'tasks_today', (select count(*) from public.tasks t where t.created_at >= v_today),
    'signups_today', (select count(*) from public.profiles p where p.created_at >= v_today),
    'help_waiting', (select count(*) from public.support_tickets s where s.status = 'waiting')
  ) into v_out;

  return v_out;
end;
$function$;

create or replace function private.task_alerts_pick(p_task uuid)
returns table (user_id uuid, km numeric)
language sql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
  with t as (
    select * from public.tasks where id = p_task
  ), cfg as (
    select greatest(private.setting_num('task_alerts_radius_km', 10), 1)::numeric as radius,
           greatest(private.setting_num('task_alerts_active_days', 7), 1)::integer as days,
           least(greatest(private.setting_num('task_alerts_per_task', 10), 0), 50)::integer as per_task,
           least(greatest(private.setting_num('task_alerts_day_ceiling', 5), 0), 5)::integer as ceiling,
           private.ist_day_start() as day0,
           -- 333: at night only an emergency is sent, and only to people who are awake.
           (t.flag::text = 'emergency' and private.task_alerts_quiet_now()) as awake_only
      from t
  ), c as (
    select pr.id,
           pr.last_seen_at,
           case when t.loc_lat is null or t.loc_lng is null then null
                else private.hunt_km(t.loc_lat, t.loc_lng, pr.loc_lat, pr.loc_lng)::numeric end as km,
           (t.category is not null and exists (
              select 1 from public.assignments a join public.tasks t2 on t2.id = a.task_id
               where a.worker_id = pr.id and t2.category = t.category
                 and (a.status::text = 'released' or t2.status::text in ('COMPLETED', 'AUTO_COMPLETED')))) as did,
           (t.category is not null and exists (
              select 1 from public.bids b join public.tasks t2 on t2.id = b.task_id
               where b.worker_id = pr.id and t2.category = t.category and t2.id <> t.id)) as offered,
           ((t.category is not null and t.category = any (pr.skills))
             or (coalesce(t.skills, '{}') <> '{}' and pr.skills && t.skills)) as skill
      from t
     cross join cfg
      join public.profiles pr on pr.id <> t.poster_id
      left join public.notification_settings s on s.user_id = pr.id
     where pr.id is distinct from t.preferred_worker_id
       and pr.deleted_at is null
       and pr.last_seen_at > now() - make_interval(days => cfg.days)
       and (not cfg.awake_only or pr.last_seen_at > now() - interval '30 minutes')
       and (t.loc_lat is null or t.loc_lng is null
            or (pr.loc_lat is not null and pr.loc_lng is not null
                and abs(pr.loc_lat - t.loc_lat) < cfg.radius / 90.0
                and abs(pr.loc_lng - t.loc_lng) < cfg.radius / 80.0
                and private.hunt_km(t.loc_lat, t.loc_lng, pr.loc_lat, pr.loc_lng) <= cfg.radius))
       and coalesce(s.alerts_on, private.has_finished_task(pr.id))
       and (s.alerts_paused_until is null or s.alerts_paused_until <= now())
       and not exists (select 1 from auth.users u where u.id = pr.id and u.banned_until > now())
       and not private.blocked_between(pr.id, t.poster_id)
       and not exists (select 1 from public.bids b where b.task_id = t.id and b.worker_id = pr.id)
       and not exists (select 1 from private.task_alert_log l where l.task_id = t.id and l.user_id = pr.id)
       and (select count(*) from private.task_alert_log l where l.user_id = pr.id and l.sent_at >= cfg.day0)
           < least(coalesce(s.alerts_per_day, 3), cfg.ceiling)
  )
  select c.id, round(c.km, 1)
    from c cross join cfg
   where c.did or c.offered or c.skill
   order by (c.did::int * 3 + c.offered::int + c.skill::int
             + case when c.km is null then 0 else greatest(0, 1 - c.km / cfg.radius) end
             + case when c.last_seen_at > now() - interval '5 minutes' then 1 else 0 end) desc,
            c.last_seen_at desc
   limit (select per_task from cfg);
$fn$;

create or replace function private.task_alerts_on_post()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
begin
  if new.kind = 'request' and new.status::text = 'OPEN' then
    begin
      perform private.task_alerts_emit(private.task_alerts_run(new.id));
    exception when others then
      null;
    end;
  end if;
  return new;
end;
$fn$;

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
    when 'selftest-ok' then
      return jsonb_build_object('ok', true);
    when 'selftest-fail' then
      raise exception 'self-test failure on purpose: %', repeat('x', 400) using errcode = 'P0001';
    else
      raise exception 'cron job % has no case in private.cron_dispatch', p_job using errcode = '22023';
  end case;
end;
$fn$;

-- Send what is still queued with the restored functions, then stop the job.
select private.task_alerts_emit(private.task_alerts_run(q.task_id)) from private.task_alert_queue q;
do $$
begin
  if exists (select 1 from cron.job where jobname = 'task-alerts-queue') then
    perform cron.unschedule('task-alerts-queue');
  end if;
end $$;
delete from private.cron_jobs where job = 'task-alerts-queue';
drop function if exists private.run_task_alert_queue();
drop table if exists private.task_alert_queue;

drop trigger if exists profiles_presence_ins on public.profiles;
drop trigger if exists profiles_presence_upd on public.profiles;
drop function if exists private.presence_sync();
drop table if exists private.user_presence;

drop index if exists public.profiles_geo_idx;
drop index if exists public.tasks_open_geo_idx;
