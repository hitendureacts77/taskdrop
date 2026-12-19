-- Migration 439: a block closes the private chat for both people, and leaves a crew's group chat alone.
--
-- Everything runs inside one transaction that is rolled back.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/block_private_chat_439.test.sql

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

create or replace function pg_temp.chat(p_task uuid, p_user uuid) returns text
language plpgsql as $$
declare v_s record;
begin
  perform pg_temp.become(p_user);
  select * into v_s from public.task_chat_states(array[p_task]);
  perform pg_temp.as_operator();
  return v_s.state || '/' || coalesce(v_s.reason, '-') || '/' || v_s.can_send;
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_ann    uuid := gen_random_uuid();
  v_ben    uuid := gen_random_uuid();
  v_crew   uuid := gen_random_uuid();
  v_t1     uuid;
  v_t2     uuid;
  v_b1     uuid;
  v_b2     uuid;
  v_sent   boolean;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'block439+' || u.id || '@taskdrop.test', '', now(), now(), now()
    from (values (v_poster), (v_ann), (v_ben)) as u(id);
  insert into public.profiles (id, display_name) values (v_poster, 'Poster'), (v_ann, 'Ann'), (v_ben, 'Ben')
  on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_poster), (v_ann), (v_ben) on conflict (user_id) do nothing;

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, crew_id, crew_size, crew_slot)
  values (v_poster, 'services', 'Shift a flat', 100000, 240, v_crew, 2, 1) returning id into v_t1;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, crew_id, crew_size, crew_slot)
  values (v_poster, 'services', 'Shift a flat', 100000, 240, v_crew, 2, 2) returning id into v_t2;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_t1, v_ann, 100000, 240) returning id into v_b1;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_t2, v_ben, 100000, 240) returning id into v_b2;
  perform pg_temp.become(v_poster);
  perform public.lock_bid(v_b1);
  perform public.lock_bid(v_b2);
  perform pg_temp.as_operator();

  -- 1. Nobody blocked: both private chats are open.
  assert pg_temp.chat(v_t1, v_poster) = 'open/-/true', '1: poster with Ann: ' || pg_temp.chat(v_t1, v_poster);
  assert pg_temp.chat(v_t1, v_ann) = 'open/-/true', '1: Ann';

  -- 2. The two workers block each other: the group chat stays, and their private chats with the poster too.
  perform pg_temp.become(v_ann);
  perform public.block_user(v_ben);
  insert into public.crew_messages (crew_id, sender_id, body) values (v_crew, v_ann, 'I bring the rope');
  perform pg_temp.become(v_ben);
  insert into public.crew_messages (crew_id, sender_id, body) values (v_crew, v_ben, 'I bring the trolley');
  assert (select count(*) from public.crew_messages where crew_id = v_crew) = 2, '2: both still read the group chat';
  assert private.is_crew_member(v_crew, v_ann) and private.is_crew_member(v_crew, v_ben), '2: both stay in the crew';
  perform pg_temp.as_operator();
  assert pg_temp.chat(v_t1, v_ann) = 'open/-/true' and pg_temp.chat(v_t2, v_ben) = 'open/-/true', '2: chats with the poster';

  -- 3. The poster blocks Ann: that private chat closes for both; Ben's does not; the group chat goes on.
  perform pg_temp.become(v_poster);
  perform public.block_user(v_ann);
  perform pg_temp.as_operator();
  assert pg_temp.chat(v_t1, v_poster) = 'closed/blocked/false', '3: the blocker: ' || pg_temp.chat(v_t1, v_poster);
  assert pg_temp.chat(v_t1, v_ann) = 'closed/blocked/false', '3: the blocked person: ' || pg_temp.chat(v_t1, v_ann);
  assert pg_temp.chat(v_t2, v_poster) = 'open/-/true', '3: the chat with someone else';
  perform pg_temp.become(v_ann);
  insert into public.crew_messages (crew_id, sender_id, body) values (v_crew, v_ann, 'On my way');
  perform pg_temp.as_operator();

  -- 4. A stranger learns nothing about the block.
  assert pg_temp.chat(v_t1, v_ben) = 'closed/not_participant/false', '4: someone outside the chat';

  -- 4b. The task goes on: a note asking for changes still arrives, and only that. A plain message is refused after it.
  update public.tasks set status = 'WORK_DONE', work_done_at = now() where id = v_t1;
  perform pg_temp.become(v_poster);
  perform public.request_revision(v_t1, 'Please sweep the floor');
  perform pg_temp.as_operator();
  assert (select count(*) from public.messages where task_id = v_t1 and body = 'Changes asked: Please sweep the floor') = 1,
    '4b: the note asking for changes was lost';
  perform pg_temp.become(v_poster);
  begin
    insert into public.messages (task_id, sender_id, body) values (v_t1, v_poster, 'and another thing');
    v_sent := true;
  exception when others then v_sent := false; end;
  perform pg_temp.as_operator();
  assert not v_sent, '4b: a plain message went through a block';

  -- 5. A finished task's chat is closed by the block too, inside its 48 hours.
  update public.assignments set status = 'released' where task_id = v_t1;
  update public.tasks set status = 'COMPLETED', completed_at = now() - interval '1 hour' where id = v_t1;
  assert pg_temp.chat(v_t1, v_ann) = 'closed/blocked/false', '5: finished task';

  -- 6. Unblocking brings it back.
  perform pg_temp.become(v_poster);
  perform public.unblock_user(v_ann);
  perform pg_temp.as_operator();
  assert pg_temp.chat(v_t1, v_ann) = 'closing/-/true', '6: after unblocking: ' || pg_temp.chat(v_t1, v_ann);

  -- 7. Ben leaves, the task is open again, and the poster blocks Ben: the old chat closes as blocked too.
  update public.assignments set status = 'refunded' where task_id = v_t2;
  update public.tasks set status = 'OPEN', locked_bid_id = null where id = v_t2;
  assert pg_temp.chat(v_t2, v_poster) = 'closed/not_locked/false', '7: before the block: ' || pg_temp.chat(v_t2, v_poster);
  perform pg_temp.become(v_poster);
  perform public.block_user(v_ben);
  perform pg_temp.as_operator();
  assert pg_temp.chat(v_t2, v_poster) = 'closed/blocked/false', '7: after the block: ' || pg_temp.chat(v_t2, v_poster);

  raise notice 'block_private_chat_439: ok';
end;
$$;

rollback;
