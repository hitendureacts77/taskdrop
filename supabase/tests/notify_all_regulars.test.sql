-- Send to my regulars in one tap, and the heart that removes a regular (migration 294, owner video 1 Dec, row N).
--
-- One transaction, rolled back, so no rows are left behind.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/notify_all_regulars.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_admin() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end;
$$;

-- A finished, paid job between this poster and this helper.
create or replace function pg_temp.finished_job(p_poster uuid, p_worker uuid, p_at timestamptz) returns uuid
language plpgsql as $$
declare
  v_task uuid;
  v_bid  uuid;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (p_poster, 'services', 'nar finished job', 20000, 60) returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, p_worker, 20000, 60) returning id into v_bid;
  insert into public.assignments (task_id, bid_id, worker_id, status, escrow_minor)
  values (v_task, v_bid, p_worker, 'released', 20000);
  update public.tasks set status = 'COMPLETED', completed_at = p_at where id = v_task;
  return v_task;
end;
$$;

do $$
declare
  v_poster  uuid := gen_random_uuid();
  v_a       uuid := gen_random_uuid();  -- regular
  v_b       uuid := gen_random_uuid();  -- regular, told already by the single notify
  v_blocked uuid := gen_random_uuid();  -- regular the poster blocked
  v_gone    uuid := gen_random_uuid();  -- regular removed with the heart
  v_stranger uuid := gen_random_uuid(); -- never hired
  v_open    uuid;
  v_closed  uuid;
  v_res     jsonb;
  v_err     text;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'test+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_a), (v_b), (v_blocked), (v_gone), (v_stranger)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_poster, 'Nar Poster'), (v_a, 'Nar A'), (v_b, 'Nar B'), (v_blocked, 'Nar Blocked'),
         (v_gone, 'Nar Gone'), (v_stranger, 'Nar Stranger')
  on conflict (id) do nothing;

  perform pg_temp.finished_job(v_poster, v_a, now() - interval '3 days');
  perform pg_temp.finished_job(v_poster, v_a, now() - interval '2 days');
  perform pg_temp.finished_job(v_poster, v_b, now() - interval '2 days');
  perform pg_temp.finished_job(v_poster, v_blocked, now() - interval '2 days');
  perform pg_temp.finished_job(v_poster, v_gone, now() - interval '2 days');
  insert into public.blocks (blocker_id, blocked_id) values (v_poster, v_blocked);

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'nar open task', 20000, 60) returning id into v_open;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'nar closed task', 20000, 60) returning id into v_closed;
  update public.tasks set status = 'CANCELLED' where id = v_closed;

  -- Nobody else can call the server-only helpers or write the table directly.
  if has_function_privilege('authenticated', 'private.regulars_of(uuid, integer)', 'EXECUTE') then
    raise exception 'FAIL: private.regulars_of must be server only';
  end if;
  if has_table_privilege('authenticated', 'public.regulars_removed', 'INSERT')
     or has_table_privilege('authenticated', 'public.regulars_removed', 'DELETE') then
    raise exception 'FAIL: regulars_removed is written only through remove_regular';
  end if;
  if has_function_privilege('anon', 'public.notify_regulars_about_task(uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.remove_regular(uuid)', 'EXECUTE') then
    raise exception 'FAIL: signed-out callers must not reach the regulars functions';
  end if;

  -- The heart: remove v_gone. Only for a real person, never yourself.
  perform pg_temp.become(v_poster);
  if (public.remove_regular(v_gone) ->> 'removed')::boolean is not true then
    raise exception 'FAIL: remove_regular should say removed';
  end if;
  begin
    perform public.remove_regular(v_poster);
    v_err := null;
  exception when raise_exception then v_err := sqlerrm;
  end;
  if v_err is null then
    raise exception 'FAIL: removing yourself should be refused';
  end if;
  -- The poster reads their own removal (the myRegulars read); someone else does not see it.
  if (select count(*) from public.regulars_removed where worker_id = v_gone) <> 1 then
    raise exception 'FAIL: the poster should read their own removal';
  end if;
  perform pg_temp.become(v_a);
  if exists (select 1 from public.regulars_removed where poster_id = v_poster) then
    raise exception 'FAIL: another person must not read the poster''s removals';
  end if;

  -- The single notify first tells v_b.
  perform pg_temp.become(v_poster);
  perform public.notify_helper_about_task(v_open, v_b);

  -- Only the poster, only an open task.
  perform pg_temp.become(v_a);
  begin
    perform public.notify_regulars_about_task(v_open);
    v_err := null;
  exception when raise_exception then v_err := sqlerrm;
  end;
  if v_err is null then
    raise exception 'FAIL: only the poster may send their task to their regulars';
  end if;
  perform pg_temp.become(v_poster);
  begin
    perform public.notify_regulars_about_task(v_closed);
    v_err := null;
  exception when raise_exception then v_err := sqlerrm;
  end;
  if v_err is null then
    raise exception 'FAIL: a task that is not open cannot be sent';
  end if;

  -- One tap: A is told, B already was, the blocked regular is skipped, the removed one is not a regular.
  v_res := public.notify_regulars_about_task(v_open);
  if (v_res ->> 'sent')::int <> 1 or (v_res ->> 'already')::int <> 1 or (v_res ->> 'skipped')::int <> 1
     or (v_res ->> 'total')::int <> 3 then
    raise exception 'FAIL: expected sent 1, already 1, skipped 1, total 3, got %', v_res;
  end if;

  -- A second tap tells nobody twice.
  v_res := public.notify_regulars_about_task(v_open);
  if (v_res ->> 'sent')::int <> 0 or (v_res ->> 'already')::int <> 2 then
    raise exception 'FAIL: a second tap should send nothing new, got %', v_res;
  end if;

  perform pg_temp.as_admin();
  if (select count(*) from public.notifications n where n.task_id = v_open and n.kind = 'task_shared' and n.user_id = v_a) <> 1
     or (select count(*) from public.notifications n where n.task_id = v_open and n.kind = 'task_shared' and n.user_id = v_b) <> 1 then
    raise exception 'FAIL: A and B should each have exactly one task_shared notice';
  end if;
  if exists (select 1 from public.notifications n where n.task_id = v_open and n.user_id in (v_blocked, v_gone, v_stranger)) then
    raise exception 'FAIL: blocked, removed and never-hired people must not be told';
  end if;

  -- A newer finished job brings a removed regular back.
  -- Later than the removal: both run in this one transaction, where now() is the same moment (a real job finishes in
  -- its own transaction, always after the removal).
  perform pg_temp.finished_job(v_poster, v_gone, now() + interval '1 minute');
  if not exists (select 1 from private.regulars_of(v_poster, 50) r where r.worker_id = v_gone) then
    raise exception 'FAIL: a newer finished job should bring a removed regular back';
  end if;
  if exists (select 1 from private.regulars_of(v_poster, 50) r where r.worker_id = v_stranger) then
    raise exception 'FAIL: someone never hired is not a regular';
  end if;

  -- The daily cap: with 200 notices in the last day, nothing more is sent and the poster is told why.
  with t as (
    insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
    select v_poster, 'services', 'nar cap ' || g, 20000, 60 from generate_series(1, 200) g
    returning id
  )
  insert into public.task_helper_notices (task_id, worker_id, poster_id)
  select t.id, v_stranger, v_poster from t;
  perform pg_temp.become(v_poster);
  begin
    perform public.notify_regulars_about_task(
      (select id from public.tasks where poster_id = v_poster and title = 'nar cap 1'));
    v_err := null;
  exception when raise_exception then v_err := sqlerrm;
  end;
  if v_err is null or v_err not like '%Try again tomorrow%' then
    raise exception 'FAIL: over the daily cap the tap should be refused with a plain message, got %', coalesce(v_err, 'no error');
  end if;
  perform pg_temp.as_admin();

  raise notice 'notify_all_regulars: all checks passed';
end;
$$;

rollback;
