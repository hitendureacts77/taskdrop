-- Migration 409 (hole H64, last part): a suspended person's profile, for signed-in people.
--
--   1. A stranger loses it everywhere: the profile, the helper lists (the same read rule), the card on a task, the
--      reviews about them, their numbers, their before-and-after photos and their spot on the map. Nobody else's goes.
--   2. Kept: the person themselves, staff, and everyone who shares work with them, in both directions: an offer, a
--      hire (also one that is over), a Hunt find, a place in the same crew.
--   3. Their username still reads as taken.
--   4. Lifting the suspension brings all of it back.
--   5. The read rules work the list out once per query, and the list of suspended people itself stays closed.
--
-- One transaction, rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/suspended_profiles_409.test.sql

begin;

-- psql is postgres, which private.is_admin() treats as an admin: the real rule (user_roles) stands in here.
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = 'public' as
$$ select coalesce(private.has_role(auth.uid(), 'admin'), false) $$;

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
          'susp409+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, p_name) on conflict (id) do update set display_name = p_name;
  update public.profiles set onboarded_at = now(), username = 'u_' || translate(left(replace(v_user::text, '-', ''), 12), '0123456789', 'ghijklmnop') where id = v_user;
  insert into public.age_checks (user_id, birth_date, min_age, passed) values (v_user, '1990-01-01', 18, true);
  return v_user;
end;
$$;

create or replace function pg_temp.post(p_who uuid, p_title text) returns uuid
language plpgsql as $$
declare v_id uuid;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (p_who, 'services', p_title, 100000, 240) returning id into v_id;
  return v_id;
end;
$$;

create or replace function pg_temp.offer(p_task uuid, p_worker uuid) returns uuid
language plpgsql as $$
declare v_id uuid;
begin
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (p_task, p_worker, 90000, 120) returning id into v_id;
  return v_id;
end;
$$;

-- A finished job with before-and-after photos anyone may see, and a review about the worker.
create or replace function pg_temp.finished(p_poster uuid, p_worker uuid) returns uuid
language plpgsql as $$
declare v_task uuid := pg_temp.post(p_poster, 'Finished job'); v_bid uuid := pg_temp.offer(v_task, p_worker);
begin
  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, status) values (v_task, v_bid, p_worker, 92700, 'released');
  insert into public.task_proofs (task_id, worker_id, summary, files) values (v_task, p_worker, 'Finished the work as agreed', '[]'::jsonb);
  update public.tasks set status = 'COMPLETED', completed_at = now(), locked_bid_id = v_bid, locked_minor = 90000,
         want_photos = true, photos_public = true
   where id = v_task;
  insert into public.reviews (task_id, author_id, subject_id, about_role, rating, comment)
  values (v_task, p_poster, p_worker, 'worker', 5, 'Good work');
  return v_task;
end;
$$;

-- What p_viewer sees of p_who, one word per way in.
create or replace function pg_temp.sees(p_viewer uuid, p_who uuid, p_task uuid) returns text
language plpgsql as $$
declare v_out text := ''; v_first text;
begin
  select split_part(display_name, ' ', 1) into v_first from public.profiles where id = p_who;
  perform pg_temp.become(p_viewer);
  if exists (select 1 from public.profiles p where p.id = p_who) then v_out := v_out || 'profile'; end if;
  if jsonb_path_exists(public.task_people(array[p_task], false), '$[*] ? (@.id == $x)', jsonb_build_object('x', p_who)) then v_out := v_out || ',card'; end if;
  if exists (select 1 from public.reviews r where r.subject_id = p_who) then v_out := v_out || ',reviews'; end if;
  if (public.public_profile_stats(p_who) ->> 'jobsDone')::int > 0 then v_out := v_out || ',numbers'; end if;
  if exists (select 1 from public.worker_proof_photos(p_who)) then v_out := v_out || ',photos'; end if;
  if exists (select 1 from public.map_people_around(12.93, 77.61, 5) m where m.display_name like v_first || '%') then v_out := v_out || ',map'; end if;
  perform pg_temp.as_owner();
  return v_out;
end;
$$;

create or replace function pg_temp.profile_of(p_viewer uuid, p_who uuid) returns boolean
language plpgsql as $$
declare v_ok boolean;
begin
  perform pg_temp.become(p_viewer);
  v_ok := exists (select 1 from public.profiles p where p.id = p_who);
  perform pg_temp.as_owner();
  return v_ok;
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
  v_bad      uuid := pg_temp.make_user('Suspendeda Person');
  v_good     uuid := pg_temp.make_user('Fineperson Person');
  v_stranger uuid := pg_temp.make_user('Stranger');
  v_staff    uuid := pg_temp.make_user('Staff');
  v_old      uuid := pg_temp.make_user('Old Customer');
  v_bidder   uuid := pg_temp.make_user('Bidder');
  v_asked    uuid := pg_temp.make_user('Offer Receiver');
  v_hired    uuid := pg_temp.make_user('Hired Worker');
  v_finder   uuid := pg_temp.make_user('Finder');
  v_hunter   uuid := pg_temp.make_user('Hunt Poster');
  v_mate     uuid := pg_temp.make_user('Crew Mate');
  v_boss     uuid := pg_temp.make_user('Crew Customer');
  v_crew     uuid := gen_random_uuid();
  v_all      text := 'profile,card,reviews,numbers,photos,map';
  v_who      uuid;
  v_bad_task uuid; v_good_task uuid; v_t uuid; v_b uuid;
  v_name     text;
  r          record;
begin
  insert into public.user_roles (user_id, role) values (v_staff, 'admin');
  foreach v_who in array array[v_bad, v_good] loop
    perform pg_temp.finished(v_old, v_who);
    insert into public.map_sharing (user_id, share_live, notice_version, consented_at, audience) values (v_who, true, 'test', now(), 'everyone');
    insert into public.map_spots (user_id, cell_lat, cell_lng, expires_at) values (v_who, 12.93, 77.61, now() + interval '10 minutes');
  end loop;
  -- A hire that is under way: not open, so the card is asked for by the hired worker.
  v_bad_task := pg_temp.post(v_bad, 'Posted by the person');
  v_good_task := pg_temp.post(v_good, 'Posted by someone else');
  perform pg_temp.offer(v_bad_task, v_bidder);
  perform pg_temp.offer(pg_temp.post(v_asked, 'Offer from the person'), v_bad);
  v_t := pg_temp.post(v_bad, 'Hired work');
  v_b := pg_temp.offer(v_t, v_hired);
  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, status) values (v_t, v_b, v_hired, 92700, 'started');
  update public.tasks set status = 'WORK_DONE', work_done_at = now(), locked_bid_id = v_b, locked_minor = 90000 where id = v_t;
  -- Hunts: a find on theirs, and theirs on someone's.
  for r in select * from (values (v_bad, v_finder), (v_hunter, v_bad)) x(poster, finder) loop
    perform pg_temp.become(r.poster);
    insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, loc_lat, loc_lng, hunt_window, hunt_needs)
    values (r.poster, 'local_intel', 'Find a lamp', 20000, 120, 12.93, 77.61, '2h', array['place']) returning id into v_t;
    perform pg_temp.as_owner();
    insert into public.hunt_finds (task_id, finder_id, place_name) values (v_t, r.finder, 'Lamp Street');
  end loop;
  -- A crew of two: the suspended person and a mate, posted by a third person.
  for r in select * from (values (1, v_bad), (2, v_mate)) x(slot, worker) loop
    insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, crew_id, crew_slot, crew_size)
    values (v_boss, 'services', 'Two people', 100000, 240, v_crew, r.slot, 2) returning id into v_t;
    v_b := pg_temp.offer(v_t, r.worker);
    insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, status) values (v_t, v_b, r.worker, 92700, 'started');
    update public.tasks set status = 'WORK_DONE', work_done_at = now(), locked_bid_id = v_b, locked_minor = 90000 where id = v_t;
  end loop;

  perform pg_temp.same('before, a stranger sees everything', pg_temp.sees(v_stranger, v_bad, v_bad_task), v_all);

  insert into public.user_suspensions (user_id, reason) values (v_bad, 'test');

  -- 1. Gone for a stranger; nobody else is.
  perform pg_temp.same('a stranger still sees a suspended person', pg_temp.sees(v_stranger, v_bad, v_bad_task), '');
  perform pg_temp.same('a stranger lost someone else', pg_temp.sees(v_stranger, v_good, v_good_task), v_all);

  -- 2. Kept for everyone who is part of it.
  for r in select * from (values
      ('the person themselves', v_bad), ('staff', v_staff), ('a past customer', v_old), ('a worker with an offer', v_bidder),
      ('a customer they sent an offer to', v_asked), ('a hired worker', v_hired), ('a finder on their Hunt', v_finder),
      ('the customer of a Hunt they answered', v_hunter), ('a crew mate', v_mate), ('the crew''s customer', v_boss)) x(what, viewer) loop
    perform pg_temp.same(r.what || ' sees the profile', pg_temp.profile_of(r.viewer, v_bad)::text, 'true');
  end loop;
  perform pg_temp.same('a past customer keeps the reviews, numbers and photos',
    replace(pg_temp.sees(v_old, v_bad, v_bad_task), ',card', ''), 'profile,reviews,numbers,photos,map');
  -- They can still save their own profile and read it back.
  perform pg_temp.become(v_bad);
  update public.profiles set bio = 'Still mine' where id = v_bad returning display_name into v_name;
  perform pg_temp.as_owner();
  perform pg_temp.same('the person''s own save', v_name, 'Suspendeda Person');

  -- 3. The username is still taken; the person's own, and a free one, are not.
  select username into v_name from public.profiles where id = v_bad;
  perform pg_temp.become(v_stranger);
  perform pg_temp.same('a hidden person''s username', public.username_taken(upper(v_name))::text, 'true');
  perform pg_temp.same('a free username', public.username_taken('zz_free_409')::text, 'false');
  perform pg_temp.become(v_bad);
  perform pg_temp.same('my own username', public.username_taken(v_name)::text, 'false');
  perform pg_temp.as_owner();

  -- 4. Lifted.
  update public.user_suspensions set lifted_at = now() where user_id = v_bad;
  perform pg_temp.same('after lifting, a stranger sees everything', pg_temp.sees(v_stranger, v_bad, v_bad_task), v_all);

  -- 5. Shape and grants.
  for r in select c.relname, pg_get_expr(p.polqual, p.polrelid) as qual from pg_policy p join pg_class c on c.oid = p.polrelid
            where p.polname in ('profiles_select_all', 'reviews_select_all') loop
    if r.qual !~ 'SELECT private\.hidden_person_ids\(\)' or r.qual ~ '(?<!SELECT )private\.hidden_person_ids\(\)' then
      raise exception 'FAIL: H64 % must ask for the hidden people once per query: %', r.relname, r.qual;
    end if;
  end loop;
  if has_function_privilege('anon', 'private.hidden_person_ids()', 'EXECUTE')
     or has_function_privilege('anon', 'public.username_taken(text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'private.suspended_person_ids()', 'EXECUTE') then
    raise exception 'FAIL: H64 a helper can be asked directly';
  end if;
end;
$$;

rollback;
