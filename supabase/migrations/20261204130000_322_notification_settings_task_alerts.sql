-- 322 -- Notification settings (review fix B12) and task alerts for workers (review fix I13, design
-- docs/design/smart-alerts/DESIGN.md, plan task 4.5).
--
-- B12. One table, public.notification_settings, holds what a person lets reach their phone: offers on their
--      tasks, messages, task updates, tips and ideas (off unless switched on, as drawn). Money and safety
--      (payments, refunds, reports, support, warnings) and every kind not listed below are always pushed.
--      The bell list is not touched: every alert still lands there. The setting is checked before every
--      push: by the notifications trigger (no event, no direct send) and again by push_job_load, which both
--      push jobs read, so a switch turned off after the alert was written still stops it. The limit of one
--      message alert per task per 10 minutes (migrations 048 / 128) is not touched.
--
-- I13. When a task is posted, up to 10 workers who did that kind of task (finished it or sent an offer on it,
--      or list it in their skills), are within 10 km (online tasks: by kind only) and were active in the
--      last 7 days get one bell row and one push: "New task near you" / "New online task for you", the task
--      title, its area and the distance only (no price, no customer name, never the address). At most 3 a
--      day per worker (they can pick 1, 3 or 5), one per task, none from 10 pm to 8 am India time: a task
--      posted then is alerted at 8 am if it is still open. Defaults the owner has not decided yet: on for
--      workers who finished at least one task, off for others until they switch it on; a random 10% of new
--      tasks are held back as a fair test, measured by time to first offer.
--
--      Cost: the picking and the bell rows happen in the database while the task is saved. Pushes for one
--      task go out in ONE Inngest run (event task_alerts.ready, all notification ids), not one per worker;
--      the 8 am batch is one run for every waiting task together. Staging Inngest is on the Hobby plan.
--
-- Add-only and safe to run twice. Replaces private.push_notification (155), public.push_job_load (275) and
-- private.cron_dispatch (215) with the same bodies plus the new lines.

-- ------------------------------------------------------------ settings table --

create table if not exists public.notification_settings (
  user_id             uuid primary key references auth.users (id) on delete cascade,
  push_offers         boolean not null default true,
  push_messages       boolean not null default true,
  push_updates        boolean not null default true,
  push_tips           boolean not null default false,
  -- Task alerts (Earn). Null: the default, on once the person has finished a task.
  alerts_on           boolean,
  alerts_per_day      smallint not null default 3 check (alerts_per_day in (1, 3, 5)),
  alerts_paused_until timestamptz,
  updated_at          timestamptz not null default now()
);
alter table public.notification_settings enable row level security;
drop policy if exists "notification_settings: own reads" on public.notification_settings;
create policy "notification_settings: own reads" on public.notification_settings
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.notification_settings from anon, authenticated;
grant select on public.notification_settings to authenticated;
comment on table public.notification_settings is
  'What a person lets reach their phone, and their task alert choices (migration 322). Written only through notification_settings_set().';

-- Switches and numbers the admin can change (the kill switch has its own admin function below).
insert into public.settings (key, value) values
  ('task_alerts_on', 'true'::jsonb),
  ('task_alerts_holdback_pct', '10'::jsonb),
  ('task_alerts_per_task', '10'::jsonb),
  ('task_alerts_radius_km', '10'::jsonb),
  ('task_alerts_active_days', '7'::jsonb),
  ('task_alerts_day_ceiling', '5'::jsonb),
  -- Quiet hours, India time: from 22:00 to 08:00. Equal numbers mean no quiet hours.
  ('task_alerts_quiet_from', '22'::jsonb),
  ('task_alerts_quiet_to', '8'::jsonb)
on conflict (key) do nothing;

-- ------------------------------------------------------------- kinds to groups --

/**
 * Which phone switch a notification kind follows: offers, messages, updates, tips or task_alerts. Null for
 * every other kind, which is always pushed (money, safety, support, warnings, and any kind added later until
 * it is listed here on purpose). The app's chip groups are in apps/mobile/src/lib/notificationKinds.ts.
 */
create or replace function private.notification_push_group(p_kind text)
returns text
language sql
immutable
set search_path to 'pg_temp'
as $fn$
  select case
    when p_kind in ('quote', 'invite_accepted', 'invite_declined', 'invite_ended', 'invites_ended', 'invites_expired',
                    'invite_lost', 'hunt_find', 'hunt_ask', 'hunt_accepted', 'hunt_declined', 'hunt_closed') then 'offers'
    when p_kind in ('message', 'question') then 'messages'
    when p_kind in ('started', 'submitted', 'revision', 'cancelled', 'reopened', 'auto_completed', 'hire_dropped',
                    'repeat_posted', 'task_shared', 'promotion_started', 'promotion_live', 'promotion_paused',
                    'promotion_ended', 'admin_promo_stopped', 'due_reminder', 'review_reminder') then 'updates'
    when p_kind in ('feedback', 'referral') then 'tips'
    when p_kind = 'task_alert' then 'task_alerts'
    else null
  end;
$fn$;
revoke all on function private.notification_push_group(text) from public, anon, authenticated;

-- ------------------------------------------------------------- task alert helpers --

/** The admin kill switch for task alerts. */
create or replace function private.task_alerts_switch_on()
returns boolean
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $fn$
  select coalesce((select (value #>> '{}') = 'true' from public.settings where key = 'task_alerts_on'), true);
$fn$;
revoke all on function private.task_alerts_switch_on() from public, anon, authenticated;

/** Has this person finished at least one task as the worker? (The default for their task alerts.) */
create or replace function private.has_finished_task(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $fn$
  select exists (
    select 1 from public.assignments a
      join public.tasks t on t.id = a.task_id
     where a.worker_id = p_user
       and (a.status::text = 'released' or t.status::text in ('COMPLETED', 'AUTO_COMPLETED')));
$fn$;
revoke all on function private.has_finished_task(uuid) from public, anon, authenticated;

/** Are task alerts on for this person right now: kill switch, their switch (or the default) and no pause. */
create or replace function private.task_alerts_on_for(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
  select private.task_alerts_switch_on()
     and coalesce((select s.alerts_on from public.notification_settings s where s.user_id = p_user),
                  private.has_finished_task(p_user))
     and coalesce((select s.alerts_paused_until <= now() or s.alerts_paused_until is null
                      from public.notification_settings s where s.user_id = p_user), true);
$fn$;
revoke all on function private.task_alerts_on_for(uuid) from public, anon, authenticated;

/** May a notification of this kind be pushed to this person's phone? The bell row is never affected. */
create or replace function private.push_allowed(p_user uuid, p_kind text)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  v_group text := private.notification_push_group(p_kind);
  s public.notification_settings;
begin
  if v_group is null then return true; end if;
  if v_group = 'task_alerts' then return private.task_alerts_on_for(p_user); end if;
  select * into s from public.notification_settings where user_id = p_user;
  if not found then return v_group <> 'tips'; end if;
  return case v_group
    when 'offers'   then s.push_offers
    when 'messages' then s.push_messages
    when 'updates'  then s.push_updates
    when 'tips'     then s.push_tips
    else true
  end;
end;
$fn$;
revoke all on function private.push_allowed(uuid, text) from public, anon, authenticated;

-- ------------------------------------------------------------- the push road --

-- Migration 155's trigger, with two new lines at the top: a switched-off kind is not pushed, and a task alert
-- is pushed by the task alert batch (one Inngest run per task), not one run per worker.
create or replace function private.push_notification()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'extensions', 'private', 'pg_temp'
as $$
declare
  v_messages jsonb;
  v_plain text[];
begin
  if not private.push_allowed(new.user_id, new.kind) then
    return new;
  end if;

  if private.push_via_inngest() then
    if new.kind = 'task_alert' then
      return new;
    end if;
    if exists (select 1 from public.push_tokens pt where pt.user_id = new.user_id) then
      perform private.emit_event('notification.created', jsonb_build_object(
        'notification_id', new.id,
        'user_id', new.user_id,
        'kind', new.kind));
    end if;
    return new;
  end if;

  v_plain := private.push_plain_line(new.kind);

  select jsonb_agg(jsonb_build_object(
           'to', pt.token,
           'title', coalesce(v_plain[1], new.title),
           'body', coalesce(v_plain[2], coalesce(new.body, '')),
           'sound', 'default',
           'priority', 'high',
           'channelId', 'default',
           'data', jsonb_build_object('notificationId', new.id, 'kind', new.kind, 'taskId', new.task_id)
         ))
    into v_messages
    from public.push_tokens pt
   where pt.user_id = new.user_id;

  if v_messages is null then
    return new;
  end if;

  perform net.http_post(
    url := 'https://exp.host/--/api/v2/push/send',
    body := v_messages,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Accept', 'application/json')
  );
  return new;
exception when others then
  return new;
end;
$$;
revoke all on function private.push_notification() from public;

-- Migration 275's loader, plus the setting: checked again right before every push.
create or replace function public.push_job_load(p_notification uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
begin
  perform private.assert_service_caller();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'to', pt.token,
             'title', n.title,
             'body', coalesce(n.body, ''),
             'sound', 'default',
             'priority', 'high',
             'channelId', 'default',
             'data', jsonb_build_object('notificationId', n.id, 'kind', n.kind, 'taskId', n.task_id)
           ) order by pt.token)
      from public.notifications n
      join public.push_tokens pt on pt.user_id = n.user_id
     where n.id = p_notification
       and private.push_allowed(n.user_id, n.kind)
       and not exists (select 1 from private.push_tickets k
                        where k.notification_id = n.id and k.token = pt.token)
  ), '[]'::jsonb);
end;
$fn$;

-- ------------------------------------------------------------- task alert tables --

-- One row per posted task: what was decided, for the fair test.
create table if not exists private.task_alert_tasks (
  task_id    uuid primary key references public.tasks (id) on delete cascade,
  posted_at  timestamptz not null,
  -- sent: alerts went out; none: nobody fitted; held_back: the fair test group; waiting: posted in quiet
  -- hours; skipped: a Flash Drop or a later crew seat (they have their own alerts); off: the kill switch;
  -- closed: no longer open by 8 am.
  state      text not null check (state in ('sent', 'none', 'held_back', 'waiting', 'skipped', 'off', 'closed')),
  alerted    integer not null default 0,
  decided_at timestamptz not null default now()
);
create index if not exists task_alert_tasks_posted_idx on private.task_alert_tasks (posted_at);
create index if not exists task_alert_tasks_waiting_idx on private.task_alert_tasks (posted_at) where state = 'waiting';
alter table private.task_alert_tasks enable row level security;
revoke all on private.task_alert_tasks from public, anon, authenticated;

-- Who was told about which task: one per worker per task, and the daily count.
create table if not exists private.task_alert_log (
  task_id         uuid not null references public.tasks (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  notification_id uuid,
  sent_at         timestamptz not null default now(),
  primary key (task_id, user_id)
);
create index if not exists task_alert_log_user_idx on private.task_alert_log (user_id, sent_at);
create index if not exists task_alert_log_sent_idx on private.task_alert_log (sent_at);
alter table private.task_alert_log enable row level security;
revoke all on private.task_alert_log from public, anon, authenticated;

/** Is it quiet hours now (India time)? From task_alerts_quiet_from to task_alerts_quiet_to, across midnight. */
create or replace function private.task_alerts_quiet_now()
returns boolean
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  v_hour integer := extract(hour from now() at time zone 'Asia/Kolkata')::integer;
  v_from integer := private.setting_num('task_alerts_quiet_from', 22)::integer;
  v_to   integer := private.setting_num('task_alerts_quiet_to', 8)::integer;
begin
  if v_from = v_to then return false; end if;
  if v_from > v_to then return v_hour >= v_from or v_hour < v_to; end if;
  return v_hour >= v_from and v_hour < v_to;
end;
$fn$;
revoke all on function private.task_alerts_quiet_now() from public, anon, authenticated;

/** The start of today in India time. */
create or replace function private.ist_day_start()
returns timestamptz
language sql
stable
set search_path to 'pg_temp'
as $fn$
  select (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata');
$fn$;
revoke all on function private.ist_day_start() from public, anon, authenticated;

-- ------------------------------------------------------------- who to tell --

/**
 * Up to task_alerts_per_task workers for one task, best fit first. Server-only; nothing from the app.
 * Score: finished that kind (3) + sent an offer on that kind (1) + skill (1) + nearer (up to 1) + active now (1).
 */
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
           private.ist_day_start() as day0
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
revoke all on function private.task_alerts_pick(uuid) from public, anon, authenticated;

/**
 * Decide and write the alerts for one task. Returns the new notification ids (empty when nothing was sent).
 * Called when the task is saved, and again at 8 am for a task posted in quiet hours.
 */
create or replace function private.task_alerts_run(p_task uuid)
returns uuid[]
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  v_task  public.tasks;
  v_state text;
  v_quiet boolean;
  v_ids   uuid[] := '{}';
  v_id    uuid;
  v_title text;
  v_area  text;
  v_where text;
  r       record;
begin
  v_quiet := private.task_alerts_quiet_now();
  select * into v_task from public.tasks where id = p_task;
  if not found or v_task.kind <> 'request' then
    return v_ids;
  end if;
  select state into v_state from private.task_alert_tasks where task_id = p_task for update;

  if v_task.status::text <> 'OPEN' then
    if v_state = 'waiting' then
      update private.task_alert_tasks set state = 'closed', decided_at = now() where task_id = p_task;
    end if;
    return v_ids;
  end if;

  if v_state is null then
    -- Decided once, when the task is first seen.
    if not private.task_alerts_switch_on() then
      insert into private.task_alert_tasks (task_id, posted_at, state) values (p_task, v_task.created_at, 'off');
      return v_ids;
    end if;
    if v_task.flash_until is not null or coalesce(v_task.crew_slot, 1) > 1 then
      insert into private.task_alert_tasks (task_id, posted_at, state) values (p_task, v_task.created_at, 'skipped');
      return v_ids;
    end if;
    if random() * 100 < least(greatest(private.setting_num('task_alerts_holdback_pct', 10), 0), 50) then
      insert into private.task_alert_tasks (task_id, posted_at, state) values (p_task, v_task.created_at, 'held_back');
      return v_ids;
    end if;
    insert into private.task_alert_tasks (task_id, posted_at, state)
    values (p_task, v_task.created_at, case when v_quiet then 'waiting' else 'none' end);
    if v_quiet then
      return v_ids;
    end if;
  elsif v_state = 'waiting' then
    if v_quiet then
      return v_ids;
    end if;
    if not private.task_alerts_switch_on() then
      update private.task_alert_tasks set state = 'off', decided_at = now() where task_id = p_task;
      return v_ids;
    end if;
  else
    return v_ids;  -- already decided
  end if;

  v_title := left(btrim(v_task.title), 60);
  v_area := private.guest_area_label(v_task.loc_label);
  for r in select * from private.task_alerts_pick(p_task) loop
    v_where := case
      when r.km is null then ''
      else coalesce(' in ' || nullif(v_area, 'Remote'), '') || ', '
           || case when r.km < 1 then 'less than 1 km away' else round(r.km)::integer || ' km away' end
    end;
    insert into public.notifications (user_id, kind, title, body, task_id)
    values (r.user_id, 'task_alert',
            case when r.km is null then 'New online task for you' else 'New task near you' end,
            '"' || v_title || '"' || v_where || '. Open it to send your offer.',
            p_task)
    returning id into v_id;
    insert into private.task_alert_log (task_id, user_id, notification_id)
    values (p_task, r.user_id, v_id)
    on conflict (task_id, user_id) do nothing;
    v_ids := v_ids || v_id;
  end loop;

  update private.task_alert_tasks
     set state = case when cardinality(v_ids) > 0 then 'sent' else 'none' end,
         alerted = cardinality(v_ids),
         decided_at = now()
   where task_id = p_task;
  return v_ids;
end;
$fn$;
revoke all on function private.task_alerts_run(uuid) from public, anon, authenticated;

-- The pushes for a batch: one Inngest run for all of them (task-alerts-push). On the direct road (Inngest
-- off) the notifications trigger has already sent them.
create or replace function private.task_alerts_emit(p_ids uuid[])
returns void
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
begin
  if cardinality(coalesce(p_ids, '{}')) > 0 and private.push_via_inngest() then
    perform private.emit_event('task_alerts.ready', jsonb_build_object('notification_ids', to_jsonb(p_ids)));
  end if;
end;
$fn$;
revoke all on function private.task_alerts_emit(uuid[]) from public, anon, authenticated;

-- A new task: alerts are decided at once. Never stops a task being saved.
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
revoke all on function private.task_alerts_on_post() from public, anon, authenticated;
drop trigger if exists tasks_task_alerts on public.tasks;
create trigger tasks_task_alerts after insert on public.tasks
  for each row execute function private.task_alerts_on_post();

-- 8 am India time: the tasks posted in quiet hours that are still open, in one batch (one Inngest run).
-- Also keeps the two tables small.
create or replace function private.run_task_alerts_morning()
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
  update private.task_alert_tasks set state = 'closed', decided_at = now()
   where state = 'waiting' and posted_at < now() - interval '1 day';
  for r in select task_id from private.task_alert_tasks where state = 'waiting' order by posted_at limit 300 loop
    begin
      v_all := v_all || private.task_alerts_run(r.task_id);
      v_tasks := v_tasks + 1;
    exception when others then
      null;
    end;
  end loop;
  perform private.task_alerts_emit(v_all);
  delete from private.task_alert_log where sent_at < now() - interval '30 days';
  delete from private.task_alert_tasks where posted_at < now() - interval '90 days';
  return jsonb_build_object('tasks', v_tasks, 'alerts', cardinality(v_all));
end;
$fn$;
revoke all on function private.run_task_alerts_morning() from public, anon, authenticated;

-- ------------------------------------------------------------- the app's two calls --

/** The caller's settings, with the task alert defaults filled in. */
create or replace function public.notification_settings_get()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  v_me uuid := auth.uid();
  s public.notification_settings;
  v_finished boolean;
begin
  if v_me is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  select * into s from public.notification_settings where user_id = v_me;
  v_finished := private.has_finished_task(v_me);
  return jsonb_build_object(
    'offers', coalesce(s.push_offers, true),
    'messages', coalesce(s.push_messages, true),
    'updates', coalesce(s.push_updates, true),
    'tips', coalesce(s.push_tips, false),
    'alerts', jsonb_build_object(
      'on', coalesce(s.alerts_on, v_finished),
      'per_day', coalesce(s.alerts_per_day, 3),
      'paused_until', case when s.alerts_paused_until > now() then s.alerts_paused_until end,
      'finished_task', v_finished,
      'available', private.task_alerts_switch_on()));
end;
$fn$;
revoke all on function public.notification_settings_get() from public, anon;
grant execute on function public.notification_settings_get() to authenticated;

/** Change any of the caller's settings; a null leaves that one as it is. Returns the settings after. */
create or replace function public.notification_settings_set(
  p_offers boolean default null,
  p_messages boolean default null,
  p_updates boolean default null,
  p_tips boolean default null,
  p_alerts_on boolean default null,
  p_alerts_per_day integer default null,
  p_pause_days integer default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_alerts_per_day is not null and p_alerts_per_day not in (1, 3, 5) then
    raise exception 'Pick 1, 3 or 5 alerts a day' using errcode = '22023';
  end if;
  if p_pause_days is not null and p_pause_days not in (0, 1, 7) then
    raise exception 'Pause for 1 day or 7 days' using errcode = '22023';
  end if;

  insert into public.notification_settings (user_id) values (v_me) on conflict (user_id) do nothing;
  update public.notification_settings
     set push_offers   = coalesce(p_offers, push_offers),
         push_messages = coalesce(p_messages, push_messages),
         push_updates  = coalesce(p_updates, push_updates),
         push_tips     = coalesce(p_tips, push_tips),
         alerts_on     = coalesce(p_alerts_on, alerts_on),
         alerts_per_day = coalesce(p_alerts_per_day::smallint, alerts_per_day),
         alerts_paused_until = case
           when p_pause_days is null then alerts_paused_until
           when p_pause_days = 0 then null
           else now() + make_interval(days => p_pause_days) end,
         updated_at = now()
   where user_id = v_me;
  return public.notification_settings_get();
end;
$fn$;
revoke all on function public.notification_settings_set(boolean, boolean, boolean, boolean, boolean, integer, integer) from public, anon;
grant execute on function public.notification_settings_set(boolean, boolean, boolean, boolean, boolean, integer, integer) to authenticated;

-- ------------------------------------------------------------- admin: numbers and kill switch --

/** The task alert card: the switch and counts only, never a name or an id. Full admins only. */
create or replace function public.admin_task_alerts()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  v_day0  timestamptz := private.ist_day_start();
  v_since timestamptz := now() - interval '14 days';
begin
  if not private.is_admin() or not private.staff_can(auth.uid(), 'admin') then
    raise exception 'Only a full admin can see task alerts' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'on', private.task_alerts_switch_on(),
    'changed_at', (select s.updated_at from public.settings s where s.key = 'task_alerts_on'),
    'holdback_pct', private.setting_num('task_alerts_holdback_pct', 10),
    'per_task', private.setting_num('task_alerts_per_task', 10),
    'radius_km', private.setting_num('task_alerts_radius_km', 10),
    'today', jsonb_build_object(
      'alerts_sent', (select count(*) from private.task_alert_log l where l.sent_at >= v_day0),
      'tasks_alerted', (select count(*) from private.task_alert_tasks x where x.state = 'sent' and x.decided_at >= v_day0),
      'tasks_held_back', (select count(*) from private.task_alert_tasks x where x.state = 'held_back' and x.posted_at >= v_day0),
      'tasks_waiting', (select count(*) from private.task_alert_tasks x where x.state = 'waiting')),
    'last14', (
      with g as (
        select x.state,
               (select extract(epoch from (min(b.created_at) - x.posted_at)) / 60.0
                  from public.bids b where b.task_id = x.task_id) as minutes
          from private.task_alert_tasks x
         where x.posted_at >= v_since and x.state in ('sent', 'held_back')
      )
      select jsonb_build_object(
        'tasks_alerted', count(*) filter (where state = 'sent'),
        'tasks_held_back', count(*) filter (where state = 'held_back'),
        'median_min_alerted', round((percentile_cont(0.5) within group (order by minutes)
                                       filter (where state = 'sent' and minutes is not null))::numeric, 1),
        'median_min_held', round((percentile_cont(0.5) within group (order by minutes)
                                    filter (where state = 'held_back' and minutes is not null))::numeric, 1))
        from g),
    'workers_on', (
      select count(*) from public.profiles pr
        left join public.notification_settings s on s.user_id = pr.id
       where pr.deleted_at is null
         and pr.last_seen_at > now() - interval '7 days'
         and coalesce(s.alerts_on, private.has_finished_task(pr.id))
         and (s.alerts_paused_until is null or s.alerts_paused_until <= now())));
end;
$fn$;

create or replace function public.admin_set_task_alerts(p_on boolean, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
begin
  if not private.is_admin() or not private.staff_can(auth.uid(), 'admin') then
    raise exception 'Only a full admin can turn task alerts on or off' using errcode = '42501';
  end if;
  if p_on is null then raise exception 'Say on or off'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give a reason'; end if;

  insert into public.settings (key, value) values ('task_alerts_on', to_jsonb(p_on))
  on conflict (key) do update set value = excluded.value, updated_at = now();

  perform public.admin_log_event(case when p_on then 'task_alerts_on' else 'task_alerts_off' end,
    'settings:task_alerts_on', left('reason: ' || btrim(p_reason), 300));
  return jsonb_build_object('on', p_on, 'at', now());
end;
$fn$;
revoke all on function public.admin_task_alerts(), public.admin_set_task_alerts(boolean, text) from public, anon;
grant execute on function public.admin_task_alerts(), public.admin_set_task_alerts(boolean, text) to authenticated;

-- ------------------------------------------------------------- the 8 am job --

insert into private.cron_jobs (job, max_gap, money, timeout, once_per_ist_day) values
  ('task-alerts-morning', interval '26 hours', false, interval '5 minutes', true)
on conflict (job) do update
  set max_gap = excluded.max_gap, money = excluded.money, timeout = excluded.timeout,
      once_per_ist_day = excluded.once_per_ist_day;

-- private.cron_dispatch is replaced whole by every migration that adds a job. Refuse to run if the live copy
-- has a case this one does not: copy the live function into this migration first, then add the new job.
do $$
declare
  v_known   text[] := array['job-watchdog', 'housekeeping', 'outbox-prune', 'user-sync-repair', 'crm-rules',
                            'overdue-tasks', 'task-reminders', 'sms-pumping-watch', 'daily-digest',
                            'public-snapshots', 'outbox-watchdog', 'auto-complete-due', 'settle-cleared-often',
                            'settle-finished-campaigns', 'selftest-ok', 'selftest-fail', 'chat-purge',
                            'task-alerts-morning'];
  v_missing text[];
begin
  select coalesce(array_agg(x.m[1]), '{}') into v_missing
    from regexp_matches(pg_get_functiondef('private.cron_dispatch(text)'::regprocedure),
                        $re$when '([a-z0-9-]+)' then$re$, 'g') as x(m)
   where not (x.m[1] = any (v_known));
  if cardinality(v_missing) > 0 then
    raise exception 'migration 322 would drop cron_dispatch cases %: copy the live private.cron_dispatch into it first', v_missing;
  end if;
end $$;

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
    when 'settle-cleared-often' then
      return jsonb_build_object('settled', public.settle_cleared_earnings());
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
revoke all on function private.cron_dispatch(text) from public, anon, authenticated, service_role;

-- 02:52 UTC is 08:22 India time (a minute no other job starts in).
do $$
begin
  if exists (select 1 from cron.job where jobname = 'task-alerts-morning') then
    perform cron.unschedule('task-alerts-morning');
  end if;
  perform cron.schedule('task-alerts-morning', '52 2 * * *',
    $c$set statement_timeout = '5min'; select private.run_cron_job('task-alerts-morning')$c$);
end $$;
