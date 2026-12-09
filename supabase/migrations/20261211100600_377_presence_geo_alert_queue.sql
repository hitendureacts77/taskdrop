-- 377: database speed pass, part 2 (docs/DB_OPTIMISE_PLAN.md section 5, items 1 to 3, done early).
--
-- Measured on staging before writing this (9 Dec 2026):
--   * The once-a-minute "last seen" write touched all 8 indexes of public.profiles, because
--     last_seen_at was itself indexed (4,247 profile updates, only 224 stayed in-page).
--   * Picking who gets a task alert read every profile and ran inside the request that posts a task:
--     about 18 ms on 910 profiles, growing with every new user.
--
-- What this does:
--   1. private.user_presence: a two-column copy of "last seen", kept in step by a trigger. The
--      "who is online" counts read it. The index on profiles.last_seen_at goes, so the heartbeat
--      update on profiles stays in-page and writes no profile index at all.
--      profiles.last_seen_at stays and stays correct: every screen and function that shows it is unchanged.
--   2. A map index on profiles and on open tasks; the alert pick uses it for a task with a place.
--   3. Task alerts leave the posting request: the post only queues the task, and a job that runs every
--      minute sends the alerts. An emergency task still alerts in the same moment.
--
-- No screen, API answer or permission changes. Alerts for a normal task arrive up to a minute later.
-- Undo: supabase/undo/377_presence_geo_alert_queue.down.sql

-- ---------------------------------------------------------------- 1: "last seen" in its own table

create table if not exists private.user_presence (
  user_id      uuid primary key references public.profiles (id) on delete cascade,
  last_seen_at timestamptz not null
) with (fillfactor = 80, autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.05);
create index if not exists user_presence_last_seen_idx on private.user_presence (last_seen_at);
alter table private.user_presence enable row level security;
revoke all on table private.user_presence from public, anon, authenticated;

comment on table private.user_presence is
  'Copy of profiles.last_seen_at for "who is online" counts (377). Written only by the profiles triggers.';

-- Keeps the copy in step with profiles.last_seen_at, whoever writes it (the api heartbeat,
-- record_device, account deletion, the old app).
create or replace function private.presence_sync()
returns trigger
language plpgsql
security definer
set search_path to ''
as $fn$
begin
  if new.last_seen_at is null then
    delete from private.user_presence where user_id = new.id;
  else
    insert into private.user_presence (user_id, last_seen_at)
    values (new.id, new.last_seen_at)
    on conflict (user_id) do update set last_seen_at = excluded.last_seen_at;
  end if;
  return null;
end;
$fn$;
revoke all on function private.presence_sync() from public, anon, authenticated;

create or replace trigger profiles_presence_ins
  after insert on public.profiles
  for each row when (new.last_seen_at is not null)
  execute function private.presence_sync();

create or replace trigger profiles_presence_upd
  after update of last_seen_at on public.profiles
  for each row when (new.last_seen_at is distinct from old.last_seen_at)
  execute function private.presence_sync();

-- Fill it from what is there now (the triggers above already catch anything written meanwhile).
insert into private.user_presence (user_id, last_seen_at)
select p.id, p.last_seen_at from public.profiles p where p.last_seen_at is not null
on conflict (user_id) do update
  set last_seen_at = greatest(private.user_presence.last_seen_at, excluded.last_seen_at);

-- ---------------------------------------------------------------- 2: map indexes

-- People by place: the alert pick below, and any later "people near this point" read.
create index if not exists profiles_geo_idx on public.profiles (loc_lat, loc_lng) where loc_lat is not null;
-- Open tasks by place: the area counts (live_counts) can use it once open tasks spread over several cities.
create index if not exists tasks_open_geo_idx on public.tasks (loc_lat, loc_lng) where status = 'OPEN';

-- ---------------------------------------------------------------- functions that read the new table and index
-- Each is the live definition with only the marked lines changed.

-- "Active now" and "active today" on the public numbers: read the small presence table.
create or replace function private.platform_highlights_live()
returns jsonb language sql stable security definer set search_path to 'public', 'pg_temp'
as $$
  select jsonb_build_object(
    'activeNow',      (select count(*) from private.user_presence where last_seen_at > now() - interval '15 minutes'),
    'activeToday',    (select count(*) from private.user_presence where last_seen_at > now() - interval '24 hours'),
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

-- Live counts for an area: people online in the last 3 minutes come from the presence table.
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
    from private.user_presence up
    join public.profiles p on p.id = up.user_id
   where up.last_seen_at > now() - interval '3 minutes'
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

-- Nearby pulse (signed-in): same change.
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
      select count(*) from private.user_presence up
        join public.profiles p on p.id = up.user_id
       where up.last_seen_at > now() - interval '3 minutes'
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

-- Nearby pulse (guests): same change.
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
      select count(*) from private.user_presence up
        join public.profiles p on p.id = up.user_id
       where up.last_seen_at > now() - interval '3 minutes'
         and p.deleted_at is null
         and p.onboarded_at is not null
         and p.skills <> '{}'
         and p.loc_lat between p_lat - v_dlat and p_lat + v_dlat
         and 111.32 * sqrt(power(p.loc_lat - p_lat, 2) + power((p.loc_lng - p_lng) * v_cos, 2)) <= v_radius
    )
  );
end;
$fn$;

-- Admin live counters: same change (both online counts).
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
    'online_now', (select count(*) from private.user_presence up
                     join public.profiles p on p.id = up.user_id
                    where up.last_seen_at > now() - interval '3 minutes' and p.deleted_at is null),
    'online_workers', (select count(*) from private.user_presence up
                         join public.profiles p on p.id = up.user_id
                        where up.last_seen_at > now() - interval '3 minutes' and p.deleted_at is null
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

-- Who gets a task alert: find nearby people by the new map index, not by reading every profile.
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
      join lateral (
        -- 377: a task with a place reads only the people inside the box round it (profiles_geo_idx).
        -- The exact checks below are unchanged, so the same people are picked as before.
        select p1.* from public.profiles p1
         where t.loc_lat is not null and t.loc_lng is not null
           and p1.loc_lat > t.loc_lat - cfg.radius / 90.0 and p1.loc_lat < t.loc_lat + cfg.radius / 90.0
           and p1.loc_lng > t.loc_lng - cfg.radius / 80.0 and p1.loc_lng < t.loc_lng + cfg.radius / 80.0
        union all
        -- An online task (no place) still looks at everyone.
        select p2.* from public.profiles p2
         where t.loc_lat is null or t.loc_lng is null
      ) pr on pr.id <> t.poster_id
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

-- ---------------------------------------------------------------- 1 (end): the heartbeat write becomes cheap

-- Nothing reads this index any more (the counts above use private.user_presence). With it gone,
-- changing last_seen_at no longer forces a write to every index of profiles.
drop index if exists public.profiles_last_seen_at_live_idx;
-- Room in each page for the new row version, so the update stays in the same page.
alter table public.profiles set (fillfactor = 90);

-- ---------------------------------------------------------------- 3: task alerts leave the posting request

create table if not exists private.task_alert_queue (
  task_id   uuid primary key references public.tasks (id) on delete cascade,
  queued_at timestamptz not null default now()
);
create index if not exists task_alert_queue_queued_idx on private.task_alert_queue (queued_at);
alter table private.task_alert_queue enable row level security;
revoke all on table private.task_alert_queue from public, anon, authenticated;

comment on table private.task_alert_queue is
  'Tasks posted in the last minute whose alerts are not sent yet (377). Emptied by the task-alerts-queue job.';

-- Sends the alerts for the queued tasks. All the rules (switch, quiet hours, hold-back, caps) are
-- still in private.task_alerts_run, unchanged.
create or replace function private.run_task_alert_queue()
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  v_all   uuid[] := '{}';
  v_tasks integer := 0;
  r       record;
begin
  for r in
    delete from private.task_alert_queue q
     where q.task_id in (select w.task_id from private.task_alert_queue w
                          order by w.queued_at limit 200 for update skip locked)
    returning q.task_id
  loop
    begin
      v_all := v_all || private.task_alerts_run(r.task_id);
    exception when others then
      null;  -- one bad task must not hold up the rest (same as the morning job)
    end;
    v_tasks := v_tasks + 1;
  end loop;
  perform private.task_alerts_emit(v_all);
  return jsonb_build_object('tasks', v_tasks, 'alerts', cardinality(v_all));
end;
$fn$;
revoke all on function private.run_task_alert_queue() from public, anon, authenticated;

-- The post trigger now only queues the task. An emergency still alerts in the same moment.
create or replace function private.task_alerts_on_post()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
begin
  if new.kind = 'request' and new.status::text = 'OPEN' then
    begin
      if new.flag::text = 'emergency' then
        perform private.task_alerts_emit(private.task_alerts_run(new.id));
      else
        insert into private.task_alert_queue (task_id) values (new.id)
        on conflict (task_id) do nothing;
      end if;
    exception when others then
      null;
    end;
  end if;
  return new;
end;
$fn$;

insert into private.cron_jobs (job, max_gap, money, timeout, once_per_ist_day) values
  ('task-alerts-queue', interval '10 minutes', false, interval '50 seconds', false)
on conflict (job) do update
  set max_gap = excluded.max_gap, money = excluded.money, timeout = excluded.timeout,
      once_per_ist_day = excluded.once_per_ist_day;

-- private.cron_dispatch is replaced whole by every migration that adds a job. Refuse to run if the live copy
-- has a case this one does not: copy the live function into this migration first, then add the new job.
do $$
declare
  v_known   text[] := array['job-watchdog', 'housekeeping', 'outbox-prune', 'user-sync-repair', 'crm-rules', 'overdue-tasks', 'task-reminders', 'sms-pumping-watch', 'daily-digest', 'public-snapshots', 'outbox-watchdog', 'auto-complete-due', 'settle-finished-campaigns', 'chat-purge', 'task-alerts-morning', 'task-alerts-queue', 'selftest-ok', 'selftest-fail'];
  v_missing text[];
begin
  select coalesce(array_agg(x.m[1]), '{}') into v_missing
    from regexp_matches(pg_get_functiondef('private.cron_dispatch(text)'::regprocedure),
                        $re$when '([a-z0-9-]+)' then$re$, 'g') as x(m)
   where not (x.m[1] = any (v_known));
  if cardinality(v_missing) > 0 then
    raise exception 'migration 377 would drop cron_dispatch cases %: copy the live private.cron_dispatch into it first', v_missing;
  end if;
end $$;

-- From 339, plus task-alerts-queue.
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
    -- task alerts for tasks posted in the last minute (migration 377)
    when 'task-alerts-queue' then
      return private.run_task_alert_queue();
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

-- Every minute.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'task-alerts-queue') then
    perform cron.unschedule('task-alerts-queue');
  end if;
  perform cron.schedule('task-alerts-queue', '* * * * *',
    $c$set statement_timeout = '1min'; select private.run_cron_job('task-alerts-queue')$c$);
end $$;

analyze private.user_presence, public.profiles, public.tasks;
