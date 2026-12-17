-- The people map counts finished, paid jobs only, and the staff channel asks is_admin() (migration 418).
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/people_map_staff_feed_418.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

-- Signed in as p_user for auth.uid(), without row rules in the way.
create or replace function pg_temp.claims(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
end;
$$;

create or replace function pg_temp.as_operator() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end;
$$;

-- Runs a statement; returns the error message, or null when it worked.
create or replace function pg_temp.try(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end;
$$;

do $$
declare
  v_me     uuid := gen_random_uuid();
  v_paid   uuid := gen_random_uuid();
  v_left   uuid := gen_random_uuid();
  v_task   uuid;
  v_bid    uuid;
  v_who    uuid;
  v_rule   text;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'pm418+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_me), (v_paid), (v_left)) as u(id);
  insert into public.profiles (id, display_name) values (v_me, 'PM418 Me'), (v_paid, 'PM418 Paid'), (v_left, 'PM418 Left')
  on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_me), (v_paid), (v_left) on conflict (user_id) do nothing;
  insert into public.age_checks (user_id, birth_date, passed, min_age)
  select u.id, date '1990-01-01', true, 18 from (values (v_me), (v_paid), (v_left)) as u(id)
  on conflict (user_id) do update set passed = true;
  update public.profiles set onboarded_at = coalesce(onboarded_at, now()) where id in (v_me, v_paid, v_left);

  -- One job: v_left was hired first and left, v_paid finished it.
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_me, 'services', 'people map 418', 100000, 240) returning id into v_task;
  foreach v_who in array array[v_left, v_paid] loop
    insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
    values (v_task, v_who, 100000, 240) returning id into v_bid;
    insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, status)
    values (v_task, v_bid, v_who, 103000, (case when v_who = v_paid then 'released' else 'refunded' end)::public.assignment_status);
  end loop;
  update public.tasks set status = 'COMPLETED' where id = v_task;

  insert into public.map_sharing (user_id, share_live, notice_version) values (v_paid, true, 't'), (v_left, true, 't'), (v_me, true, 't')
  on conflict (user_id) do update set share_live = true;
  insert into public.map_spots (user_id, cell_lat, cell_lng, expires_at)
  select u.id, 12.97, 77.59, now() + interval '10 minutes' from (values (v_me), (v_paid), (v_left)) as u(id)
  on conflict (user_id) do update set cell_lat = excluded.cell_lat, cell_lng = excluded.cell_lng, expires_at = excluded.expires_at;

  perform pg_temp.become(v_me);
  assert exists (select 1 from public.map_people_around(12.97, 77.59, 10) m where m.id = v_paid and m.kind = 'mine' and m.jobs = 1),
    'the helper who was paid is one of mine';
  assert not exists (select 1 from public.map_people_around(12.97, 77.59, 10) m where m.id = v_left),
    'one who left the job is not';
  perform pg_temp.become(v_left);
  assert not exists (select 1 from public.map_people_around(12.97, 77.59, 10) m where m.id = v_me),
    'nor the other way round';

  perform pg_temp.as_operator();
  select qual into v_rule from pg_policies
   where schemaname = 'realtime' and tablename = 'messages' and policyname = 'staff live channel';
  assert v_rule like '%is_admin()%' and v_rule like '%admin:live%', 'the staff channel follows the staff session rules';

  raise notice 'PASS: people_map_staff_feed_418';
end;
$$;

rollback;
