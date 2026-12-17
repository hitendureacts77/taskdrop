-- 409: a suspended person's profile is gone for signed-in strangers too (H64, last part).
--
-- 404 hid suspended people from guests and 407 hid their open posts from signed-in people. Their profile could still
-- be opened by anyone signed in, and they still showed in "helpers near you" and on the map. Now a suspended person's
-- profile is shown only to:
--   * themselves, and staff (every staff role holds the admin role);
--   * anyone who shares work with them: an offer, a hire (now or before, so receipts, chat and disputes keep their
--     name) or a Hunt find, in either direction, or a place in the same crew, whose members chat together.
-- Everyone else gets the answer for a person who does not exist: "This profile is not available", and no place in any
-- list. Lifting the suspension brings everything back, because nothing is changed on the person.
--
-- What changes:
--   * profiles_select_all, the one read rule on profiles. The api reads every profile, list and map card through it.
--   * reviews_select_all: the reviews ABOUT a hidden person go with their profile. Reviews they wrote about others
--     stay, and the app shows the writer as "Someone", as for any writer it cannot read.
--   * The functions that run as their owner and so must say the rule themselves: profile numbers, before-and-after
--     photos and the people map. Each is its live definition plus the lines marked "-- 409".
--   * username_taken: a hidden person's username is still taken, and the app must be able to say so.
-- Already right, so not changed: the offer board leaves suspended workers out (324), the top-helper lists too (404).
--
-- Speed: both rules compare with one short list worked out once per query (an uncorrelated sub-select), like 297 and
-- 407. With nobody suspended the caller's own work is never read. Safe to run twice. No data change.

-- The suspended people the caller may not see. Empty for staff and for the server itself. Ids only: a signed-in
-- person needs it for the read rules, as with private.paused_task_ids (407).
create or replace function private.hidden_person_ids()
returns uuid[]
language sql
stable
security definer
set search_path to ''
as $$
  with me as materialized (
    select auth.uid() as id
  ),
  -- Everyone the caller shares work with. Read only when somebody is suspended.
  shared as materialized (
    select b.worker_id as id
      from me join public.tasks t on t.poster_id = me.id join public.bids b on b.task_id = t.id
    union all
    select t.poster_id
      from me join public.bids b on b.worker_id = me.id join public.tasks t on t.id = b.task_id
    union all
    select a.worker_id
      from me join public.tasks t on t.poster_id = me.id join public.assignments a on a.task_id = t.id
    union all
    select t.poster_id
      from me join public.assignments a on a.worker_id = me.id join public.tasks t on t.id = a.task_id
    union all
    select f.finder_id
      from me join public.tasks t on t.poster_id = me.id join public.hunt_finds f on f.task_id = t.id
    union all
    select t.poster_id
      from me join public.hunt_finds f on f.finder_id = me.id join public.tasks t on t.id = f.task_id
    union all
    select a2.worker_id
      from me
      join public.assignments a on a.worker_id = me.id
      join public.tasks t on t.id = a.task_id and t.crew_id is not null
      join public.tasks t2 on t2.crew_id = t.crew_id
      join public.assignments a2 on a2.task_id = t2.id
  )
  select case when private.is_admin() then '{}'::uuid[] else (
    select coalesce(array_agg(s.id), '{}'::uuid[])
      from unnest(private.suspended_person_ids()) as s(id)
     where s.id is distinct from (select me.id from me)
       and not exists (select 1 from shared where shared.id = s.id)
  ) end;
$$;
revoke all on function private.hidden_person_ids() from public, anon;
grant execute on function private.hidden_person_ids() to authenticated;

-- Dropped and made again in this one transaction, so no read runs without them.
drop policy if exists profiles_select_all on public.profiles;
create policy profiles_select_all on public.profiles
  for select
  using (id <> all ((select private.hidden_person_ids())::uuid[]));

drop policy if exists reviews_select_all on public.reviews;
create policy reviews_select_all on public.reviews
  for select
  using (subject_id <> all ((select private.hidden_person_ids())::uuid[]));

-- Is this username taken, by anyone? Yes or no only, never whose it is.
create or replace function public.username_taken(p_username text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select auth.uid() is not null
     and exists (select 1 from public.profiles p
                  where p.username = lower(btrim(p_username)) and p.id <> auth.uid());
$$;
revoke all on function public.username_taken(text) from public, anon;
grant execute on function public.username_taken(text) to authenticated;
comment on function public.username_taken(text) is
  'Is this username taken by someone else (migration 409)? Asked by usernameAvailable, since a suspended person''s profile is hidden.';

create or replace function public.public_profile_stats(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  -- 409: no numbers about a suspended person, as for someone with no history.
  select case when p_user = any ((select private.hidden_person_ids())::uuid[]) then
    jsonb_build_object('jobsDone', 0, 'tasksPosted', 0, 'tasksCompletedAsPoster', 0, 'verified', false, 'leftAfterStart', 0)
  else jsonb_build_object(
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
  ) end
$$;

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
         and p_worker <> all ((select private.hidden_person_ids())::uuid[]) -- 409
       order by t.id, tp.created_at desc
    ) x
   order by x.completed_at desc nulls last
   limit 12;
$$;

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

