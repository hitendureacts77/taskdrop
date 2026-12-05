-- An offer's price and note limits hold for a direct database write (migration 288, worker flow sweep 2 Dec 2026).
--
--   * a signed-in worker inserting straight into public.bids cannot offer under ₹20 or over ₹1,00,00,000 (326);
--   * nor send a note longer than 2,000 characters;
--   * nor edit an offer down to ₹1, or its note past 2,000 characters;
--   * an ordinary offer, and an edit that keeps the price, still go through;
--   * TaskDrop's own functions (running as the owner) are not held by it.
--
-- Fresh made-up people (Asha poster, Ravi worker). One transaction, rolled back, so no rows are left behind.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/offer_limits_in_db.test.sql

begin;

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
  v_asha  uuid := gen_random_uuid();
  v_ravi  uuid := gen_random_uuid();
  v_task  uuid;
  v_task2 uuid;
  v_bid   uuid;
  v_err   text;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'offerlimits288+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_asha), (v_ravi)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_asha, 'Asha'), (v_ravi, 'Ravi')
  on conflict (id) do update set display_name = excluded.display_name;
  insert into public.wallets (user_id) values (v_asha), (v_ravi) on conflict (user_id) do nothing;

  perform pg_temp.become(v_asha);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_asha, 'services', 'offer limits job', 50000, 240) returning id into v_task;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_asha, 'services', 'offer limits job two', 50000, 240) returning id into v_task2;

  perform pg_temp.become(v_ravi);
  -- Under ₹20 (₹1, and 1 paisa) and over ₹1,00,00,000 (one crore, migration 326): refused.
  v_err := pg_temp.try(format(
    'insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (%L, %L, 100, 60)', v_task, v_ravi));
  if v_err is null then raise exception 'FAIL: a direct ₹1 offer was stored'; end if;
  v_err := pg_temp.try(format(
    'insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (%L, %L, 1, 60)', v_task, v_ravi));
  if v_err is null then raise exception 'FAIL: a direct 1 paisa offer was stored'; end if;
  v_err := pg_temp.try(format(
    'insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (%L, %L, 1000000100, 60)', v_task, v_ravi));
  if v_err is null then raise exception 'FAIL: a direct offer over ₹1,00,00,000 was stored'; end if;
  -- A note over 2,000 characters: refused.
  v_err := pg_temp.try(format(
    'insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes, message) values (%L, %L, 50000, 60, %L)',
    v_task, v_ravi, repeat('x', 2001)));
  if v_err is null then raise exception 'FAIL: a direct 2,001-character note was stored'; end if;

  -- The edges themselves are fine: exactly ₹20 with a 2,000-character note.
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes, message)
  values (v_task, v_ravi, 2000, 60, repeat('x', 2000)) returning id into v_bid;

  -- Editing it down to ₹1, or the note past the limit: refused; a note-only edit keeps a price it already had.
  v_err := pg_temp.try(format('update public.bids set price_minor = 100 where id = %L', v_bid));
  if v_err is null then raise exception 'FAIL: an offer was edited down to ₹1'; end if;
  v_err := pg_temp.try(format('update public.bids set message = %L where id = %L', repeat('y', 2001), v_bid));
  if v_err is null then raise exception 'FAIL: a note was edited past 2,000 characters'; end if;
  update public.bids set message = 'I can come this evening' where id = v_bid;
  update public.bids set price_minor = 60000 where id = v_bid;
  if (select price_minor from public.bids where id = v_bid) <> 60000 then
    raise exception 'FAIL: an ordinary edit did not save';
  end if;

  -- TaskDrop's own functions run as the owner and are not held by the api's limits.
  perform pg_temp.as_owner();
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes, message)
  values (v_task2, v_ravi, 1500, 60, 'Hunt find');
  if not exists (select 1 from public.bids where task_id = v_task2 and worker_id = v_ravi) then
    raise exception 'FAIL: an owner write was refused';
  end if;
end;
$$;

rollback;

select 'offer_limits_in_db: ok' as result;
