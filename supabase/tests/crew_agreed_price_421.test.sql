-- Migration 421: a crew slot's agreed price is for the crew.
--
-- What is asserted:
--   1. A signed-in person outside the crew sees each slot's posted price and no names.
--   2. The poster and a hired helper see the agreed price, as before.
--   3. Guests cannot call it.
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/crew_agreed_price_421.test.sql

-- private.is_admin() is true for this psql connection (session_user postgres), so it is replaced inside this
-- transaction by the role check alone, as api_speed.test.sql does.
begin;

create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = 'public' as
$$ select coalesce(private.has_role(auth.uid(), 'admin'), false) $$;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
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

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'test+' || v || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v, p_name) on conflict (id) do nothing;
  return v;
end;
$$;

do $$
declare
  v_poster uuid := pg_temp.make_user('Ca Poster');
  v_worker uuid := pg_temp.make_user('Ca Worker');
  v_out    uuid := pg_temp.make_user('Ca Outside');
  v_crew   uuid := gen_random_uuid();
  v_one    uuid;
  v_bid    uuid;
  r        record;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, crew_id, crew_size, crew_slot)
  values (v_poster, 'services', 'ca crew', 50000, 60, v_crew, 2, 1) returning id into v_one;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, crew_id, crew_size, crew_slot)
  values (v_poster, 'services', 'ca crew', 50000, 60, v_crew, 2, 2);
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_one, v_worker, 43000, 60) returning id into v_bid;
  insert into public.assignments (task_id, bid_id, worker_id, status, escrow_minor) values (v_one, v_bid, v_worker, 'assigned', 43000);
  update public.tasks set status = 'LOCKED', locked_bid_id = v_bid, locked_minor = 43000 where id = v_one;

  perform pg_temp.become(v_out);
  select * into r from public.crew_overview(v_crew) o where o.slot = 1;
  if r.price_minor is distinct from 50000 or r.worker_id is not null or r.worker_name is not null then
    raise exception 'FAIL 1: outside the crew only the posted price is shown, got %', r;
  end if;
  perform pg_temp.become(v_poster);
  select * into r from public.crew_overview(v_crew) o where o.slot = 1;
  if r.price_minor is distinct from 43000 or r.worker_id is distinct from v_worker then raise exception 'FAIL 2: the poster sees the agreed price, got %', r; end if;
  perform pg_temp.become(v_worker);
  select * into r from public.crew_overview(v_crew) o where o.slot = 1;
  if r.price_minor is distinct from 43000 then raise exception 'FAIL 2: the hired helper sees the agreed price, got %', r; end if;
  perform pg_temp.as_operator();
  if has_function_privilege('anon', 'public.crew_overview(uuid)', 'execute') then raise exception 'FAIL 3: guests must not call it'; end if;
  raise notice 'crew agreed price (421) ok';
end;
$$;

rollback;
