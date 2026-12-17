-- 427: on the people map, a person who is not one of yours is shown under an alias made with a key.
--
--   1. The alias is a keyed hash of the viewer and the person (private.map_alias_key, made once, here). It stays the
--      same for one viewer, so the app's pins and lists work as before, and means nothing anywhere else.
--   2. Their times are rounded in the database too: one value for everybody active now, then the quarter of an hour,
--      then the hour (the api does the same for every list, api/lastSeen.ts).
--
-- map_people_around is 418's with these changes marked 427. People you finished a task with are shown as before.
-- Forward-only, safe to run twice, no data change. supabase/tests/people_map_aliases_427.test.sql.

create table if not exists private.map_alias_key (
  id  boolean primary key default true check (id),
  key bytea   not null
);
comment on table private.map_alias_key is
  '427: the key of the people map aliases. One row, made by the migration. Never sent anywhere; changing it only gives everyone new aliases.';
insert into private.map_alias_key (id, key) values (true, extensions.gen_random_bytes(32)) on conflict (id) do nothing;
alter table private.map_alias_key enable row level security;
revoke all on private.map_alias_key from public, anon, authenticated;

-- The id one viewer sees for one person they do not know.
create or replace function private.map_alias_id(p_viewer uuid, p_person uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select left(encode(extensions.hmac(convert_to(p_viewer::text || ':' || p_person::text, 'UTF8'), k.key, 'sha256'), 'hex'), 32)::uuid
    from private.map_alias_key k
   where k.id
$$;
revoke all on function private.map_alias_id(uuid, uuid) from public, anon, authenticated;

-- A last-seen time as a stranger may read it. Never lifted into "active now": rounding only makes it older.
create or replace function private.coarse_seen(p_at timestamptz)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select case
    when p_at is null then null
    when p_at > now() - interval '3 minutes' then date_trunc('minute', now())
    when p_at > now() - interval '1 hour' then date_bin(interval '15 minutes', p_at, timestamptz '2000-01-01 00:00:00+00')
    else date_trunc('hour', p_at)
  end
$$;
revoke all on function private.coarse_seen(timestamptz) from public, anon, authenticated;

create or replace function public.map_people_around(p_lat double precision, p_lng double precision, p_radius_km double precision)
returns table (
  id uuid, display_name text, avatar_url text, last_seen_at timestamptz,
  lat double precision, lng double precision, km double precision, jobs integer, spot_at timestamptz,
  kind text
)
language sql
stable
security definer
set search_path = ''
as $$
  with args as (
    select auth.uid() as me
     where auth.uid() is not null
       and p_lat between -90 and 90 and p_lng between -180 and 180
       and p_radius_km is not null and p_radius_km between 0 and 50
  ),
  mine as (
    select pe.other as id, pe.jobs
      from args,
           lateral (
             select x.other, count(*)::integer as jobs
               from (
                 select a.worker_id as other
                   from public.tasks t
                   join public.assignments a on a.task_id = t.id
                  where t.poster_id = args.me and a.status = 'released' /* 418 */ and t.status in ('COMPLETED', 'AUTO_COMPLETED')
                 union all
                 select t.poster_id as other
                   from public.tasks t
                   join public.assignments a on a.task_id = t.id
                  where a.worker_id = args.me and a.status = 'released' /* 418 */ and t.status in ('COMPLETED', 'AUTO_COMPLETED')
               ) x
              where x.other <> args.me
              group by x.other
           ) pe
  ),
  mine_rows as (
    select p.id, p.display_name, p.avatar_url, p.last_seen_at,
           s.cell_lat as lat, s.cell_lng as lng,
           private.hunt_km(p_lat, p_lng, s.cell_lat, s.cell_lng)::double precision as km,
           m.jobs, s.updated_at as spot_at, 'mine'::text as kind
      from args
      join mine m                on true
      join public.profiles p     on p.id = m.id and p.deleted_at is null and p.onboarded_at is not null
      join public.map_sharing ms on ms.user_id = m.id and ms.share_live
      join public.map_spots s    on s.user_id = m.id and s.expires_at > now()
     where not exists (
             select 1 from public.blocks b
              where (b.blocker_id = args.me and b.blocked_id = m.id)
                 or (b.blocker_id = m.id and b.blocked_id = args.me))
  ),
  stranger_rows as (
    -- A stranger's id is an alias that only means something to this viewer, made with a key that never leaves the
    -- database (427). The times are rounded, as everywhere a person is shown to strangers.
    select private.map_alias_id(args.me, ms.user_id) as id,
           nullif(split_part(btrim(coalesce(p.display_name, '')), ' ', 1), '') as display_name,
           null::text as avatar_url,
           private.coarse_seen(p.last_seen_at) as last_seen_at, -- 427
           private.snap_cell(s.cell_lat, 0.02::double precision) as lat,
           private.snap_cell(s.cell_lng, 0.02::double precision) as lng,
           private.hunt_km(p_lat, p_lng,
                           private.snap_cell(s.cell_lat, 0.02::double precision),
                           private.snap_cell(s.cell_lng, 0.02::double precision))::double precision as km,
           0 as jobs, private.coarse_seen(s.updated_at) as spot_at /* 427 */, 'nearby'::text as kind
      from args
      join public.map_sharing ms on ms.share_live and ms.audience = 'everyone' and ms.user_id <> args.me
      join public.map_spots s    on s.user_id = ms.user_id and s.expires_at > now()
      join public.profiles p     on p.id = ms.user_id and p.deleted_at is null and p.onboarded_at is not null
     where
       -- the viewer must be a signed-in adult with an open account
           exists (select 1 from public.age_checks a where a.user_id = args.me and a.passed)
       and exists (select 1 from public.profiles v where v.id = args.me and v.deleted_at is null)
       -- people already shown as "mine" are not listed twice
       and not exists (select 1 from mine m where m.id = ms.user_id)
       and ms.user_id <> all ((select private.hidden_person_ids())::uuid[]) -- 409
       and not exists (
             select 1 from public.blocks b
              where (b.blocker_id = args.me and b.blocked_id = ms.user_id)
                 or (b.blocker_id = ms.user_id and b.blocked_id = args.me))
  ),
  mine_pick as (
    select * from mine_rows where km <= p_radius_km order by km, id limit 50
  ),
  stranger_pick as (
    select * from stranger_rows where km <= least(p_radius_km, 25) order by km, id limit 30
  )
  select u.id, u.display_name, u.avatar_url, u.last_seen_at, u.lat, u.lng, u.km, u.jobs, u.spot_at, u.kind
    from (
      select * from mine_pick
      union all
      select * from stranger_pick
    ) u
   order by (u.kind = 'mine') desc, u.km, u.id
$$;
