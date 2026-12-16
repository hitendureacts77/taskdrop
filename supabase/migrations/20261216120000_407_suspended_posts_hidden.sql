-- 407: a suspended person's open posts are gone for signed-in people too, and take no new offers (H64, second half).
--
-- 404 hid them from guests. Signed-in people still saw them in every list and could send an offer or a question on
-- them, although nobody can be hired by someone who cannot sign in. Now an open post (a task or a service) by a
-- suspended person is shown only to:
--   * the person who posted it, and staff;
--   * anyone already part of it: they sent an offer on it (an invited or paid-for worker always has one), or they
--     are, or were, hired on it.
-- Posts that are not open (hired, started, finished, disputed) are not touched by any rule below, so work that is
-- under way can be finished, disputed, chatted about and paid as before. Lifting the suspension brings everything
-- back, because nothing is changed on the person or their posts.
--
-- What changes:
--   * tasks_read, the one read rule on tasks (297), gets one more line. Every list, the map, saved tasks, Home and
--     the task page read through it.
--   * The functions that run as their owner, and so must say the rule themselves: search, offer board, questions,
--     Hunts, crews, promoted posts, task photos, alerts and the open-task counts. Each is its live definition plus
--     the lines marked "-- 407". Names, inputs, output shapes and who may call them are the same.
--   * New offers, questions and finds on such a post are refused in plain words. An instant hire starts from an
--     offer, so it is refused with it.
-- What does not change: offers already sent stay and can be changed or taken back, and an invite the customer has
-- already paid for can still be accepted.
--
-- Speed: the read rule compares with one short list worked out once per query (an uncorrelated sub-select), like the
-- other four in 297. It reads the partial index of open suspensions and then tasks_poster_idx, so it costs the same
-- however many tasks there are. Add-only and safe to run twice. No data change.

-- The open posts of everyone suspended right now. Signed-in people need it for the read rule (as with
-- private.hidden_task_ids); it gives post ids only. The list of people (404) stays closed to them.
create or replace function private.paused_task_ids()
returns uuid[]
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(array_agg(t.id), '{}'::uuid[])
    from public.tasks t
   where t.status = 'OPEN'
     and t.poster_id = any ((select private.suspended_person_ids())::uuid[]);
$$;
revoke all on function private.paused_task_ids() from public, anon;
grant execute on function private.paused_task_ids() to authenticated;

-- One post, one viewer: is it a suspended person's, and is the viewer not part of it? Asked by the functions below.
create or replace function private.post_paused_for(p_task uuid, p_poster uuid, p_viewer uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select p_poster = any (private.suspended_person_ids())
     and p_viewer is distinct from p_poster
     and not exists (select 1 from public.bids b where b.task_id = p_task and b.worker_id = p_viewer)
     and not exists (select 1 from public.assignments a where a.task_id = p_task and a.worker_id = p_viewer);
$$;
revoke all on function private.post_paused_for(uuid, uuid, uuid) from public, anon, authenticated;

-- The rule of 297 with one more condition. Dropped and made again in this one transaction, so no read runs without it.
drop policy if exists tasks_read on public.tasks;
create policy tasks_read on public.tasks
  for select
  using (
    -- open, mine, admin, or I bid on it / work on it
    (    status = 'OPEN'
      or poster_id = (select auth.uid())
      or (select private.is_admin())
      or id = any ((select private.my_bid_task_ids())::uuid[])
      or id = any ((select private.my_assigned_task_ids())::uuid[]))
    -- an open task from someone I blocked, or who blocked me, is hidden
    and (    status <> 'OPEN'
          or poster_id = (select auth.uid())
          or poster_id <> all ((select private.my_blocked_people())::uuid[])
          or (select private.is_admin()))
    -- a task hidden by moderation shows only to its poster, its worker and admins
    and (    id <> all ((select private.hidden_task_ids())::uuid[])
          or poster_id = (select auth.uid())
          or id = any ((select private.my_assigned_task_ids())::uuid[])
          or (select private.is_admin()))
    -- 407: an open post by a suspended person shows only to them, to people already part of it and to admins
    and (    id <> all ((select private.paused_task_ids())::uuid[])
          or poster_id = (select auth.uid())
          or id = any ((select private.my_bid_task_ids())::uuid[])
          or id = any ((select private.my_assigned_task_ids())::uuid[])
          or (select private.is_admin()))
  );

create or replace function private.refuse_bid_when_blocked()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_poster uuid;
begin
  select poster_id into v_poster from public.tasks where id = new.task_id;
  if private.blocked_between(new.worker_id, v_poster) then
    raise exception 'You cannot send an offer on this task.' using errcode = '42501';
  end if;
  -- 407: nobody can be hired by a suspended customer, so their post takes no new offer (and so no instant hire).
  if v_poster = any (private.suspended_person_ids()) then
    raise exception 'This task is no longer taking offers' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function public.task_question_ask(p_task uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_me   uuid := private.assert_question_member();
  v_body text := btrim(regexp_replace(coalesce(p_body, ''), '\s+', ' ', 'g'));
  v_task public.tasks;
  v_row  public.task_questions;
begin
  if char_length(v_body) < 3 then raise exception 'Write your question first'; end if;
  if char_length(v_body) > 300 then raise exception 'Keep a question under 300 characters'; end if;
  if private.question_has_contact(v_body) then
    raise exception 'Leave phone numbers, emails and links out. Everyone can read questions, and contacts unlock when the work starts';
  end if;

  select * into v_task from public.tasks where id = p_task;
  if not found or private.task_is_hidden(p_task) then raise exception 'That task is no longer available'; end if;
  if v_task.poster_id = v_me then raise exception 'This is your own task. Add anything missing to the description instead'; end if;
  if v_task.status <> 'OPEN' then raise exception 'This task is no longer taking offers'; end if;
  if private.blocked_between(v_me, v_task.poster_id) then raise exception 'That task is no longer available'; end if;
  if v_task.poster_id = any (private.suspended_person_ids()) then raise exception 'This task is no longer taking offers'; end if; -- 407
  if (select count(*) from public.task_questions where task_id = p_task and asker_id = v_me) >= 3 then
    raise exception 'That is three questions on this task. Send your offer and ask the rest in chat once you are picked';
  end if;
  if (select count(*) from public.task_questions where asker_id = v_me and created_at > now() - interval '24 hours') >= 20 then
    raise exception 'That is a lot of questions for one day. Try again tomorrow';
  end if;

  insert into public.task_questions (task_id, asker_id, body)
  values (p_task, v_me, v_body)
  returning * into v_row;

  -- Who did it and which task, like every other alert (128).
  perform private.notify(
    v_task.poster_id, 'question',
    format('%s asked about "%s"', private.question_first_name((select display_name from public.profiles where id = v_me)), left(v_task.title, 60)),
    left(v_body, 120), p_task
  );
  return jsonb_build_object(
    'id', v_row.id, 'body', v_row.body, 'answer', null, 'answeredAt', null, 'mine', true,
    'createdAt', v_row.created_at,
    'asker', private.question_first_name((select display_name from public.profiles where id = v_me))
  );
end;
$fn$;

create or replace function public.task_questions_list(p_task uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_me   uuid := private.assert_question_member();
  v_task public.tasks;
begin
  select * into v_task from public.tasks where id = p_task;
  if not found then return '[]'::jsonb; end if;
  if v_task.poster_id <> v_me then
    if private.blocked_between(v_me, v_task.poster_id) or private.task_is_hidden(p_task)
       or (v_task.status = 'OPEN' and private.post_paused_for(p_task, v_task.poster_id, v_me)) then -- 407
      return '[]'::jsonb;
    end if;
    if v_task.status <> 'OPEN' and not private.user_assigned_task(p_task, v_me) then
      return '[]'::jsonb;
    end if;
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', q.id,
             'body', q.body,
             'answer', q.answer,
             'answeredAt', q.answered_at,
             'asker', private.question_first_name(pr.display_name),
             'mine', q.asker_id is not distinct from v_me,
             'createdAt', q.created_at
           ) order by q.created_at)
      from (select * from public.task_questions
             where task_id = p_task and hidden_at is null
             order by created_at limit 100) q
      left join public.profiles pr on pr.id = q.asker_id
  ), '[]'::jsonb);
end;
$fn$;

create or replace function public.task_offer_board(p_task uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_me    uuid := auth.uid();
  v_empty constant jsonb := jsonb_build_object('total', 0, 'offers', '[]'::jsonb);
  v_cap   constant int := 30;
  v_task  record;
  v_out   jsonb;
begin
  if v_me is null or p_task is null then
    return v_empty;
  end if;

  select t.id, t.poster_id, t.status, t.kind, t.hunt_window, t.hunt_until, t.preferred_until
    into v_task
    from public.tasks t
   where t.id = p_task;

  if not found
     or v_task.status <> 'OPEN'
     or v_task.kind <> 'request'
     or v_task.hunt_window is not null
     or v_task.hunt_until is not null then
    return v_empty;
  end if;

  if v_task.poster_id <> v_me
     and (private.task_is_hidden(p_task) or private.blocked_between(v_me, v_task.poster_id)
          or private.post_paused_for(p_task, v_task.poster_id, v_me)) then -- 407
    return v_empty;
  end if;

  with visible as (
    select b.price_minor,
           b.created_at,
           b.time_limit_minutes,
           (b.worker_id = v_me) as mine,
           p.display_name,
           p.worker_rating_avg,
           p.worker_rating_count
      from public.bids b
      join public.profiles p on p.id = b.worker_id
     where b.task_id = p_task
       and p.deleted_at is null
       and (
             b.worker_id = v_me
             or (
                  not exists (select 1 from public.user_suspensions s
                               where s.user_id = b.worker_id and s.lifted_at is null)
                  and not private.blocked_between(v_me, b.worker_id)
                  and (v_task.poster_id = v_me
                       or v_task.preferred_until is null
                       or v_task.preferred_until <= now())
                )
           )
  ),
  ranked as (
    select v.*,
           row_number() over (order by v.price_minor, v.created_at) as rn,
           count(*) over () as total
      from visible v
  )
  select jsonb_build_object(
           'total', coalesce(max(r.total), 0),
           'offers', coalesce(
             jsonb_agg(
               jsonb_build_object(
                 'price_minor',         r.price_minor,
                 'created_at',          r.created_at,
                 'time_limit_minutes',  r.time_limit_minutes,
                 'mine',                r.mine,
                 'display_name',        r.display_name,
                 'worker_rating_avg',   r.worker_rating_avg,
                 'worker_rating_count', r.worker_rating_count
               ) order by r.rn
             ) filter (where r.rn <= v_cap or r.mine),
             '[]'::jsonb)
         )
    into v_out
    from ranked r;

  return coalesce(v_out, v_empty);
end;
$fn$;

create or replace function private.hunt_assert_finder(p_me uuid, p_task public.tasks)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_me is null then
    raise exception 'Not signed in' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.profiles p
                  where p.id = p_me and p.deleted_at is null and p.onboarded_at is not null) then
    raise exception 'Finish setting up your profile first' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.age_checks a where a.user_id = p_me and a.passed) then
    raise exception 'You must be 18 or older to take part in a Hunt' using errcode = 'P0001';
  end if;
  if p_task.poster_id = p_me then
    raise exception 'This is your own Hunt' using errcode = 'P0001';
  end if;
  if private.blocked_between(p_me, p_task.poster_id) then
    raise exception 'You cannot take part in this Hunt.' using errcode = 'P0001';
  end if;
  if p_task.poster_id = any (private.suspended_person_ids()) then -- 407
    raise exception 'This Hunt is closed' using errcode = 'P0001';
  end if;
end;
$$;

create or replace function public.hunt_counts(p_tasks uuid[])
returns table (task_id uuid, lookers integer, finds integer, looking boolean, my_finds integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception 'Not signed in' using errcode = 'P0001';
  end if;
  return query
    select t.id,
           (select count(*)::integer from public.hunt_lookers l where l.task_id = t.id),
           (select count(*)::integer from public.hunt_finds f where f.task_id = t.id),
           exists (select 1 from public.hunt_lookers l where l.task_id = t.id and l.user_id = v_me),
           (select count(*)::integer from public.hunt_finds f where f.task_id = t.id and f.finder_id = v_me)
      from public.tasks t
     where t.id = any ((coalesce(p_tasks, '{}'::uuid[]))[1:100])
       and t.hunt_window is not null
       and ((t.status = 'OPEN' and t.poster_id <> all ((select private.suspended_person_ids())::uuid[])) -- 407
            or t.poster_id = v_me
            or exists (select 1 from public.hunt_finds f where f.task_id = t.id and f.finder_id = v_me));
end;
$$;

create or replace function public.crew_overview(p_crew uuid)
returns table (
  task_id uuid, slot smallint, size smallint, status public.task_status, title text,
  price_minor bigint, worker_id uuid, worker_name text, worker_avatar text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me     uuid := auth.uid();
  v_member boolean;
begin
  if v_me is null then
    raise exception 'Not signed in' using errcode = 'P0001';
  end if;
  v_member := private.is_crew_member(p_crew, v_me) or private.is_admin();
  if not v_member and not exists (select 1 from public.tasks t where t.crew_id = p_crew and t.status = 'OPEN'
                                        and not private.post_paused_for(t.id, t.poster_id, v_me)) then -- 407
    raise exception 'This crew is not available' using errcode = 'P0001';
  end if;
  return query
    select t.id, t.crew_slot, t.crew_size, t.status, t.title,
           coalesce(t.locked_minor, t.benchmark_minor)::bigint,
           case when v_member then a.worker_id end,
           case when v_member then p.display_name end,
           case when v_member then p.avatar_url end
      from public.tasks t
      left join public.assignments a on a.task_id = t.id and a.status in ('assigned', 'started', 'released')
      left join public.profiles p on p.id = a.worker_id
     where t.crew_id = p_crew
     order by t.crew_slot;
end;
$$;

create or replace function public.search_posts(
  p_kind          text,
  p_words         text[],
  p_expanded      text[]  default null,
  p_raw           text    default null,
  p_embedding     text    default null,
  p_viewer        uuid    default null,
  p_pillar        text    default null,
  p_min_minor     bigint  default null,
  p_max_minor     bigint  default null,
  p_min_lat       double precision default null,
  p_max_lat       double precision default null,
  p_min_lng       double precision default null,
  p_max_lng       double precision default null,
  p_semantic_min  real    default null,
  p_limit         integer default 60
)
returns table (id uuid, score real, lexical real, semantic real, typo real)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_words    text;
  v_expanded text;
  q_words    tsquery;
  q_exp      tsquery;
  q_all      tsquery;
  v_emb      extensions.vector(384);
  v_raw      text := nullif(btrim(lower(coalesce(p_raw, ''))), '');
  v_limit    integer := least(greatest(coalesce(p_limit, 60), 1), 200);
  v_min      real;
begin
  -- How close in meaning counts as a match: the caller's value, else settings.search_semantic_min, else 0.80.
  select coalesce(p_semantic_min, (select (s.value #>> '{}')::real from settings s where s.key = 'search_semantic_min'), 0.80)
    into v_min;
  v_min := least(greatest(v_min, 0.5), 0.99);

  -- Who is calling. A signed-in person always searches as themself (their own posts left out, whatever viewer was
  -- passed); nobody signed out may call this. Only the service role (the api answering a guest, whose rows then
  -- come through guest_open_posts) may search with no viewer.
  if coalesce(auth.role(), '') <> 'service_role' then
    if auth.uid() is null then
      raise exception 'Sign in to search' using errcode = '42501';
    end if;
    p_viewer := auth.uid();
  end if;
  select string_agg(w, ' | ') into v_words
    from (select distinct regexp_replace(lower(x), '[^a-z0-9]', '', 'g') as w
            from unnest(coalesce(p_words, '{}'::text[])) as u(phrase),
                 regexp_split_to_table(u.phrase, '\s+') as x) s
   where length(w) between 2 and 40;
  select string_agg(w, ' | ') into v_expanded
    from (select distinct regexp_replace(lower(x), '[^a-z0-9]', '', 'g') as w
            from unnest(coalesce(p_expanded, '{}'::text[])) as u(phrase),
                 regexp_split_to_table(u.phrase, '\s+') as x) s
   where length(w) between 2 and 40;

  if v_words is not null then q_words := to_tsquery('english', v_words); end if;
  if v_expanded is not null then q_exp := to_tsquery('english', v_expanded); end if;
  q_all := case
    when q_words is not null and q_exp is not null then q_words || q_exp
    else coalesce(q_words, q_exp)
  end;
  if p_embedding is not null then v_emb := p_embedding::extensions.vector(384); end if;
  -- Let the meaning index keep scanning past rows the filters drop (pgvector 0.8).
  perform set_config('hnsw.iterative_scan', 'relaxed_order', true);

  return query
  with vis as not materialized (
    select t.id, t.title, t.category, t.description, t.created_at
      from tasks t
     where t.status = 'OPEN'
       and t.kind::text = p_kind
       and (t.hunt_until is null or t.hunt_until > now())
       and (p_viewer is null or t.poster_id <> p_viewer)
       -- The same two rules the tasks row rules apply (this runs as its owner, so it must say them itself):
       -- posts staff have hidden, and posts by someone who blocked the searcher or whom they blocked.
       and not private.task_is_hidden(t.id)
       and t.poster_id <> all ((select private.suspended_person_ids())::uuid[]) -- 407
       and (p_viewer is null or not private.blocked_between(p_viewer, t.poster_id))
       and (p_pillar is null or t.pillar::text = p_pillar)
       and (p_min_minor is null or t.benchmark_minor >= p_min_minor)
       and (p_max_minor is null or t.benchmark_minor <= p_max_minor)
       and (p_min_lat is null or (t.loc_lat between p_min_lat and p_max_lat
            and (p_min_lng is null or t.loc_lng between p_min_lng and p_max_lng)))
  ),
  lex_c as (
    select v.id from vis v
     where q_all is not null and task_search_doc(v.title, v.category, v.description) @@ q_all
     limit 400
  ),
  tri_c as (
    select v.id from vis v
     where v_raw is not null and v_raw <% v.title
     limit 100
  ),
  sem_c as (
    select e.task_id as id
      from task_embeddings e
      join vis v on v.id = e.task_id
     where v_emb is not null
     order by e.embedding <=> v_emb
     limit 150
  ),
  cand as (
    select c.id from lex_c c union select c.id from tri_c c union select c.id from sem_c c
  ),
  scored as (
    select v.id,
           -- Normalised to 0-1 (rank / (rank + 1)); the searcher's own words count about twice the words they stand for.
           (0.65 * case when q_words is not null then ts_rank_cd(task_search_doc(v.title, v.category, v.description), q_words, 32) else 0 end
            + 0.35 * case when q_exp is not null then ts_rank_cd(task_search_doc(v.title, v.category, v.description), q_exp, 32) else 0 end)::real as lex,
           (case when v_emb is not null and e.source_hash = task_search_hash(v.title, v.category, v.description)
                 then 1 - (e.embedding <=> v_emb) else null end)::real as sem,
           (case when v_raw is not null then word_similarity(v_raw, lower(v.title)) else 0 end)::real as tri,
           exp(-extract(epoch from (now() - v.created_at)) / 86400.0 / 14.0)::real as fresh
      from cand c
      join vis v on v.id = c.id
      left join task_embeddings e on e.task_id = v.id
  ),
  kept as (
    select s.*, max(s.lex) over () as lex_max
      from scored s
     where s.lex > 0 or s.tri >= 0.5 or coalesce(s.sem, 0) >= v_min
  )
  select k.id,
         (0.50 * greatest(0, least(1, (coalesce(k.sem, 0) - v_min) / greatest(1 - v_min, 0.01)))
          + 0.30 * case when k.lex_max > 0 then k.lex / k.lex_max else 0 end
          + 0.10 * k.tri
          + 0.10 * k.fresh)::real as score,
         k.lex, k.sem, k.tri
    from kept k
   order by 2 desc
   limit v_limit;
end;
$$;

create or replace function private.promo_candidates(p_viewer uuid, p_kind text, p_lat double precision,
  p_lng double precision, p_radius_km numeric, p_task_ids uuid[])
returns table(promotion_id uuid, task_id uuid, poster_id uuid, km numeric)
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
#variable_conflict use_column
begin
  return query
  select p.id, p.task_id, t.poster_id,
         case when t.loc_lat is null or p_lat is null or p_lng is null then null
              else round(private.hunt_km(p_lat, p_lng, t.loc_lat, t.loc_lng)::numeric, 1) end
    from public.task_promotions p
    join public.tasks t on t.id = p.task_id
   where p_kind in ('request', 'service')
     and t.kind::text = p_kind
     and p.status = 'active' and p.starts_at <= now()
     and p.amount_minor - p.spent_minor >= greatest(private.promo_cfg('floor_minor', 20)::bigint, 1)   -- money for one more show
     and now() < private.promo_last_end(p)
     and t.status::text = 'OPEN'
     and (t.hunt_until is null or t.hunt_until > now())   -- 337: an ended Hunt takes no finds
     and t.poster_id is distinct from p_viewer
     and p.user_id is distinct from p_viewer
     and not private.blocked_between(p_viewer, t.poster_id)
     and t.poster_id <> all ((select private.suspended_person_ids())::uuid[]) -- 407
     and (p_task_ids is null or t.id = any (p_task_ids))
     and (t.loc_lat is null
          or (p_lat is not null and p_lng is not null
              and private.hunt_km(p_lat, p_lng, t.loc_lat, t.loc_lng) <= least(greatest(coalesce(p_radius_km, 10), 1), 100)))
   order by p.starts_at
   limit 200;
end;
$$;

create or replace function private.promo_alert(p_promotion_id uuid)
returns integer
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $fn$
declare
  v_promo public.task_promotions;
  v_task  public.tasks;
  v_hour  integer := extract(hour from now() at time zone 'Asia/Kolkata')::integer;
  v_day   timestamptz := private.promo_day_start();
  v_n     integer := 0;
  r       record;
begin
  select * into v_promo from public.task_promotions where id = p_promotion_id for update;
  if not found or v_promo.alerted_at is not null or v_promo.status <> 'active' or v_promo.ends_at <= now() then
    return 0;
  end if;
  select * into v_task from public.tasks where id = v_promo.task_id;
  if v_task.kind::text <> 'request' or v_task.loc_lat is null or v_task.status::text <> 'OPEN' then
    update public.task_promotions set alerted_at = now(), updated_at = now() where id = v_promo.id;
    return 0;
  end if;
  -- 407: no alerts about a suspended person's post. alerted_at stays empty, so they can go out if it is lifted in time.
  if v_task.poster_id = any (private.suspended_person_ids()) then
    return 0;
  end if;
  if v_hour >= 21 or v_hour < 8 then
    return 0;
  end if;

  for r in
    select pr.id, round(private.hunt_km(v_task.loc_lat, v_task.loc_lng, pr.loc_lat, pr.loc_lng)::numeric, 1) as km
      from public.profiles pr
     where pr.id <> v_task.poster_id
       and pr.deleted_at is null
       and pr.intent in ('earn', 'both')
       and pr.last_seen_at > now() - interval '7 days'
       and private.hunt_km(v_task.loc_lat, v_task.loc_lng, pr.loc_lat, pr.loc_lng) <= private.promo_cfg('alert_radius_km', 10)
       and not exists (select 1 from public.promo_alert_optout o where o.user_id = pr.id)
       and not private.blocked_between(pr.id, v_task.poster_id)
       and (select count(*) from public.notifications n
             where n.user_id = pr.id and n.kind = 'promoted_task' and n.created_at >= v_day)
           < private.promo_cfg('alert_per_person_day', 3)
     order by 2, pr.last_seen_at desc
     limit private.promo_cfg('alert_max', 30)::integer
  loop
    perform private.notify(r.id, 'promoted_task',
      'Promoted task ' || r.km || ' km from you',
      left(v_task.title, 80) || ' · ₹' || (v_task.benchmark_minor / 100), v_task.id);
    v_n := v_n + 1;
  end loop;

  update public.task_promotions set alerted_at = now(), alerted_count = v_n, updated_at = now()
   where id = v_promo.id;
  return v_n;
end;
$fn$;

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
  v_emergency boolean;
  r       record;
begin
  v_quiet := private.task_alerts_quiet_now();
  select * into v_task from public.tasks where id = p_task;
  if not found or v_task.kind <> 'request' then
    return v_ids;
  end if;
  select state, emergency into v_state, v_emergency from private.task_alert_tasks where task_id = p_task for update;
  v_emergency := coalesce(v_emergency, false) or v_task.flag::text = 'emergency';

  if v_task.status::text <> 'OPEN' then
    if v_state = 'waiting' then
      update private.task_alert_tasks set state = 'closed', decided_at = now() where task_id = p_task;
    end if;
    return v_ids;
  end if;

  -- 407: no alerts about a suspended person's post. Its state is left alone, so a waiting one can still go out.
  if v_task.poster_id = any (private.suspended_person_ids()) then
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
    -- 333: an emergency is never in the fair-test group.
    if not v_emergency and random() * 100 < least(greatest(private.setting_num('task_alerts_holdback_pct', 10), 0), 50) then
      insert into private.task_alert_tasks (task_id, posted_at, state) values (p_task, v_task.created_at, 'held_back');
      return v_ids;
    end if;
    insert into private.task_alert_tasks (task_id, posted_at, state, emergency)
    values (p_task, v_task.created_at, case when v_quiet then 'waiting' else 'none' end, v_emergency);
    if v_quiet and not v_emergency then  -- 333: an emergency goes out now, to people who are awake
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
    -- 333: an emergency whose time has passed is not news in the morning.
    if v_emergency and (v_task.due_lapsed_at is not null
                        or coalesce(v_task.due_at, v_task.created_at + interval '2 hours') <= now()) then
      update private.task_alert_tasks set state = 'closed', decided_at = now() where task_id = p_task;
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
            case when v_task.flag::text = 'emergency' then
                   case when r.km is null then 'Emergency: online task' else 'Emergency near you' end
                 when r.km is null then 'New online task for you' else 'New task near you' end,
            '"' || v_title || '"' || v_where
              || case when v_task.flag::text = 'emergency' then '. They need help now. Open it to send your offer.'
                      else '. Open it to send your offer.' end,
            p_task)
    returning id into v_id;
    insert into private.task_alert_log (task_id, user_id, notification_id)
    values (p_task, r.user_id, v_id)
    on conflict (task_id, user_id) do nothing;
    v_ids := v_ids || v_id;
  end loop;

  update private.task_alert_tasks
     -- 333: an emergency nobody was awake for stays waiting; the morning sends it only if its time has not passed.
     set state = case when cardinality(v_ids) > 0 then 'sent' when v_quiet then 'waiting' else 'none' end,
         alerted = cardinality(v_ids),
         decided_at = now()
   where task_id = p_task;
  return v_ids;
end;
$fn$;

create or replace function private.can_read_task_media(p_name text, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_name like 'media:%' then
      exists (
        select 1 from public.media m
         where 'media:' || m.id::text = p_name
           and (
             (m.owner = p_uid and m.status in ('pending', 'attached'))
             or (m.status <> 'deleted' and private.is_admin())
             or (
               m.status = 'attached'
               and (
                 exists (select 1 from public.profiles p where p.avatar_url = p_name and p.id = m.owner)
                 or exists (
                   select 1 from public.tasks t
                    where t.media_path = p_name
                      and t.poster_id = m.owner
                      and ( (t.status = 'OPEN' and t.poster_id <> all ((select private.suspended_person_ids())::uuid[])) -- 407
                            or t.poster_id = p_uid
                            or private.user_bid_on_task(t.id, p_uid)
                            or private.user_assigned_task(t.id, p_uid) )
                 )
                 or exists (
                   select 1 from public.task_proofs tp
                     join public.tasks t on t.id = tp.task_id
                    where tp.files @> jsonb_build_array(jsonb_build_object('path', p_name))
                      and tp.worker_id = m.owner
                      and ( tp.worker_id = p_uid or t.poster_id = p_uid )
                 )
                 or exists (
                   select 1 from public.task_proofs tp
                     join public.tasks t on t.id = tp.task_id
                     join public.profiles w on w.id = tp.worker_id and w.deleted_at is null
                    where t.photos_public and t.status in ('COMPLETED', 'AUTO_COMPLETED')
                      and tp.worker_id = m.owner
                      and not private.task_is_hidden(t.id)
                      and ( tp.files @> jsonb_build_array(jsonb_build_object('path', p_name, 'label', 'before'))
                            or tp.files @> jsonb_build_array(jsonb_build_object('path', p_name, 'label', 'after')) )
                 )
                 or exists (
                   select 1 from public.messages ms
                    where left(ms.body, 60) = left('::media::' || p_name, 60)
                      and ms.body = '::media::' || p_name
                      and ms.sender_id = m.owner
                      and private.can_use_task_thread(ms.task_id, p_uid)
                 )
                 or (
                   p_uid is not null
                   and exists (
                     select 1 from public.feedback_posts fp
                      where fp.attachments @> jsonb_build_array(jsonb_build_object('path', p_name))
                        and fp.author_id = m.owner
                        and fp.hidden_at is null
                   )
                 )
                 or (
                   p_uid is not null
                   and exists (
                     select 1 from public.support_messages sm
                       join public.support_tickets st on st.id = sm.ticket_id
                      where sm.attachments @> array[p_name]
                        and cardinality(sm.attachments) > 0
                        and sm.sender_id = m.owner
                        and not sm.internal
                        and st.user_id = p_uid
                   )
                 )
               )
             )
           )
      )
    else
      -- A plain path is only ever shared from its owner's own folder.
      position('..' in p_name) = 0
      and (
        exists (select 1 from public.profiles p
                 where p.avatar_url = p_name and p_name like p.id::text || '/%')
        or exists (
          select 1 from public.tasks t
           where t.media_path = p_name
             and p_name like t.poster_id::text || '/%'
             and ( (t.status = 'OPEN' and t.poster_id <> all ((select private.suspended_person_ids())::uuid[])) -- 407
                   or t.poster_id = p_uid
                   or private.is_admin()
                   or private.user_bid_on_task(t.id, p_uid)
                   or private.user_assigned_task(t.id, p_uid) )
        )
        or exists (
          select 1 from public.task_proofs tp
            join public.tasks t on t.id = tp.task_id
           where tp.files @> jsonb_build_array(jsonb_build_object('path', p_name))
             and p_name like tp.worker_id::text || '/%'
             and ( tp.worker_id = p_uid or t.poster_id = p_uid or private.is_admin() )
        )
        or exists (
          select 1 from public.task_proofs tp
            join public.tasks t on t.id = tp.task_id
            join public.profiles w on w.id = tp.worker_id and w.deleted_at is null
           where t.photos_public and t.status in ('COMPLETED', 'AUTO_COMPLETED')
             and p_name like tp.worker_id::text || '/%'
             and not private.task_is_hidden(t.id)
             and ( tp.files @> jsonb_build_array(jsonb_build_object('path', p_name, 'label', 'before'))
                   or tp.files @> jsonb_build_array(jsonb_build_object('path', p_name, 'label', 'after')) )
        )
        or exists (
          select 1 from public.messages ms
           where left(ms.body, 60) = left('::media::' || p_name, 60)
             and ms.body = '::media::' || p_name
             and p_name like ms.sender_id::text || '/%'
             and private.can_use_task_thread(ms.task_id, p_uid)
        )
        or (
          p_uid is not null
          and exists (
            select 1 from public.feedback_posts fp
             where fp.attachments @> jsonb_build_array(jsonb_build_object('path', p_name))
               and p_name like fp.author_id::text || '/%'
               and fp.hidden_at is null
          )
        )
        or (
          p_uid is not null
          and exists (
            select 1 from public.support_messages sm
              join public.support_tickets st on st.id = sm.ticket_id
             where sm.attachments @> array[p_name]
               and cardinality(sm.attachments) > 0
               and p_name like sm.sender_id::text || '/%'
               and ( (not sm.internal and st.user_id = p_uid) or private.is_admin() )
          )
        )
      )
  end;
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
     and t.poster_id <> all ((select private.suspended_person_ids())::uuid[]) -- 407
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
     and t.poster_id <> all ((select private.suspended_person_ids())::uuid[]) -- 407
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

create or replace function private.platform_highlights_live()
returns jsonb language sql stable security definer set search_path to 'public', 'pg_temp'
as $$
  select jsonb_build_object(
    'activeNow',      (select count(*) from private.user_presence where last_seen_at > now() - interval '15 minutes'),
    'activeToday',    (select count(*) from private.user_presence where last_seen_at > now() - interval '24 hours'),
    'openTasks',      (select count(*) from public.tasks t
                        where t.status = 'OPEN'
                          and t.kind = 'request'
                          and t.poster_id <> all ((select private.suspended_person_ids())::uuid[]) -- 407
                          and not exists (select 1 from public.content_hidden m where m.task_id = t.id)
                          and not exists (select 1 from public.profiles p
                                           where p.id = t.poster_id and p.deleted_at is not null)),
    'completedToday', (select count(*) from public.tasks
                        where status in ('COMPLETED', 'AUTO_COMPLETED')
                          and coalesce(completed_at, updated_at) > now() - interval '24 hours'),
    'liveWorkers',    (select count(*) from public.profiles where live_until > now())
  )
$$;
