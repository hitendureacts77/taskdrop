-- Undo 409 (suspended people's profiles hidden from signed-in strangers): the two read rules as 002 left them, the
-- three functions as they were before 409, then the helpers removed. No data was changed by 409.
-- Run by a person, in one transaction, only in an emergency: it shows those profiles to everyone signed in again.
-- The api asks username_taken only as a second check, so it keeps working without it.
begin;

drop policy if exists profiles_select_all on public.profiles;
create policy profiles_select_all on public.profiles
  for select using (true);

drop policy if exists reviews_select_all on public.reviews;
create policy reviews_select_all on public.reviews
  for select using (true);

-- from 340
create or replace function public.public_profile_stats(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select jsonb_build_object(
    'jobsDone', (select count(*) from public.assignments a
                   join public.tasks t on t.id = a.task_id
                  where a.worker_id = p_user and a.status = 'released'
                    and t.status in ('COMPLETED', 'AUTO_COMPLETED')),
    'tasksPosted', (select count(*) from public.tasks t where t.poster_id = p_user),
    'tasksCompletedAsPoster', (select count(*) from public.tasks t
                                where t.poster_id = p_user
                                  and t.status in ('COMPLETED', 'AUTO_COMPLETED')),
    'verified', exists (select 1 from public.payout_accounts pa
                         where pa.user_id = p_user and pa.status = 'active')
                and not exists (select 1 from public.profiles pr
                                 where pr.id = p_user and pr.deleted_at is not null),
    'leftAfterStart', (select count(*) from public.cancellations_log l
                        where l.left_by = p_user and l.cancelled_by = 'worker'
                          and l.phase in ('TASK_STARTED', 'OVERDUE'))
  )
$$;

-- from 173
create or replace function public.worker_proof_photos(p_worker uuid)
returns table (task_id uuid, title text, category text, completed_at timestamptz, files jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select x.task_id, x.title, x.category, x.completed_at,
         coalesce((select jsonb_agg(f) from jsonb_array_elements(x.files) f
                    where f ->> 'label' in ('before', 'after')
                      and private.guest_owns_media(p_worker, f ->> 'path')), '[]'::jsonb)
    from (
      select distinct on (t.id) t.id as task_id, t.title, t.category, t.completed_at, tp.files
        from public.tasks t
        join public.task_proofs tp on tp.task_id = t.id and tp.worker_id = p_worker
        join public.profiles w on w.id = p_worker and w.deleted_at is null
       where t.photos_public
         and t.status in ('COMPLETED', 'AUTO_COMPLETED')
         and not private.task_is_hidden(t.id)
         and (select auth.uid()) is not null
       order by t.id, tp.created_at desc
    ) x
   order by x.completed_at desc nulls last
   limit 12;
$$;

-- from 160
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
                  where t.poster_id = args.me and t.status in ('COMPLETED', 'AUTO_COMPLETED')
                 union all
                 select t.poster_id as other
                   from public.tasks t
                   join public.assignments a on a.task_id = t.id
                  where a.worker_id = args.me and t.status in ('COMPLETED', 'AUTO_COMPLETED')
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

drop function if exists public.username_taken(text);
drop function if exists private.hidden_person_ids();

commit;
