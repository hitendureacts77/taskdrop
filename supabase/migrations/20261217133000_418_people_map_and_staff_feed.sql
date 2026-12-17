-- 418: two reads follow the rule their neighbours already have.
--
--   1. The people map calls someone "yours" when you finished a job together: the paid assignment only, as in 175
--      (a.status = 'released'). Otherwise as 409 left it.
--   2. The staff live channel asks private.is_admin(), like the admin_live_events table beside it (091), so it
--      follows the staff session rules too.
--
-- Forward-only, safe to run twice, no data change. supabase/tests/people_map_staff_feed_418.test.sql.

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
    -- A stranger's id is an alias that only means something to this viewer (a hash of the two ids): the real user
    -- id is never handed out, so it cannot be used to look the person up elsewhere (name, photo, listings), and
    -- two viewers cannot compare notes about the same person.
    select md5(args.me::text || ':' || ms.user_id::text)::uuid as id,
           nullif(split_part(btrim(coalesce(p.display_name, '')), ' ', 1), '') as display_name,
           null::text as avatar_url,
           p.last_seen_at,
           private.snap_cell(s.cell_lat, 0.02::double precision) as lat,
           private.snap_cell(s.cell_lng, 0.02::double precision) as lng,
           private.hunt_km(p_lat, p_lng,
                           private.snap_cell(s.cell_lat, 0.02::double precision),
                           private.snap_cell(s.cell_lng, 0.02::double precision))::double precision as km,
           0 as jobs, s.updated_at as spot_at, 'nearby'::text as kind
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

drop policy if exists "staff live channel" on realtime.messages;
create policy "staff live channel" on realtime.messages
  for select to authenticated
  using (realtime.topic() = 'admin:live' and (select private.is_admin()));
