-- Migration 315: server read speed (full app review F8, F9, F10, F18).
--
-- What is asserted:
--   1. task_people gives the poster's public card, and with p_workers the hired worker's too, only to someone whose
--      row rules show them the task and the hold; never payout_upi or the other private fields.
--   2. take_places_search spends the 10-minute budget and, only when asked, the daily Google count.
--   3. Who may call them, and the rate counter is unlogged.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/api_speed.test.sql

-- private.is_admin() is true for this psql connection (session_user postgres, migration 040), so it is
-- replaced inside this transaction by the role check alone, as column_lockdown.test.sql does.

begin;

create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = 'public' as
$$ select coalesce(private.has_role(auth.uid(), 'admin'), false) $$;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'test+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, p_name) on conflict (id) do nothing;
  return v_user;
end;
$$;

create or replace function pg_temp.people_as(p_viewer uuid, p_task uuid, p_workers boolean) returns jsonb
language plpgsql as $$
declare
  v_out jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_viewer, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  v_out := public.task_people(array[p_task], p_workers);
  perform set_config('role', 'postgres', true);
  return v_out;
end;
$$;

do $$
declare
  v_p    uuid := pg_temp.make_user('Poster 315');
  v_w    uuid := pg_temp.make_user('Worker 315');
  v_s    uuid := pg_temp.make_user('Stranger 315');
  v_task uuid;
  v_bid  uuid;
  v_out  jsonb;
  v_ids  uuid[];
  r      jsonb;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_p, 'services', 'Speed 315', 100000, 240) returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, v_w, 95000, 120) returning id into v_bid;
  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor) values (v_task, v_bid, v_w, 95000);

  -- 1. an open task: anyone who sees it gets the poster; only a party also gets the hired worker.
  v_out := pg_temp.people_as(v_s, v_task, true);
  select array_agg((x->>'id')::uuid) into v_ids from jsonb_array_elements(v_out) x;
  if v_ids <> array[v_p] then raise exception 'FAIL: a stranger should get the poster only, got %', v_out; end if;
  if (v_out->0) ? 'payout_upi' or (v_out->0) ? 'referral_code' or (v_out->0) ? 'weekly_goal_minor' then
    raise exception 'FAIL: a private field is in the card: %', v_out;
  end if;
  v_out := pg_temp.people_as(v_p, v_task, true);
  if jsonb_array_length(v_out) <> 2 then raise exception 'FAIL: the poster should get both cards, got %', v_out; end if;
  v_out := pg_temp.people_as(v_p, v_task, false);
  if jsonb_array_length(v_out) <> 1 then raise exception 'FAIL: without p_workers only the poster, got %', v_out; end if;
  -- A task the caller cannot see gives nobody.
  update public.tasks set status = 'LOCKED' where id = v_task;
  v_out := pg_temp.people_as(v_s, v_task, true);
  if v_out <> '[]'::jsonb then raise exception 'FAIL: a stranger got people of a locked task: %', v_out; end if;

  -- 2. place search budgets in one call
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  r := public.take_places_search(v_s, 2, 10, false);
  if r->>'within' <> 'true' or r->>'daily' is not null then raise exception 'FAIL: first search, no daily: %', r; end if;
  r := public.take_places_search(v_s, 2, 10, true);
  if r->>'within' <> 'true' or r->>'daily' <> 'ok' then raise exception 'FAIL: second search with daily: %', r; end if;
  r := public.take_places_search(v_s, 2, 10, true);
  if r->>'within' <> 'false' or r->>'daily' is not null then raise exception 'FAIL: over budget takes no daily: %', r; end if;
  perform set_config('request.jwt.claims', '', true);

  -- 3. grants and the counter's table
  if has_function_privilege('anon', 'public.task_people(uuid[], boolean)', 'execute') then
    raise exception 'FAIL: anon must not call task_people';
  end if;
  if not has_function_privilege('authenticated', 'public.task_people(uuid[], boolean)', 'execute') then
    raise exception 'FAIL: signed-in callers need task_people';
  end if;
  if has_function_privilege('anon', 'public.take_places_search(uuid, integer, integer, boolean)', 'execute')
     or has_function_privilege('authenticated', 'public.take_places_search(uuid, integer, integer, boolean)', 'execute') then
    raise exception 'FAIL: only the service role may call take_places_search';
  end if;
  if (select relpersistence from pg_class where oid = 'private.api_rate'::regclass) <> 'u' then
    raise exception 'FAIL: private.api_rate should be unlogged';
  end if;
end $$;

rollback;
