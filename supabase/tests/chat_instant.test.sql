-- Migrations 278 + 279 (B4 + C7, full app review 2026-11-30): chat that sends instantly, with retry.
--
-- What is asserted:
--   1. messages.client_id exists, authenticated may write it, and one sender cannot save the same client_id
--      twice (a retried send is saved once); another sender may use the same id; no id = no limit.
--   2. private.message_ping gives the message row to the poster and the hired worker, and only the bare
--      ping to anyone the read policy would not show it to (a stranger, a worker hired after it was sent).
--   3. private.ping_new_message builds its pings with message_ping; message_ping is not callable by clients.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/chat_instant.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_operator() returns void
language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

do $$
declare
  v_poster   uuid := gen_random_uuid();
  v_worker   uuid := gen_random_uuid();
  v_stranger uuid := gen_random_uuid();
  v_client   uuid := gen_random_uuid();
  v_task     uuid;
  v_bid      uuid;
  v_msg      public.messages;
  v_ping     jsonb;
  v_dup      boolean := false;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'chatinstant+' || u.id || '@taskdrop.test', '', now(), now(), now()
    from (values (v_poster), (v_worker), (v_stranger)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_poster, 'Instant Poster'), (v_worker, 'Instant Worker'), (v_stranger, 'Instant Stranger')
  on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_poster), (v_worker) on conflict (user_id) do nothing;
  update public.wallets set balance_minor = 1000000 where user_id = v_poster;

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Chat instant test', 100000, 240) returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, v_worker, 100000, 240) returning id into v_bid;
  -- Locked straight in the tables, not through lock_bid: that one needs the money flow's own set-up
  -- (Plan B asks for the worker's payout details), which is not what this test is about.
  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor) values (v_task, v_bid, v_worker, 100000);
  update public.tasks set status = 'LOCKED' where id = v_task;

  -- ---- 1. client_id ---------------------------------------------------------------------------
  assert has_column_privilege('authenticated', 'public.messages', 'client_id', 'insert'), '1: authenticated cannot write client_id';
  perform pg_temp.become(v_poster);
  insert into public.messages (task_id, sender_id, body, client_id) values (v_task, v_poster, 'first try', v_client)
  returning * into v_msg;
  begin
    insert into public.messages (task_id, sender_id, body, client_id) values (v_task, v_poster, 'first try', v_client);
  exception when unique_violation then
    v_dup := true;
  end;
  assert v_dup, '1: the same client_id was saved twice for one sender';
  -- Old apps send no id: any number of those.
  insert into public.messages (task_id, sender_id, body) values (v_task, v_poster, 'no id one');
  insert into public.messages (task_id, sender_id, body) values (v_task, v_poster, 'no id two');
  perform pg_temp.become(v_worker);
  insert into public.messages (task_id, sender_id, body, client_id) values (v_task, v_worker, 'same id, other sender', v_client);
  perform pg_temp.as_operator();
  assert (select count(*) from public.messages where task_id = v_task) = 4, '1: wrong number of messages saved';

  -- ---- 2. what each person's ping carries ----------------------------------------------------
  v_ping := private.message_ping(v_msg, v_poster);
  assert v_ping->>'kind' = 'message' and v_ping->>'taskId' = v_task::text, '2: poster ping shape';
  assert v_ping->'message'->>'id' = v_msg.id::text
     and v_ping->'message'->>'body' = 'first try'
     and v_ping->'message'->>'sender_id' = v_poster::text
     and v_ping->'message'->>'client_id' = v_client::text
     and v_ping->'message' ? 'created_at', '2: the poster''s ping does not carry the row';
  assert private.message_ping(v_msg, v_worker)->'message'->>'body' = 'first try', '2: the hired worker''s ping does not carry the row';
  assert not (private.message_ping(v_msg, v_stranger) ? 'message'), '2: a stranger''s ping carries the row';
  assert private.message_ping(v_msg, v_stranger)->>'kind' = 'message', '2: a stranger gets no bare ping shape';
  -- A worker whose assignment began after the message may not read it, so the ping stays bare.
  update public.assignments set created_at = now() + interval '1 minute' where task_id = v_task;
  assert not (private.message_ping(v_msg, v_worker) ? 'message'), '2: a later worker''s ping carries an earlier message';

  -- ---- 3. wiring and grants -------------------------------------------------------------------
  assert pg_get_functiondef('private.ping_new_message()'::regprocedure) like '%private.message_ping(new, v_user)%',
    '3: ping_new_message does not use message_ping';
  assert not has_function_privilege('authenticated', 'private.message_ping(public.messages, uuid)', 'execute'), '3: message_ping open to authenticated';
  assert not has_function_privilege('anon', 'private.message_ping(public.messages, uuid)', 'execute'), '3: message_ping open to anon';

  raise notice 'ALL CHAT INSTANT TESTS PASSED';
end;
$$;

rollback;
