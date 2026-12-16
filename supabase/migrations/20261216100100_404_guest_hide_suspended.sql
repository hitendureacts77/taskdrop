-- 404: suspended people are not shown to guests (hole H64).
--
-- Suspending someone (071) stopped them signing in, but their open posts, person card, photos, reviews page and
-- place in the top-helper lists stayed on the pages anyone can open without an account. A guest now gets the same
-- answer for a suspended person as for a deleted one: not in any list, and no profile. Lifting the suspension brings
-- everything back, because nothing is changed on the person or their posts.
--
-- What changes: each function below is its live definition plus one condition, marked "-- 404". Names, inputs,
-- output shapes and who may call them are the same (create or replace keeps the grants).
--   * guest_* functions: what a signed-out visitor sees.
--   * private.top_earners_live: the top-helper lists are one saved answer for guests and members alike (149), so a
--     suspended person leaves them for both, at the latest with the next 10-minute refresh.
-- What does not change: what signed-in people see of a suspended person's open posts and profile. The worker or
-- customer on a running task still needs them.
--
-- Speed: the ids are read once per statement (an uncorrelated sub-select), from the partial unique index of open
-- suspensions, so no per-row lookup is added. Add-only and safe to run twice. No data change.

-- Everyone suspended right now. Asked only by the functions below, which run as their owner.
create or replace function private.suspended_person_ids()
returns uuid[]
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(array_agg(s.user_id), '{}'::uuid[])
    from public.user_suspensions s
   where s.lifted_at is null
     and s.user_id is not null;
$$;
revoke all on function private.suspended_person_ids() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guest_open_posts(p_kind text DEFAULT 'request'::text, p_limit integer DEFAULT 30, p_q text DEFAULT NULL::text, p_pillar text DEFAULT NULL::text, p_min_minor bigint DEFAULT NULL::bigint, p_max_minor bigint DEFAULT NULL::bigint, p_flag text DEFAULT NULL::text, p_pinned boolean DEFAULT NULL::boolean, p_poster uuid DEFAULT NULL::uuid, p_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.guest_task_json(t) || jsonb_build_object('poster', private.guest_person_json(p))
    from public.tasks t
    left join public.profiles p on p.id = t.poster_id
   where t.status = 'OPEN'
     and (p_kind is null or t.kind = p_kind)
     and not private.task_is_hidden(t.id)
     and (p.id is null or p.deleted_at is null)
     and t.poster_id <> all ((select private.suspended_person_ids())::uuid[]) -- 404
     and (nullif(btrim(p_q), '') is null
          or strpos(lower(t.title), lower(btrim(p_q))) > 0
          or strpos(lower(coalesce(t.description, '')), lower(btrim(p_q))) > 0)
     and (p_pillar is null or t.pillar::text = p_pillar)
     and (p_min_minor is null or t.benchmark_minor >= p_min_minor)
     and (p_max_minor is null or t.benchmark_minor <= p_max_minor)
     and (p_flag is null or t.flag::text = p_flag)
     and (p_pinned is null or (t.loc_lat is not null) = p_pinned)
     and (p_poster is null or t.poster_id = p_poster)
     and (p_ids is null or t.id = any(p_ids))
   order by t.created_at desc
   limit least(greatest(coalesce(p_limit, 30), 1), 500)
$function$;

CREATE OR REPLACE FUNCTION public.guest_open_posts_near(p_kind text DEFAULT 'request'::text, p_limit integer DEFAULT 30, p_q text DEFAULT NULL::text, p_pillar text DEFAULT NULL::text, p_min_minor bigint DEFAULT NULL::bigint, p_max_minor bigint DEFAULT NULL::bigint, p_flag text DEFAULT NULL::text, p_pinned boolean DEFAULT NULL::boolean, p_poster uuid DEFAULT NULL::uuid, p_ids uuid[] DEFAULT NULL::uuid[], p_min_lat double precision DEFAULT NULL::double precision, p_max_lat double precision DEFAULT NULL::double precision, p_min_lng double precision DEFAULT NULL::double precision, p_max_lng double precision DEFAULT NULL::double precision)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.guest_task_json(t) || jsonb_build_object('poster', private.guest_person_json(p))
    from public.tasks t
    left join public.profiles p on p.id = t.poster_id
   where t.status = 'OPEN'
     and (p_kind is null or t.kind = p_kind)
     and not private.task_is_hidden(t.id)
     and (p.id is null or p.deleted_at is null)
     and t.poster_id <> all ((select private.suspended_person_ids())::uuid[]) -- 404
     and (nullif(btrim(p_q), '') is null
          or strpos(lower(t.title), lower(btrim(p_q))) > 0
          or strpos(lower(coalesce(t.description, '')), lower(btrim(p_q))) > 0)
     and (p_pillar is null or t.pillar::text = p_pillar)
     and (p_min_minor is null or t.benchmark_minor >= p_min_minor)
     and (p_max_minor is null or t.benchmark_minor <= p_max_minor)
     and (p_flag is null or t.flag::text = p_flag)
     and (p_pinned is null or (t.loc_lat is not null) = p_pinned)
     and (p_poster is null or t.poster_id = p_poster)
     and (p_ids is null or t.id = any(p_ids))
     and (p_min_lat is null or t.loc_lat >= p_min_lat)
     and (p_max_lat is null or t.loc_lat <= p_max_lat)
     and (p_min_lng is null or t.loc_lng >= p_min_lng)
     and (p_max_lng is null or t.loc_lng <= p_max_lng)
   order by t.created_at desc
   limit least(greatest(coalesce(p_limit, 30), 1), 500)
$function$;

CREATE OR REPLACE FUNCTION public.guest_helpers(p_limit integer DEFAULT 300)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.guest_person_json(p)
    from public.profiles p
   where p.onboarded_at is not null
     and p.deleted_at is null
     and p.id <> all ((select private.suspended_person_ids())::uuid[]) -- 404
     and p.loc_lat is not null
     and (p.skills <> '{}'
          or exists (select 1 from public.tasks t
                      where t.poster_id = p.id and t.kind = 'service' and t.status = 'OPEN'
                        and not private.task_is_hidden(t.id)))
   order by p.last_seen_at desc nulls last
   limit least(greatest(coalesce(p_limit, 300), 1), 300)
$function$;

CREATE OR REPLACE FUNCTION public.guest_helpers_near(p_limit integer DEFAULT 300, p_min_lat double precision DEFAULT NULL::double precision, p_max_lat double precision DEFAULT NULL::double precision, p_min_lng double precision DEFAULT NULL::double precision, p_max_lng double precision DEFAULT NULL::double precision)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.guest_person_json(p)
    from public.profiles p
   where p.onboarded_at is not null
     and p.deleted_at is null
     and p.id <> all ((select private.suspended_person_ids())::uuid[]) -- 404
     and p.loc_lat is not null
     and (p_min_lat is null or p.loc_lat >= p_min_lat)
     and (p_max_lat is null or p.loc_lat <= p_max_lat)
     and (p_min_lng is null or p.loc_lng >= p_min_lng)
     and (p_max_lng is null or p.loc_lng <= p_max_lng)
     and (p.skills <> '{}'
          or exists (select 1 from public.tasks t
                      where t.poster_id = p.id and t.kind = 'service' and t.status = 'OPEN'
                        and not private.task_is_hidden(t.id)))
   order by p.last_seen_at desc nulls last
   limit least(greatest(coalesce(p_limit, 300), 1), 300)
$function$;

CREATE OR REPLACE FUNCTION public.guest_profile(p_user uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.guest_person_json(p) from public.profiles p
   where p.id = p_user
     and p.id <> all ((select private.suspended_person_ids())::uuid[]) -- 404
$function$;

CREATE OR REPLACE FUNCTION public.guest_public_media(p_paths text[])
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(distinct x.path), '{}'::text[])
    from unnest((coalesce(p_paths, '{}'::text[]))[1:200]) as x(path)
   where exists (select 1 from public.tasks t
                  where t.media_path = x.path and t.status = 'OPEN'
                    and not private.task_is_hidden(t.id)
                    and t.poster_id <> all ((select private.suspended_person_ids())::uuid[]) -- 404
                    and private.guest_owns_media(t.poster_id, x.path))
      or exists (select 1 from public.profiles p
                  where p.avatar_url = x.path and p.deleted_at is null
                    and p.id <> all ((select private.suspended_person_ids())::uuid[]) -- 404
                    and private.guest_owns_media(p.id, x.path))
      or exists (select 1
                   from public.task_proofs tp
                   join public.tasks t on t.id = tp.task_id
                   join public.profiles w on w.id = tp.worker_id and w.deleted_at is null
                   cross join lateral jsonb_array_elements(tp.files) f
                  where f ->> 'path' = x.path
                    and f ->> 'label' in ('before', 'after')
                    and t.photos_public
                    and t.status in ('COMPLETED', 'AUTO_COMPLETED')
                    and not private.task_is_hidden(t.id)
                    and tp.worker_id <> all ((select private.suspended_person_ids())::uuid[]) -- 404
                    and private.guest_owns_media(tp.worker_id, x.path))
$function$;

CREATE OR REPLACE FUNCTION public.guest_proof_photos(p_worker uuid)
 RETURNS TABLE(task_id uuid, title text, category text, completed_at timestamp with time zone, files jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
         and p_worker <> all ((select private.suspended_person_ids())::uuid[]) -- 404
       order by t.id, tp.created_at desc
    ) x
   order by x.completed_at desc nulls last
   limit 12;
$function$;

CREATE OR REPLACE FUNCTION public.guest_reviews_about(p_user uuid, p_role text, p_limit integer DEFAULT 10)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
      'id', r.id, 'task_id', r.task_id, 'author_id', r.author_id, 'subject_id', r.subject_id,
      'about_role', r.about_role, 'rating', r.rating, 'comment', r.comment, 'created_at', r.created_at,
      'author', private.guest_person_json(a)
    )
    from public.reviews r
    left join public.profiles a on a.id = r.author_id
   where r.subject_id = p_user
     and p_user <> all ((select private.suspended_person_ids())::uuid[]) -- 404
     and r.about_role::text = p_role
     and not private.review_is_hidden(r.id)
   order by r.created_at desc
   limit least(greatest(coalesce(p_limit, 10), 1), 50)
$function$;

CREATE OR REPLACE FUNCTION public.guest_task_questions(p_task uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', q.id,
             'body', q.body,
             'answer', q.answer,
             'answeredAt', q.answered_at,
             'asker', private.question_first_name(pr.display_name),
             'mine', false,
             'createdAt', q.created_at
           ) order by q.created_at)
      from (select * from public.task_questions
             where task_id = p_task and hidden_at is null
             order by created_at limit 100) q
      left join public.profiles pr on pr.id = q.asker_id
     where exists (select 1 from public.tasks t
                    join public.profiles p on p.id = t.poster_id
                   where t.id = p_task
                     and t.status = 'OPEN'
                     and p.deleted_at is null
                     and p.id <> all ((select private.suspended_person_ids())::uuid[]) -- 404
                     and not private.task_is_hidden(t.id))
  ), '[]'::jsonb)
$function$;

CREATE OR REPLACE FUNCTION private.top_earners_live(p_kind text DEFAULT 'top_rated'::text, p_limit integer DEFAULT 10)
 RETURNS TABLE(id uuid, display_name text, username text, avatar_url text, rating numeric, rating_count integer, jobs_done bigint, skill text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with base as (
    select p.id, p.display_name, p.username, p.avatar_url,
           round(p.worker_rating_avg, 1) as rating,
           p.worker_rating_count as rating_count,
           (select count(*) from public.assignments a
              join public.tasks t on t.id = a.task_id
             where a.worker_id = p.id and a.status = 'released'
               and t.status in ('COMPLETED', 'AUTO_COMPLETED')) as jobs_done,
           (select count(*) from public.bids b
             where b.worker_id = p.id and b.created_at > now() - interval '30 days') as recent_quotes,
           p.skills[1] as skill,
           p.created_at
      from public.profiles p
     where p.onboarded_at is not null
       and p.deleted_at is null
       and p.id <> all ((select private.suspended_person_ids())::uuid[]) -- 404
  )
  select id, display_name, username, avatar_url, rating, rating_count, jobs_done, skill
    from base
   where case p_kind
           when 'top_rated'   then rating_count > 0
           when 'most_active' then recent_quotes > 0
           else created_at > now() - interval '60 days'
         end
   order by
     case when p_kind = 'top_rated'   then rating end desc nulls last,
     case when p_kind = 'top_rated'   then rating_count end desc,
     case when p_kind = 'most_active' then recent_quotes end desc,
     created_at desc
   limit greatest(1, least(coalesce(p_limit, 10), 30))
$function$;
