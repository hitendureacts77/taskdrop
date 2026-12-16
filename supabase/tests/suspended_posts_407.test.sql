-- Migration 407 (hole H64, second half): the open posts of a suspended person, for signed-in people.
--
--   1. A stranger loses them everywhere: the lists and the task page (the tasks read rule), search, offer board,
--      questions, photo, crew, Hunt, promoted posts, and the open-task counts. Someone else's posts stay.
--   2. People already part of one keep it: the person who posted it, staff, a worker with an offer on it, and a
--      worker hired on it. A hired worker can still chat and report a problem; an offer can still be taken back.
--   3. The server refuses a new offer, an instant hire, a question and a Hunt find on them, in plain words.
--   4. A waiting alert is not sent, and is not thrown away.
--   5. Lifting the suspension brings all of it back.
--   6. The read rule works out the new list once per query, not once per row, and the list of people stays closed.
--
-- One transaction, rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/suspended_posts_407.test.sql

begin;

-- psql is postgres, which private.is_admin() treats as an admin: the real rule (user_roles) stands in here.
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = 'public' as
$$ select coalesce(private.has_role(auth.uid(), 'admin'), false) $$;
-- Alerts as in the daytime, with the switch on, whatever the clock says.
create or replace function private.task_alerts_quiet_now() returns boolean language sql stable as $$ select false $$;
create or replace function private.task_alerts_switch_on() returns boolean language sql stable as $$ select true $$;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_owner() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end;
$$;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'susp407+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, p_name) on conflict (id) do update set display_name = p_name;
  update public.profiles set onboarded_at = now() where id = v_user;
  insert into public.age_checks (user_id, birth_date, min_age, passed) values (v_user, '1990-01-01', 18, true);
  return v_user;
end;
$$;

-- Every open post one person has, by name.
create temp table posts (who uuid, name text, id uuid, crew uuid, primary key (who, name)) on commit drop;
grant select on posts to authenticated;

create or replace function pg_temp.post_all(p_who uuid) returns void
language plpgsql as $$
declare
  v_id uuid;
  v_crew uuid := gen_random_uuid();
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, loc_lat, loc_lng, media_path)
  values (p_who, 'services', 'Zebrafix the gate', 100000, 240, 12.93, 77.61, p_who || '/tasks/gate.jpg') returning id into v_id;
  insert into posts values (p_who, 'open', v_id);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, kind)
  values (p_who, 'services', 'Zebrafix service', 100000, 240, 'service') returning id into v_id;
  insert into posts values (p_who, 'service', v_id);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, assignment_mode)
  values (p_who, 'services', 'Instant hire', 100000, 240, 'auto') returning id into v_id;
  insert into posts values (p_who, 'auto', v_id);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, crew_id, crew_slot, crew_size)
  values (p_who, 'services', 'Two people', 100000, 240, v_crew, 1, 2) returning id into v_id;
  insert into posts values (p_who, 'crew1', v_id, v_crew);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, crew_id, crew_slot, crew_size)
  values (p_who, 'services', 'Two people', 100000, 240, v_crew, 2, 2) returning id into v_id;
  insert into posts values (p_who, 'crew2', v_id, v_crew);
  perform pg_temp.become(p_who);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, loc_lat, loc_lng, hunt_window, hunt_needs)
  values (p_who, 'local_intel', 'Find a lamp', 20000, 120, 12.93, 77.61, '2h', array['place']) returning id into v_id;
  perform pg_temp.as_owner();
  insert into posts values (p_who, 'hunt', v_id);
  -- A task somebody is already working on.
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (p_who, 'services', 'Work under way', 100000, 240) returning id into v_id;
  insert into posts values (p_who, 'started', v_id);
  insert into public.task_promotions (task_id, user_id, amount_minor, days, status, starts_at, ends_at, audience)
  select p.id, p_who, 100000, 1, 'active', now() - interval '1 hour', now() + interval '1 day', 'city'
    from posts p where p.who = p_who and p.name = 'open';
end;
$$;

-- What p_viewer sees of p_who's open posts, one word per way in.
create or replace function pg_temp.sees(p_viewer uuid, p_who uuid) returns text
language plpgsql as $$
declare
  v_open uuid; v_hunt uuid; v_crew uuid; v_ids uuid[]; v_out text := ''; v_list text; v_crew_ok boolean := true;
begin
  select id into v_open from posts where who = p_who and name = 'open';
  select id into v_hunt from posts where who = p_who and name = 'hunt';
  select crew into v_crew from posts where who = p_who and name = 'crew1';
  select array_agg(id) into v_ids from posts where who = p_who and name <> 'started';

  perform pg_temp.become(p_viewer);
  select count(*)::text into v_list from public.tasks t where t.id = any (v_ids);
  v_out := 'rows' || v_list;
  if exists (select 1 from public.search_posts('request', array['zebrafix'], null, 'zebrafix the gate') s where s.id = v_open) then v_out := v_out || ',search'; end if;
  if (public.task_offer_board(v_open) ->> 'total')::int > 0 then v_out := v_out || ',offers'; end if;
  if jsonb_array_length(public.task_questions_list(v_open)) > 0 then v_out := v_out || ',questions'; end if;
  if exists (select 1 from public.hunt_counts(array[v_hunt])) then v_out := v_out || ',hunt'; end if;
  begin
    perform * from public.crew_overview(v_crew);
  exception when others then
    if sqlerrm <> 'This crew is not available' then raise; end if;
    v_crew_ok := false;
  end;
  if v_crew_ok then v_out := v_out || ',crew'; end if;
  perform pg_temp.as_owner();

  if private.can_read_task_media(p_who || '/tasks/gate.jpg', p_viewer) then v_out := v_out || ',photo'; end if;
  if exists (select 1 from private.promo_candidates(p_viewer, 'request', 12.93, 77.61, 10, null) c where c.task_id = v_open) then v_out := v_out || ',promoted'; end if;
  return v_out;
end;
$$;

-- The message a statement is refused with, run as p_user; null when it went through.
create or replace function pg_temp.refusal(p_user uuid, p_sql text) returns text
language plpgsql as $$
declare v_msg text;
begin
  perform pg_temp.become(p_user);
  begin
    execute p_sql;
  exception when others then
    v_msg := sqlerrm;
  end;
  perform pg_temp.as_owner();
  return v_msg;
end;
$$;

create or replace function pg_temp.same(p_what text, p_got text, p_want text) returns void
language plpgsql as $$
begin
  if p_got is distinct from p_want then
    raise exception 'FAIL: H64 %: got "%", expected "%"', p_what, coalesce(p_got, 'null'), coalesce(p_want, 'null');
  end if;
end;
$$;

do $$
declare
  v_bad      uuid := pg_temp.make_user('Susp Customer');
  v_good     uuid := pg_temp.make_user('Fine Customer');
  v_stranger uuid := pg_temp.make_user('Stranger');
  v_bidder   uuid := pg_temp.make_user('Bidder');
  v_hired    uuid := pg_temp.make_user('Hired Worker');
  v_staff    uuid := pg_temp.make_user('Staff');
  v_who      uuid;
  v_t        uuid;
  v_bid      uuid;
  v_all      text := 'rows6,search,offers,questions,hunt,crew,photo,promoted';
  v_open     uuid; v_auto uuid; v_hunt uuid; v_started uuid; v_service uuid;
  v_count    bigint;
  v_live     bigint;
  v_state    text;
  v_qual     text;
begin
  insert into public.user_roles (user_id, role) values (v_staff, 'admin');
  foreach v_who in array array[v_bad, v_good] loop
    perform pg_temp.post_all(v_who);
    select id into v_t from posts where who = v_who and name = 'open';
    insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_t, v_bidder, 90000, 120);
    insert into public.task_questions (task_id, asker_id, body) values (v_t, v_bidder, 'What time suits you?');
    select id into v_t from posts where who = v_who and name = 'started';
    insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_t, v_hired, 90000, 120) returning id into v_bid;
    insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, status) values (v_t, v_bid, v_hired, 92700, 'started');
    update public.tasks set status = 'WORK_DONE', work_done_at = now(), locked_bid_id = v_bid, locked_minor = 90000 where id = v_t;
  end loop;
  select id into v_open from posts where who = v_bad and name = 'open';
  select id into v_auto from posts where who = v_bad and name = 'auto';
  select id into v_hunt from posts where who = v_bad and name = 'hunt';
  select id into v_started from posts where who = v_bad and name = 'started';
  select id into v_service from posts where who = v_bad and name = 'service';

  perform pg_temp.same('before, a stranger sees everything', pg_temp.sees(v_stranger, v_bad), v_all);
  v_count := (private.platform_highlights_live() ->> 'openTasks')::bigint;
  perform pg_temp.become(v_stranger);
  v_live := (public.live_counts(12.93, 77.61) ->> 'openTasks')::bigint;
  perform pg_temp.as_owner();

  insert into public.user_suspensions (user_id, reason) values (v_bad, 'test');

  -- 1. Gone for a stranger; nothing else is.
  perform pg_temp.same('a stranger still sees a suspended person''s posts', pg_temp.sees(v_stranger, v_bad), 'rows0');
  perform pg_temp.same('a stranger lost someone else''s posts', pg_temp.sees(v_stranger, v_good), v_all);
  perform pg_temp.same('the open-task number (5 open requests fewer)',
    (v_count - (private.platform_highlights_live() ->> 'openTasks')::bigint)::text, '5');
  perform pg_temp.become(v_stranger);
  v_live := v_live - coalesce((public.live_counts(12.93, 77.61) ->> 'openTasks')::bigint, 0);
  perform pg_temp.as_owner();
  perform pg_temp.same('the open tasks near you (5 open requests fewer)', v_live::text, '5');

  -- 2. People who are part of one.
  perform pg_temp.become(v_bad);
  select count(*) into v_count from public.tasks t join posts p on p.id = t.id where p.who = v_bad;
  perform pg_temp.as_owner();
  perform pg_temp.same('the suspended person''s own posts', v_count::text, '7');
  perform pg_temp.become(v_staff);
  select count(*) into v_count from public.tasks t join posts p on p.id = t.id where p.who = v_bad;
  perform pg_temp.as_owner();
  perform pg_temp.same('what staff see', v_count::text, '7');
  -- The bidder: the one task they offered on, and nothing else of that person.
  perform pg_temp.become(v_bidder);
  select string_agg(p.name, ',' order by p.name) into v_state from public.tasks t join posts p on p.id = t.id where p.who = v_bad;
  perform pg_temp.same('the bidder''s own offer is on the board', public.task_offer_board(v_open) ->> 'total', '1');
  perform pg_temp.as_owner();
  perform pg_temp.same('what a worker with an offer sees', v_state, 'open');
  perform pg_temp.same('a worker with an offer sees the photo',
    private.can_read_task_media(v_bad || '/tasks/gate.jpg', v_bidder)::text, 'true');
  perform pg_temp.become(v_hired);
  select string_agg(p.name, ',' order by p.name) into v_state from public.tasks t join posts p on p.id = t.id where p.who = v_bad;
  perform pg_temp.as_owner();
  perform pg_temp.same('what a hired worker sees', v_state, 'started');
  perform pg_temp.same('a hired worker writes in the chat', pg_temp.refusal(v_hired,
    format('insert into public.messages (task_id, sender_id, body) values (%L, %L, %L)', v_started, v_hired, 'The work is done')), null);
  perform pg_temp.same('a hired worker reports a problem', pg_temp.refusal(v_hired,
    format('select public.open_dispute(%L, %L)', v_started, 'No answer from the customer')), null);

  -- 3. Refused in plain words.
  perform pg_temp.same('a new offer', pg_temp.refusal(v_stranger,
    format('insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (%L, %L, 90000, 120)', v_open, v_stranger)),
    'This task is no longer taking offers');
  perform pg_temp.same('an instant hire', pg_temp.refusal(v_stranger,
    format('insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (%L, %L, 90000, 120)', v_auto, v_stranger)),
    'This task is no longer taking offers');
  if exists (select 1 from public.assignments where task_id = v_auto) then raise exception 'FAIL: H64 an instant hire was made'; end if;
  perform pg_temp.same('a question', pg_temp.refusal(v_stranger,
    format('select public.task_question_ask(%L, %L)', v_open, 'Is the gate made of wood?')), 'This task is no longer taking offers');
  perform pg_temp.same('a Hunt look', pg_temp.refusal(v_stranger, format('select public.hunt_look(%L)', v_hunt)), 'This Hunt is closed');
  perform pg_temp.same('a Hunt find', pg_temp.refusal(v_stranger,
    format('select public.hunt_send_find(%L, null, %L, null, null, null, null)', v_hunt, 'Lamp Street')), 'This Hunt is closed');
  perform pg_temp.same('an offer on someone else''s task', pg_temp.refusal(v_stranger,
    format('insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (%L, %L, 90000, 120)',
           (select id from posts where who = v_good and name = 'open'), v_stranger)), null);

  -- 4. Alerts.
  insert into private.task_alert_tasks (task_id, posted_at, state) values (v_open, now(), 'waiting')
  on conflict (task_id) do update set state = 'waiting';
  perform private.task_alerts_run(v_open);
  select state into v_state from private.task_alert_tasks where task_id = v_open;
  perform pg_temp.same('a waiting alert', v_state, 'waiting');

  -- 5. Lifted.
  update public.user_suspensions set lifted_at = now() where user_id = v_bad;
  perform pg_temp.same('after lifting, a stranger sees everything', pg_temp.sees(v_stranger, v_bad), v_all);
  perform private.task_alerts_run(v_open);
  select state into v_state from private.task_alert_tasks where task_id = v_open;
  if v_state = 'waiting' then raise exception 'FAIL: H64 the waiting alert was not decided after lifting'; end if;
  perform pg_temp.same('a new offer after lifting', pg_temp.refusal(v_stranger,
    format('insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (%L, %L, 90000, 120)', v_open, v_stranger)), null);

  -- 6. Shape and grants.
  select pg_get_expr(polqual, polrelid) into v_qual from pg_policy
   where polrelid = 'public.tasks'::regclass and polname = 'tasks_read';
  if v_qual !~ 'SELECT private\.paused_task_ids\(\)' or v_qual ~ '(?<!SELECT )private\.paused_task_ids\(\)' then
    raise exception 'FAIL: H64 tasks_read must ask for the paused posts once per query: %', v_qual;
  end if;
  if has_function_privilege('anon', 'private.paused_task_ids()', 'EXECUTE')
     or has_function_privilege('authenticated', 'private.suspended_person_ids()', 'EXECUTE')
     or has_function_privilege('authenticated', 'private.post_paused_for(uuid, uuid, uuid)', 'EXECUTE') then
    raise exception 'FAIL: H64 a helper can be asked directly';
  end if;
end;
$$;

-- The plan of the list read, with many tasks: the paused posts are an InitPlan (worked out once), and the newest-first
-- list keeps its index. Printed, so a change of plan shows in the test output.
do $$
declare
  v_user uuid := pg_temp.make_user('Plan Reader');
  v_many uuid := pg_temp.make_user('Plan Poster');
  v_line text;
  v_plan text := '';
begin
  alter table public.tasks disable trigger user;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, created_at)
  select v_many, 'services', 'Plan ' || n, 100000, 240, now() - n * interval '1 minute' from generate_series(1, 3000) n;
  alter table public.tasks enable trigger user;
  insert into public.user_suspensions (user_id, reason) values (pg_temp.make_user('Plan Suspended'), 'test');
  analyze public.tasks;
  perform pg_temp.become(v_user);
  for v_line in execute 'explain (analyze, costs off, timing off) select id, title from public.tasks
      where status = ''OPEN'' and kind = ''request'' and poster_id <> ' || quote_literal(v_user) || ' order by created_at desc limit 30' loop
    v_plan := v_plan || v_line || E'\n';
  end loop;
  perform pg_temp.as_owner();
  raise notice '%', v_plan;
  if v_plan ~ 'SubPlan' then raise exception 'FAIL: H64 the list read runs a check once per row: %', v_plan; end if;
  raise notice 'suspended_posts_407: ok';
end;
$$;

rollback;
