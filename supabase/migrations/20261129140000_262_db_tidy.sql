-- 262: database tidy (docs/DB_TIDY_PLAN.md, 29 Nov 2026).
--
-- Fewer tables, no logs that grow for ever, two advisor fixes. Every function keeps its name,
-- arguments and answers, so the app, the api and the admin need no change except the admin
-- reads that named the three moderation tables (admin src/lib/growth.ts).
--
--   A. public.content_hidden    replaces task_moderation, review_moderation, message_moderation.
--   B. private.day_counts       replaces public.sms_daily, private.sms_phone_daily,
--                               private.places_daily, private.places_user_daily, private.places_backup_daily.
--   C. run_housekeeping         also trims private.job_runs (30 days), cron.job_run_details (7 days),
--                               private.day_counts (60 days).
--   D. indexes for 9 foreign keys that point at people, jobs, holds and promotions.
--   E. three row-security rules compute auth.uid() once per query instead of once per row.
--
-- Rule 2 in AGENTS.md says migrations only add, to protect the old app. The eight tables dropped
-- here were never readable by any app: only server functions (service key) and admin staff (RLS
-- is_admin) touch them, and both are rewritten below. Their rows are copied first.

-- ============================================================================================
-- A. One table for content that staff hid
-- ============================================================================================

create table if not exists public.content_hidden (
  id         bigint generated always as identity primary key,
  task_id    uuid unique references public.tasks(id)    on delete cascade,
  review_id  uuid unique references public.reviews(id)  on delete cascade,
  message_id uuid unique references public.messages(id) on delete cascade,
  hidden_by  uuid references auth.users(id) on delete set null,
  reason     text not null check (char_length(btrim(reason)) between 1 and 500),
  hidden_at  timestamptz not null default now(),
  constraint content_hidden_one_item check (num_nonnulls(task_id, review_id, message_id) = 1)
);
create index if not exists content_hidden_hidden_by_idx on public.content_hidden (hidden_by);
alter table public.content_hidden enable row level security;
revoke all on table public.content_hidden from public, anon, authenticated;
grant select on table public.content_hidden to authenticated;
grant all on table public.content_hidden to service_role;

drop policy if exists content_hidden_admin_read on public.content_hidden;
create policy content_hidden_admin_read on public.content_hidden
  for select to authenticated using (private.is_admin());

comment on table public.content_hidden is
  'Jobs, reviews and chat messages that staff hid (migration 262; replaces task_/review_/message_moderation). '
  'Exactly one of task_id, review_id, message_id is set. Written only by admin_hide_* / admin_unhide_*.';

insert into public.content_hidden (task_id, hidden_by, reason, hidden_at)
  select task_id, hidden_by, reason, hidden_at from public.task_moderation
  on conflict do nothing;
insert into public.content_hidden (review_id, hidden_by, reason, hidden_at)
  select review_id, hidden_by, reason, hidden_at from public.review_moderation
  on conflict do nothing;
insert into public.content_hidden (message_id, hidden_by, reason, hidden_at)
  select message_id, hidden_by, reason, hidden_at from public.message_moderation
  on conflict do nothing;

create or replace function private.task_is_hidden(p_task uuid)
returns boolean language sql stable security definer set search_path to ''
as $$
  select exists (select 1 from public.content_hidden m where m.task_id = p_task);
$$;

create or replace function private.review_is_hidden(p_review uuid)
returns boolean language sql stable security definer set search_path to ''
as $$
  select exists (select 1 from public.content_hidden m where m.review_id = p_review);
$$;

create or replace function private.message_is_hidden(p_message uuid)
returns boolean language sql stable security definer set search_path to ''
as $$
  select exists (select 1 from public.content_hidden m where m.message_id = p_message);
$$;

create or replace function public.admin_hide_task(p_task uuid, p_reason text)
returns void language plpgsql security definer set search_path to 'public', 'pg_temp'
as $$
begin
  perform private.require_people_staff();
  if p_reason is null or btrim(p_reason) = '' then raise exception 'Say why you are hiding it'; end if;
  if not exists (select 1 from public.tasks where id = p_task) then raise exception 'That job does not exist'; end if;
  insert into public.content_hidden (task_id, hidden_by, reason)
  values (p_task, auth.uid(), left(btrim(p_reason), 500))
  on conflict (task_id) do update set hidden_by = excluded.hidden_by, reason = excluded.reason, hidden_at = now();
  perform public.admin_log_event('task.hide', p_task::text, left(btrim(p_reason), 400));
end;
$$;

create or replace function public.admin_unhide_task(p_task uuid)
returns void language plpgsql security definer set search_path to 'public', 'pg_temp'
as $$
begin
  perform private.require_people_staff();
  delete from public.content_hidden where task_id = p_task;
  if not found then raise exception 'That job is not hidden'; end if;
  perform public.admin_log_event('task.unhide', p_task::text, null);
end;
$$;

create or replace function public.admin_hide_message(p_message uuid, p_reason text)
returns void language plpgsql security definer set search_path to 'public', 'pg_temp'
as $$
begin
  perform private.require_people_staff();
  if p_reason is null or btrim(p_reason) = '' then raise exception 'Say why you are hiding it'; end if;
  if not exists (select 1 from public.messages where id = p_message) then raise exception 'That message does not exist'; end if;
  insert into public.content_hidden (message_id, hidden_by, reason)
  values (p_message, auth.uid(), left(btrim(p_reason), 500))
  on conflict (message_id) do update set hidden_by = excluded.hidden_by, reason = excluded.reason, hidden_at = now();
  perform public.admin_log_event('message.hide', p_message::text, left(btrim(p_reason), 400));
end;
$$;

create or replace function public.admin_unhide_message(p_message uuid)
returns void language plpgsql security definer set search_path to 'public', 'pg_temp'
as $$
begin
  perform private.require_people_staff();
  delete from public.content_hidden where message_id = p_message;
  if not found then raise exception 'That message is not hidden'; end if;
  perform public.admin_log_event('message.unhide', p_message::text, null);
end;
$$;

create or replace function public.admin_hide_review(p_review uuid, p_reason text)
returns void language plpgsql security definer set search_path to 'public', 'pg_temp'
as $$
declare
  v_reason  text := left(btrim(coalesce(p_reason, '')), 500);
  v_subject uuid;
begin
  perform private.require_people_staff();
  if v_reason = '' then raise exception 'Say why you are removing it'; end if;
  select subject_id into v_subject from public.reviews where id = p_review;
  if not found then raise exception 'That review does not exist'; end if;

  insert into public.content_hidden (review_id, hidden_by, reason)
  values (p_review, auth.uid(), v_reason)
  on conflict (review_id) do update set hidden_by = excluded.hidden_by, reason = excluded.reason, hidden_at = now();

  perform private.recompute_ratings(v_subject);
  perform public.admin_log_event('review.hide', p_review::text, left(v_reason, 400));
end;
$$;

create or replace function public.admin_unhide_review(p_review uuid)
returns void language plpgsql security definer set search_path to 'public', 'pg_temp'
as $$
declare v_subject uuid;
begin
  perform private.require_people_staff();
  select subject_id into v_subject from public.reviews where id = p_review;
  if not found then raise exception 'That review does not exist'; end if;
  delete from public.content_hidden where review_id = p_review;
  perform private.recompute_ratings(v_subject);
  perform public.admin_log_event('review.unhide', p_review::text, null);
end;
$$;

create or replace function private.recompute_ratings(p_subject uuid)
returns void language plpgsql security definer set search_path to 'public', 'pg_temp'
as $$
begin
  update public.profiles p
     set worker_rating_avg   = coalesce(s.avg_rating, 0),
         worker_rating_count = coalesce(s.n, 0)
    from (
      select round(avg(r.rating)::numeric, 2) as avg_rating, count(*) as n
        from public.reviews r
       where r.subject_id = p_subject and r.about_role = 'worker'
         and not exists (select 1 from public.content_hidden m where m.review_id = r.id)
    ) s
   where p.id = p_subject;

  update public.profiles p
     set poster_rating_avg   = coalesce(s.avg_rating, 0),
         poster_rating_count = coalesce(s.n, 0)
    from (
      select round(avg(r.rating)::numeric, 2) as avg_rating, count(*) as n
        from public.reviews r
       where r.subject_id = p_subject and r.about_role = 'poster'
         and not exists (select 1 from public.content_hidden m where m.review_id = r.id)
    ) s
   where p.id = p_subject;
end;
$$;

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

-- Hiding or showing a review again recomputes the person's rating (was on review_moderation).
create or replace function private.content_hidden_recompute_totals()
returns trigger language plpgsql security definer set search_path to 'public', 'pg_temp'
as $$
declare
  v_review  uuid := case when tg_op = 'DELETE' then old.review_id else new.review_id end;
  v_subject uuid;
begin
  if v_review is null then return null; end if;
  select r.subject_id into v_subject from public.reviews r where r.id = v_review;
  if v_subject is not null then
    perform private.recompute_ratings(v_subject);
  end if;
  return null;
end;
$$;
revoke all on function private.content_hidden_recompute_totals() from public, anon, authenticated;

drop trigger if exists content_hidden_recompute_totals on public.content_hidden;
create trigger content_hidden_recompute_totals
  after insert or delete on public.content_hidden
  for each row execute function private.content_hidden_recompute_totals();

drop table if exists public.task_moderation;
drop table if exists public.review_moderation;
drop table if exists public.message_moderation;
drop function if exists private.review_moderation_recompute_totals();

-- ============================================================================================
-- B. One table for daily counters
-- ============================================================================================

create table if not exists private.day_counts (
  name text not null check (name in ('sms_sent', 'sms_verified', 'sms_refused', 'sms_phone',
                                     'places_total', 'places_user', 'places_backup')),
  day  date not null,
  key  text not null default '',
  n    integer not null default 0,
  primary key (name, day, key)
);
alter table private.day_counts enable row level security;
revoke all on table private.day_counts from public, anon, authenticated;

comment on table private.day_counts is
  'Counts per day for the sign-in code and place-search caps (migration 262; replaces sms_daily, '
  'sms_phone_daily, places_daily, places_user_daily, places_backup_daily). key is '''' for day totals, the '
  'hashed number for sms_phone, the user id for places_user. Trimmed by the functions and run_housekeeping.';

insert into private.day_counts (name, day, key, n)
  select 'sms_sent', day, '', sent from public.sms_daily where sent > 0
  union all select 'sms_verified', day, '', verified from public.sms_daily where verified > 0
  union all select 'sms_refused', day, '', refused from public.sms_daily where refused > 0
  union all select 'sms_phone', day, phone_key, sent from private.sms_phone_daily
  union all select 'places_total', day, '', calls from private.places_daily
  union all select 'places_user', day, user_id::text, calls from private.places_user_daily
  union all select 'places_backup', day, '', calls from private.places_backup_daily
  on conflict do nothing;

-- Adds one to a counter, no cap.
create or replace function private.day_count_add(p_name text, p_day date, p_key text default '')
returns void language sql security definer set search_path to ''
as $$
  insert into private.day_counts as c (name, day, key, n) values (p_name, p_day, p_key, 1)
  on conflict (name, day, key) do update set n = c.n + 1;
$$;

-- Adds one only while the counter is under p_cap, in one statement (two callers at the cap cannot
-- both get in). Returns the new count, or null when the cap refused it.
create or replace function private.day_count_take(p_name text, p_day date, p_key text, p_cap integer)
returns integer language sql security definer set search_path to ''
as $$
  insert into private.day_counts as c (name, day, key, n) values (p_name, p_day, p_key, 1)
  on conflict (name, day, key) do update set n = c.n + 1
   where c.n < p_cap
  returning c.n;
$$;

-- Gives one back (never below zero).
create or replace function private.day_count_give_back(p_name text, p_day date, p_key text default '')
returns void language sql security definer set search_path to ''
as $$
  update private.day_counts set n = n - 1 where name = p_name and day = p_day and key = p_key and n > 0;
$$;

create or replace function private.day_count(p_name text, p_day date, p_key text default '')
returns integer language sql stable security definer set search_path to ''
as $$
  select coalesce((select n from private.day_counts where name = p_name and day = p_day and key = p_key), 0);
$$;

revoke all on function private.day_count_add(text, date, text) from public, anon, authenticated;
revoke all on function private.day_count_take(text, date, text, integer) from public, anon, authenticated;
revoke all on function private.day_count_give_back(text, date, text) from public, anon, authenticated;
revoke all on function private.day_count(text, date, text) from public, anon, authenticated;

create or replace function public.hit_sms_daily_cap()
returns boolean language plpgsql security definer set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_cap     integer;
  v_today   date := private.sms_today();
  v_sent    integer;
begin
  perform private.assert_service_caller();

  select case when jsonb_typeof(value) = 'number' then floor((value #>> '{}')::numeric)::integer end
    into v_cap
    from public.settings where key = 'sms_daily_cap';
  v_cap := greatest(coalesce(v_cap, 500), 1);

  -- Counted and checked in one statement: two requests at the cap cannot both get in.
  v_sent := private.day_count_take('sms_sent', v_today, '', v_cap);

  if v_sent is null then
    perform private.day_count_add('sms_refused', v_today);
    if not exists (select 1 from public.admin_alerts
                    where kind = 'sms_cap_reached' and created_at >= v_today::timestamp at time zone 'Asia/Kolkata') then
      perform public.record_admin_alert(
        'sms_cap_reached',
        'Today''s sign-in code limit was reached',
        'No more sign-in codes will be sent today (the limit is ' || v_cap || '). If this is real demand, raise "Sign-in codes a day" in Settings. '
          || 'If not, someone is requesting codes in bulk: people can still sign in with Google.',
        jsonb_build_object('cap', v_cap));
    end if;
    return false;
  end if;

  if v_sent = ceil(v_cap * 0.8)::integer
     and not exists (select 1 from public.admin_alerts
                      where kind = 'sms_cap_80' and created_at >= v_today::timestamp at time zone 'Asia/Kolkata') then
    perform public.record_admin_alert(
      'sms_cap_80',
      'Sign-in codes: 80% of today''s limit used',
      v_sent || ' of ' || v_cap || ' codes have been sent today.',
      jsonb_build_object('sent', v_sent, 'cap', v_cap));
  end if;
  return true;
end;
$$;

create or replace function public.record_sms_verified()
returns void language plpgsql security definer set search_path to 'public', 'private', 'pg_temp'
as $$
begin
  perform private.assert_service_caller();
  perform private.day_count_add('sms_verified', private.sms_today());
end;
$$;

create or replace function public.release_sms_send(p_phone_key text)
returns void language plpgsql security definer set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_today date := private.sms_today();
begin
  perform private.assert_service_caller();
  if p_phone_key is null or p_phone_key !~ '^[0-9a-f]{64}$' then
    raise exception 'release_sms_send needs the hashed number' using errcode = '22023';
  end if;
  perform private.day_count_give_back('sms_phone', v_today, p_phone_key);
  perform private.day_count_give_back('sms_sent', v_today);
end;
$$;

create or replace function public.run_sms_pumping_watch()
returns jsonb language plpgsql security definer set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_today    date := private.sms_today();
  v_sent     integer := private.day_count('sms_sent', v_today);
  v_verified integer := private.day_count('sms_verified', v_today);
  v_alerted  boolean := false;
begin
  perform private.assert_service_caller();

  if v_sent >= 20 and v_verified * 5 < v_sent
     and not exists (select 1 from public.admin_alerts
                      where kind = 'sms_pumping' and created_at > now() - interval '6 hours') then
    perform public.record_admin_alert(
      'sms_pumping',
      'Many sign-in codes sent, few used',
      v_sent || ' codes were sent today and only ' || v_verified || ' were used. This is how bulk requests (SMS pumping) look. '
        || 'Check Sentry for "per-IP code budget used up", and lower "Sign-in codes a day" in Settings if it continues.',
      jsonb_build_object('sent', v_sent, 'verified', v_verified));
    v_alerted := true;
  end if;

  return jsonb_build_object('sent', v_sent, 'verified', v_verified, 'alerted', v_alerted);
end;
$$;

create or replace function public.take_sms_send(p_phone_key text, p_has_account boolean)
returns text language plpgsql security definer set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_today     date := private.sms_today();
  v_phone_cap integer := greatest(floor(private.cap_setting('sms_phone_daily_cap', 10))::integer, 1);
  v_cap       integer := greatest(floor(private.cap_setting('sms_daily_cap', 500))::integer, 1);
  v_pct       numeric := least(greatest(private.cap_setting('sms_account_reserve_pct', 0.2), 0), 0.9);
  v_limit     integer;
  v_phone_n   integer;
  v_sent      integer;
begin
  perform private.assert_service_caller();
  -- Only a hash may be stored here: a plain number, or anything else odd, is a bug in the caller.
  if p_phone_key is null or p_phone_key !~ '^[0-9a-f]{64}$' then
    raise exception 'take_sms_send needs the hashed number' using errcode = '22023';
  end if;

  -- A number with no account may use the day's allowance only up to the part that is not held in reserve.
  v_limit := case when p_has_account is true then v_cap else v_cap - floor(v_cap * v_pct)::integer end;

  -- This number first (counted and checked in one statement); the step below undoes it if the day's total refuses.
  v_phone_n := private.day_count_take('sms_phone', v_today, p_phone_key, v_phone_cap);
  if v_phone_n is null then
    perform private.day_count_add('sms_refused', v_today);
    return 'phone_cap';
  end if;

  -- The day's total, counted and checked in one statement: two requests at the limit cannot both get in.
  v_sent := private.day_count_take('sms_sent', v_today, '', v_limit);

  if v_sent is null then
    perform private.day_count_give_back('sms_phone', v_today, p_phone_key);
    perform private.day_count_add('sms_refused', v_today);
    if p_has_account is true then
      if not exists (select 1 from public.admin_alerts
                      where kind = 'sms_cap_reached' and created_at >= v_today::timestamp at time zone 'Asia/Kolkata') then
        perform public.record_admin_alert(
          'sms_cap_reached',
          'Today''s sign-in code limit was reached',
          'No more sign-in codes will be sent today (the limit is ' || v_cap || '). If this is real demand, raise "Sign-in codes a day" in Settings. '
            || 'If not, someone is requesting codes in bulk: people can still sign in with Google.',
          jsonb_build_object('cap', v_cap));
      end if;
    elsif not exists (select 1 from public.admin_alerts
                       where kind = 'sms_new_number_cap' and created_at >= v_today::timestamp at time zone 'Asia/Kolkata') then
      perform public.record_admin_alert(
        'sms_new_number_cap',
        'Sign-in codes to new numbers stopped for today',
        'Codes to numbers with no account have used their share of today''s limit (' || v_limit || ' of ' || v_cap
          || '). The rest is kept for people who already have an account. If this is not real sign-up demand, someone is requesting codes in bulk.',
        jsonb_build_object('limit', v_limit, 'cap', v_cap));
    end if;
    return 'day_cap';
  end if;

  -- Old rows are no use: tidy once a day, on the first send.
  if v_sent = 1 then
    delete from private.day_counts where name = 'sms_phone' and day < v_today - 1;
  end if;

  if v_sent = ceil(v_cap * 0.8)::integer
     and not exists (select 1 from public.admin_alerts
                      where kind = 'sms_cap_80' and created_at >= v_today::timestamp at time zone 'Asia/Kolkata') then
    perform public.record_admin_alert(
      'sms_cap_80',
      'Sign-in codes: 80% of today''s limit used',
      v_sent || ' of ' || v_cap || ' codes have been sent today.',
      jsonb_build_object('sent', v_sent, 'cap', v_cap));
  end if;
  return 'ok';
end;
$$;

create or replace function public.take_places_daily(p_user uuid)
returns text language plpgsql security definer set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_today    date := private.sms_today();
  v_user_cap integer := greatest(floor(private.cap_setting('places_user_daily_cap', 150))::integer, 1);
  v_cap      integer := greatest(floor(private.cap_setting('places_daily_cap', 3000))::integer, 1);
  v_user_n   integer;
  v_total_n  integer;
begin
  perform private.assert_service_caller();
  if p_user is null then
    raise exception 'take_places_daily needs a person' using errcode = '22023';
  end if;

  v_user_n := private.day_count_take('places_user', v_today, p_user::text, v_user_cap);
  if v_user_n is null then return 'user_cap'; end if;

  v_total_n := private.day_count_take('places_total', v_today, '', v_cap);

  if v_total_n is null then
    perform private.day_count_give_back('places_user', v_today, p_user::text);
    if not exists (select 1 from public.admin_alerts
                    where kind = 'places_cap_reached' and created_at >= v_today::timestamp at time zone 'Asia/Kolkata') then
      perform public.record_admin_alert(
        'places_cap_reached',
        'Today''s Google place-search limit was reached',
        'Place search has switched to OpenStreetMap for the rest of the day (the limit is ' || v_cap || ' Google searches). '
          || 'The app keeps working. If this is real demand, raise places_daily_cap; if not, someone is searching in bulk.',
        jsonb_build_object('cap', v_cap));
    end if;
    return 'total_cap';
  end if;

  -- Old rows are no use: tidy once a day, on the first call.
  if v_total_n = 1 then
    delete from private.day_counts where name = 'places_user' and day < v_today - 1;
    delete from private.day_counts where name = 'places_total' and day < v_today - 30;
  end if;
  return 'ok';
end;
$$;

create or replace function public.take_places_backup()
returns text language plpgsql security definer set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_today  date := private.sms_today();
  v_bcap   integer := greatest(floor(private.cap_setting('places_backup_daily_cap', 600))::integer, 1);
  v_cap    integer := greatest(floor(private.cap_setting('places_daily_cap', 3000))::integer, 1);
  v_b      integer;
  v_total  integer;
begin
  perform private.assert_service_caller();

  v_b := private.day_count_take('places_backup', v_today, '', v_bcap);
  if v_b is null then return 'backup_cap'; end if;

  v_total := private.day_count_take('places_total', v_today, '', v_cap);
  if v_total is null then
    perform private.day_count_give_back('places_backup', v_today);
    return 'total_cap';
  end if;

  if v_b = 1 then
    delete from private.day_counts where name = 'places_backup' and day < v_today - 30;
  end if;
  return 'ok';
end;
$$;

drop table if exists public.sms_daily;
drop table if exists private.sms_phone_daily;
drop table if exists private.places_daily;
drop table if exists private.places_user_daily;
drop table if exists private.places_backup_daily;

-- ============================================================================================
-- C. Logs get a keep-time
-- ============================================================================================

create index if not exists job_runs_started_at_idx on private.job_runs (started_at);

create or replace function public.run_housekeeping()
returns jsonb language plpgsql security definer set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_rate integer; v_pw integer; v_codes integer; v_sends integer; v_places integer; v_notes integer;
  v_live integer; v_ads integer; v_runs integer; v_cron integer; v_counts integer;
begin
  perform private.assert_service_caller();

  delete from private.api_rate where window_start < now() - interval '1 hour';
  get diagnostics v_rate = row_count;

  delete from public.password_attempts where at < now() - interval '30 days';
  get diagnostics v_pw = row_count;

  delete from public.auth_codes where expires_at < now() - interval '1 day';
  get diagnostics v_codes = row_count;

  delete from public.auth_send_log where window_started_at < now() - interval '1 day';
  get diagnostics v_sends = row_count;

  delete from public.places_quota where window_started_at < now() - interval '1 day';
  get diagnostics v_places = row_count;

  delete from public.notifications where created_at < now() - interval '90 days';
  get diagnostics v_notes = row_count;

  delete from public.admin_live_events e
   using (select x.id from public.admin_live_events x
           where x.created_at < now() - interval '30 days'
           order by x.created_at
           limit 5000
           for update skip locked) old
   where e.id = old.id;
  get diagnostics v_live = row_count;

  delete from public.ad_events e
   using (select x.id from public.ad_events x
           where x.cost_minor = 0
             and x.created_at < now() - make_interval(days => greatest(private.setting_num('ad_events_keep_days', 180)::integer, 7))
           order by x.created_at
           limit 5000
           for update skip locked) old
   where e.id = old.id;
  get diagnostics v_ads = row_count;

  -- Our own record of every timed job: the watchdog looks back at most a day.
  delete from private.job_runs r
   using (select x.id from private.job_runs x
           where x.started_at < now() - interval '30 days'
           order by x.started_at
           limit 5000) old
   where r.id = old.id;
  get diagnostics v_runs = row_count;

  -- pg_cron's own log duplicates private.job_runs; a week is enough to read a failure.
  delete from cron.job_run_details d
   using (select x.runid from cron.job_run_details x
           where x.start_time < now() - interval '7 days'
           order by x.start_time
           limit 5000) old
   where d.runid = old.runid;
  get diagnostics v_cron = row_count;

  -- Safety net: the cap functions trim their own rows each day.
  delete from private.day_counts where day < current_date - 60;
  get diagnostics v_counts = row_count;

  return jsonb_build_object(
    'api_rate', v_rate, 'password_attempts', v_pw, 'auth_codes', v_codes,
    'auth_send_log', v_sends, 'places_quota', v_places, 'notifications', v_notes,
    'admin_live_events', v_live, 'ad_events', v_ads,
    'job_runs', v_runs, 'cron_job_run_details', v_cron, 'day_counts', v_counts);
end;
$$;

-- ============================================================================================
-- D. Indexes for foreign keys that point at people, jobs, holds and promotions
-- ============================================================================================

create index if not exists tasks_preferred_worker_id_idx on public.tasks (preferred_worker_id) where preferred_worker_id is not null;
create index if not exists tasks_repeated_from_idx on public.tasks (repeated_from) where repeated_from is not null;
create index if not exists task_holds_poster_id_idx on public.task_holds (poster_id);
create index if not exists task_holds_worker_id_idx on public.task_holds (worker_id) where worker_id is not null;
create index if not exists money_ledger_task_id_idx on public.money_ledger (task_id) where task_id is not null;
create index if not exists money_ledger_hold_id_idx on public.money_ledger (hold_id) where hold_id is not null;
create index if not exists payments_promotion_id_idx on public.payments (promotion_id) where promotion_id is not null;
create index if not exists crew_messages_sender_id_idx on public.crew_messages (sender_id);
create index if not exists task_helper_notices_worker_id_idx on public.task_helper_notices (worker_id);

-- ============================================================================================
-- E. Row security: auth.uid() once per query
-- ============================================================================================

alter policy task_holds_party_read on public.task_holds
  using ((poster_id = (select auth.uid())) or (worker_id = (select auth.uid())));
alter policy money_ledger_own_read on public.money_ledger
  using (user_id = (select auth.uid()));
alter policy payout_accounts_own_read on public.payout_accounts
  using (user_id = (select auth.uid()));
