-- Migration 385 (hole H84): a finder's distance is measured from the public rounded pin, the poster's from the exact one.
--
-- Before 385 a finder read distance_km from the poster's exact private pin, so three finds placed around the task
-- gave away where the poster is. One transaction, rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/hunt_distance_385.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_operator() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'postgres', true);
end;
$$;

create or replace function pg_temp.person(p_name text) returns uuid
language plpgsql as $$
declare
  v uuid := gen_random_uuid();
begin
  perform pg_temp.as_operator();
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'hunt385+' || v || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v, p_name) on conflict (id) do nothing;
  update public.profiles set onboarded_at = now() where id = v;
  insert into public.age_checks (user_id, birth_date, passed, min_age) values (v, date '1990-01-01', true, 18)
  on conflict (user_id) do update set passed = true;
  return v;
end;
$$;

do $$
declare
  v_poster uuid := pg_temp.person('Poster 385');
  v_finder uuid := pg_temp.person('Finder 385');
  v_task   uuid;
  v_find   uuid;
  v_pub_lat double precision;
  v_pub_lng double precision;
  v_km     numeric;
  v_pub_km numeric;
begin
  -- The poster's exact pin; the public columns are rounded by the 074 trigger.
  perform pg_temp.become(v_poster);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, loc_lat, loc_lng, hunt_window, hunt_needs)
  values (v_poster, 'local_intel', 'Find a pharmacy 385', 50000, 120, 17.448312, 78.391544, '2h', array['place'])
  returning id into v_task;
  perform pg_temp.as_operator();
  select loc_lat, loc_lng into v_pub_lat, v_pub_lng from public.tasks where id = v_task;
  v_pub_km := private.hunt_km(v_pub_lat, v_pub_lng, 17.448312, 78.391544)::numeric;
  if v_pub_lat = 17.448312 then
    raise exception 'FAIL setup: the public pin should be rounded (074)';
  end if;

  -- The finder drops their find exactly on the poster's private pin.
  perform pg_temp.become(v_finder);
  select f.id into v_find from public.hunt_send_find(v_task, null, 'Right here', 17.448312, 78.391544, '₹120', null) f;

  select f.distance_km into v_km from public.hunt_finds_for_task(v_task) f where f.id = v_find;
  if v_km is null then
    raise exception 'FAIL: the finder should still see a distance on their own find';
  end if;
  if v_km < 0.05 then
    raise exception 'FAIL H84: the finder read the distance from the exact pin (% km)', v_km;
  end if;
  if abs(v_km - v_pub_km) > 0.001 then
    raise exception 'FAIL H84: the finder''s distance is not measured from the public pin (% km)', v_km;
  end if;

  -- The poster still sees the distance from their own exact pin.
  perform pg_temp.become(v_poster);
  select f.distance_km into v_km from public.hunt_finds_for_task(v_task) f where f.id = v_find;
  if v_km is null or v_km > 0.01 then
    raise exception 'FAIL: the poster should see the distance from the exact pin (% km)', v_km;
  end if;

  perform pg_temp.as_operator();
  raise notice 'hunt_distance_385: all assertions passed';
end;
$$;

rollback;
