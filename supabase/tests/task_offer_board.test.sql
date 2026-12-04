-- Workers see the other offers on an open task, in a safe shape only (migration 324, V08b, 4 Dec 2026).
--
--   * a signed-in worker who has not offered sees every offer, cheapest first, with only the safe fields:
--     never the message, the proposed date, a worker id or an offer id;
--   * the caller's own offer is marked `mine`;
--   * the bids row rule is unchanged: the same worker still cannot read the other offers' rows directly;
--   * offers from a suspended or deleted account, or from someone the caller blocked, are left out
--     (the caller's own offer always shows);
--   * nothing when the customer and the caller blocked each other, when the task is hidden by moderation
--     (the customer still sees it), during a Regulars head start (only your own offer), on a City Hunt,
--     or once the task is no longer open;
--   * guests (anon) cannot run it at all; signed-in people can.
--
-- Fresh made-up people. One transaction, rolled back, so no rows are left behind.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/task_offer_board.test.sql

begin;

-- private.is_admin() is true for this psql connection (session_user postgres, migration 040), which would let
-- every test person read every bids row. Inside this rolled-back transaction it is the role check alone, as
-- tasks_read_rule.test.sql does, so the "row rule unchanged" checks below mean something.
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = 'public' as
$$ select coalesce(private.has_role(auth.uid(), 'admin'), false) $$;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true);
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

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_w1     uuid := gen_random_uuid();  -- ₹400, with a private note
  v_w2     uuid := gen_random_uuid();  -- ₹300
  v_w3     uuid := gen_random_uuid();  -- ₹500, later suspended
  v_viewer uuid := gen_random_uuid();  -- a worker who has not offered
  v_task   uuid;
  v_board  jsonb;
  v_keys   text[];
  v_seen   int;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'offerboard324+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_w1), (v_w2), (v_w3), (v_viewer)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_poster, 'Board Customer'), (v_w1, 'Board One'), (v_w2, 'Board Two'), (v_w3, 'Board Three'), (v_viewer, 'Board Viewer')
  on conflict (id) do update set display_name = excluded.display_name;
  insert into public.wallets (user_id) values (v_poster), (v_w1), (v_w2), (v_w3), (v_viewer) on conflict (user_id) do nothing;

  perform pg_temp.become(v_poster);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'offer board job', 40000, 240) returning id into v_task;

  perform pg_temp.become(v_w1);
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes, message)
  values (v_task, v_w1, 40000, 120, 'private note for the customer only');
  perform pg_temp.become(v_w2);
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task, v_w2, 30000, 180);
  perform pg_temp.become(v_w3);
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task, v_w3, 50000, 60);

  -- Guests cannot run it; signed-in people can.
  if has_function_privilege('anon', 'public.task_offer_board(uuid)', 'execute') then
    raise exception 'FAIL: a guest (anon) may run task_offer_board';
  end if;
  if not has_function_privilege('authenticated', 'public.task_offer_board(uuid)', 'execute') then
    raise exception 'FAIL: signed-in people cannot run task_offer_board';
  end if;

  -- A worker who has not offered sees all three, cheapest first, safe fields only.
  perform pg_temp.become(v_viewer);
  v_board := public.task_offer_board(v_task);
  if (v_board->>'total')::int <> 3 or jsonb_array_length(v_board->'offers') <> 3 then
    raise exception 'FAIL: expected 3 offers, got %', v_board;
  end if;
  if (v_board->'offers'->0->>'price_minor')::int <> 30000
     or (v_board->'offers'->1->>'price_minor')::int <> 40000
     or (v_board->'offers'->2->>'price_minor')::int <> 50000 then
    raise exception 'FAIL: offers are not cheapest first: %', v_board;
  end if;
  select array_agg(distinct k order by k) into v_keys
    from jsonb_array_elements(v_board->'offers') o, jsonb_object_keys(o) k;
  if not (v_keys <@ array['created_at', 'display_name', 'mine', 'price_minor', 'time_limit_minutes',
                          'worker_rating_avg', 'worker_rating_count']) then
    raise exception 'FAIL: an unsafe field left the function: %', v_keys;
  end if;
  if v_board::text like '%private note%' then
    raise exception 'FAIL: an offer message left the function';
  end if;
  if exists (select 1 from jsonb_array_elements(v_board->'offers') o where (o->>'mine')::boolean) then
    raise exception 'FAIL: an offer is marked mine for someone who did not offer';
  end if;
  -- The row rule on bids is unchanged: the viewer still reads no offer row directly.
  select count(*) into v_seen from public.bids where task_id = v_task;
  if v_seen <> 0 then raise exception 'FAIL: the bids row rule now lets a stranger read % offer rows', v_seen; end if;

  -- The caller's own offer is marked.
  perform pg_temp.become(v_w1);
  v_board := public.task_offer_board(v_task);
  if not exists (select 1 from jsonb_array_elements(v_board->'offers') o
                  where (o->>'mine')::boolean and (o->>'price_minor')::int = 40000) then
    raise exception 'FAIL: the caller''s own offer is not marked mine: %', v_board;
  end if;
  select count(*) into v_seen from public.bids where task_id = v_task;
  if v_seen <> 1 then raise exception 'FAIL: a worker reads % offer rows directly, expected only their own', v_seen; end if;

  -- A suspended worker's offer is left out for others; they still see their own.
  perform pg_temp.as_owner();
  insert into public.user_suspensions (user_id, reason) values (v_w3, 'offer board test');
  perform pg_temp.become(v_viewer);
  v_board := public.task_offer_board(v_task);
  if (v_board->>'total')::int <> 2 then raise exception 'FAIL: a suspended worker''s offer still shows: %', v_board; end if;
  perform pg_temp.become(v_w3);
  v_board := public.task_offer_board(v_task);
  if not exists (select 1 from jsonb_array_elements(v_board->'offers') o where (o->>'mine')::boolean) then
    raise exception 'FAIL: a suspended worker no longer sees their own offer';
  end if;

  -- Someone the viewer blocked (or who blocked the viewer) is left out.
  perform pg_temp.as_owner();
  insert into public.blocks (blocker_id, blocked_id) values (v_w2, v_viewer);
  perform pg_temp.become(v_viewer);
  v_board := public.task_offer_board(v_task);
  if (v_board->>'total')::int <> 1 or (v_board->'offers'->0->>'price_minor')::int <> 40000 then
    raise exception 'FAIL: a blocked worker''s offer still shows: %', v_board;
  end if;
  perform pg_temp.as_owner();
  delete from public.blocks where blocker_id = v_w2 and blocked_id = v_viewer;

  -- A deleted account's offer is left out.
  update public.profiles set deleted_at = now() where id = v_w2;
  perform pg_temp.become(v_viewer);
  v_board := public.task_offer_board(v_task);
  if (v_board->>'total')::int <> 1 then raise exception 'FAIL: a deleted account''s offer still shows: %', v_board; end if;
  perform pg_temp.as_owner();
  update public.profiles set deleted_at = null where id = v_w2;

  -- The customer and the viewer blocked each other: nothing.
  insert into public.blocks (blocker_id, blocked_id) values (v_poster, v_viewer);
  perform pg_temp.become(v_viewer);
  v_board := public.task_offer_board(v_task);
  if (v_board->>'total')::int <> 0 or jsonb_array_length(v_board->'offers') <> 0 then
    raise exception 'FAIL: a person the customer blocked sees the offers: %', v_board;
  end if;
  perform pg_temp.as_owner();
  delete from public.blocks where blocker_id = v_poster and blocked_id = v_viewer;

  -- Hidden by moderation: nothing for others; the customer still sees the offers.
  insert into public.content_hidden (task_id, reason) values (v_task, 'offer board test');
  perform pg_temp.become(v_viewer);
  v_board := public.task_offer_board(v_task);
  if (v_board->>'total')::int <> 0 then raise exception 'FAIL: a hidden task''s offers show: %', v_board; end if;
  perform pg_temp.become(v_poster);
  v_board := public.task_offer_board(v_task);
  if (v_board->>'total')::int < 2 then raise exception 'FAIL: the customer lost the offers on their hidden task: %', v_board; end if;
  perform pg_temp.as_owner();
  delete from public.content_hidden where task_id = v_task;

  -- A Regulars head start: only your own offer shows.
  update public.tasks set preferred_worker_id = v_w1, preferred_until = now() + interval '10 minutes' where id = v_task;
  perform pg_temp.become(v_viewer);
  v_board := public.task_offer_board(v_task);
  if (v_board->>'total')::int <> 0 then raise exception 'FAIL: offers show during a Regulars head start: %', v_board; end if;
  perform pg_temp.become(v_w1);
  v_board := public.task_offer_board(v_task);
  if (v_board->>'total')::int <> 1 or not (v_board->'offers'->0->>'mine')::boolean then
    raise exception 'FAIL: during a head start the regular should see only their own offer: %', v_board;
  end if;
  perform pg_temp.as_owner();
  update public.tasks set preferred_worker_id = null, preferred_until = null where id = v_task;

  -- A City Hunt: nothing (finds stay private).
  -- tasks_hunt_shape needs all three Hunt columns together (migration 158); the insert trigger does not run on update.
  update public.tasks set hunt_window = '2h', hunt_until = now() + interval '2 hours', hunt_needs = array['photo'] where id = v_task;
  perform pg_temp.become(v_viewer);
  v_board := public.task_offer_board(v_task);
  if (v_board->>'total')::int <> 0 then raise exception 'FAIL: a Hunt''s offers show: %', v_board; end if;
  perform pg_temp.as_owner();
  update public.tasks set hunt_window = null, hunt_until = null, hunt_needs = null where id = v_task;

  -- Back to normal, then no longer open: nothing.
  perform pg_temp.become(v_viewer);
  v_board := public.task_offer_board(v_task);
  if (v_board->>'total')::int <> 2 then raise exception 'FAIL: expected 2 offers again, got %', v_board; end if;
  perform pg_temp.as_owner();
  update public.tasks set status = 'CANCELLED' where id = v_task;
  perform pg_temp.become(v_viewer);
  v_board := public.task_offer_board(v_task);
  if (v_board->>'total')::int <> 0 then raise exception 'FAIL: a closed task''s offers show: %', v_board; end if;

  -- Signed out (no caller): nothing, and an unknown task: nothing.
  perform pg_temp.as_owner();
  v_board := public.task_offer_board(v_task);
  if (v_board->>'total')::int <> 0 then raise exception 'FAIL: no caller still got offers: %', v_board; end if;
  perform pg_temp.become(v_viewer);
  v_board := public.task_offer_board(gen_random_uuid());
  if (v_board->>'total')::int <> 0 then raise exception 'FAIL: an unknown task returned offers'; end if;

  perform pg_temp.as_owner();
  raise notice 'ok - task_offer_board: safe fields, own offer marked, blocks/suspensions/hidden/head start/Hunt/closed respected';
end;
$$;

rollback;
