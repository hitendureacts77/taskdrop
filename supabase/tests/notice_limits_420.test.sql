-- Migration 420: how often one task may buzz one person.
--
-- What is asserted:
--   1. The sixth notice of a kind a day about one task is written already read; another task, person or kind is not.
--   2. Messages: 30 an hour about one task, then quiet; old ones do not count.
--   3. Changing the date again and again notifies a bidder as new at most 5 times.
--   4. One helper at a time counts in the 200 a day; the next day there is room again.
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/notice_limits_420.test.sql

begin;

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

-- Finished posts of this poster's, straight into the table (the daily post cap is not what is tested).
create or replace function pg_temp.many_tasks(p_poster uuid, p_n integer) returns setof uuid
language sql as $$
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  select p_poster, 'services', 'nl many ' || g, 20000, 60 from generate_series(1, p_n) g
  returning id;
$$;

do $$
declare
  v_poster uuid := pg_temp.make_user('Nl Poster');
  v_worker uuid := pg_temp.make_user('Nl Worker');
  v_other  uuid := pg_temp.make_user('Nl Other');
  v_task   uuid;
  v_task2  uuid;
  v_open   uuid;
  v_n      integer;
  v_res    jsonb;
  v_err    text;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'nl one', 20000, 60) returning id into v_task;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'nl two', 20000, 60) returning id into v_task2;

  -- 1
  for i in 1..5 loop
    insert into public.notifications (user_id, kind, title, body, task_id, created_at)
    values (v_worker, 'date_changed', 'nl', 'nl', v_task, now() - make_interval(mins => 60 - i));
  end loop;
  select count(*) into v_n from public.notifications where user_id = v_worker and task_id = v_task and kind = 'date_changed'
     and private.notice_too_often(v_worker, v_task, 'date_changed');
  if v_n <> 5 then raise exception 'FAIL 1: five notices should be kept and then be the limit, got %', v_n; end if;
  perform private.notify(v_worker, 'date_changed', 'nl sixth', 'nl', v_task);
  if not exists (select 1 from public.notifications where title = 'nl sixth' and user_id = v_worker and read_at is not null) then
    raise exception 'FAIL 1: the sixth notice must be kept, already read';
  end if;
  perform private.notify(v_worker, 'date_changed', 'nl other task', 'nl', v_task2);
  perform private.notify(v_other, 'date_changed', 'nl other person', 'nl', v_task);
  perform private.notify(v_worker, 'task_funded', 'nl other kind', 'nl', v_task);
  select count(*) into v_n from public.notifications
   where title in ('nl other task', 'nl other person', 'nl other kind') and read_at is null;
  if v_n <> 3 then raise exception 'FAIL 1: another task, person or kind must stay new, got %', v_n; end if;

  -- 2
  insert into public.notifications (user_id, kind, title, body, task_id, created_at, read_at)
  select v_worker, 'message', 'nl old', 'nl', v_task, now() - interval '2 hours', now() from generate_series(1, 40);
  insert into public.notifications (user_id, kind, title, body, task_id, created_at, read_at)
  select v_worker, 'message', 'nl msg', 'nl', v_task, now() - interval '10 minutes', now() from generate_series(1, 29);
  perform private.notify(v_worker, 'message', 'nl thirtieth', 'nl', v_task);
  if not exists (select 1 from public.notifications where title = 'nl thirtieth' and read_at is null) then
    raise exception 'FAIL 2: the 30th message notice in an hour must still be new';
  end if;
  perform private.notify(v_worker, 'message', 'nl too many', 'nl', v_task);
  if not exists (select 1 from public.notifications where title = 'nl too many' and read_at is not null) then
    raise exception 'FAIL 2: the 31st message notice in an hour must be quiet';
  end if;

  -- 3
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'nl dated', 20000, 60) returning id into v_open;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_open, v_worker, 20000, 60);
  perform pg_temp.become(v_poster);
  for i in 1..8 loop
    perform public.set_task_due(v_open, now() + make_interval(days => i));
  end loop;
  perform pg_temp.as_operator();
  select count(*) into v_n from public.notifications where user_id = v_worker and task_id = v_open and kind = 'date_changed';
  if v_n <> 8 then raise exception 'FAIL 3: every change must be in the list, got %', v_n; end if;
  if not private.notice_too_often(v_worker, v_open, 'date_changed') then raise exception 'FAIL 3: past the limit'; end if;
  if exists (select 1 from public.notifications where user_id = v_worker and task_id = v_open and kind = 'date_changed' and read_at is null) then
    -- All eight share this transaction's clock, so the list is closed by the last one; none may be left as new.
    select count(*) into v_n from public.notifications
     where user_id = v_worker and task_id = v_open and kind = 'date_changed' and read_at is null;
    if v_n > 1 then raise exception 'FAIL 3: at most one date notice may be new, got %', v_n; end if;
  end if;

  -- 4
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, kind)
  values (v_worker, 'services', 'nl service', 20000, 60, 'service'), (v_other, 'services', 'nl service 2', 20000, 60, 'service');
  insert into public.task_helper_notices (task_id, worker_id, poster_id, created_at)
  select t.id, v_worker, v_poster, now() - interval '1 hour'
    from (select pg_temp.many_tasks(v_poster, 199) as id) t;
  perform pg_temp.become(v_poster);
  v_res := public.notify_helper_about_task(v_task2, v_worker);
  if v_res ->> 'sent' <> 'true' then raise exception 'FAIL 4: the 200th notice must go, got %', v_res; end if;
  begin
    perform public.notify_helper_about_task(v_task2, v_other);
    raise exception 'FAIL 4: the 201st notice must be refused';
  exception when others then
    get stacked diagnostics v_err = message_text;
    if v_err not like 'You have notified a lot of people today%' then raise; end if;
  end;
  perform pg_temp.as_operator();
  update public.task_helper_notices set created_at = now() - interval '25 hours' where poster_id = v_poster;
  perform pg_temp.become(v_poster);
  v_res := public.notify_helper_about_task(v_task2, v_other);
  if v_res ->> 'sent' <> 'true' then raise exception 'FAIL 4: a day later there is room again, got %', v_res; end if;
  perform pg_temp.as_operator();

  raise notice 'notice limits (420) ok';
end;
$$;

rollback;
