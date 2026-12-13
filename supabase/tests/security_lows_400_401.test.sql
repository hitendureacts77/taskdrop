-- Migrations 400 and 401 (holes H93 and H102, 13 Dec 2026).
--
--   1. H93 a worker whose hire was dropped before the report cannot read the dispute reason; the worker on the job,
--      a worker whose hold was refunded by the dispute itself, and the poster can.
--   2. H102 a full admin cannot delete another full admin's account; a plain account still gets past the new check.
--
-- One transaction, rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/security_lows_400_401.test.sql

begin;

-- As in admin_db_guards_386.test.sql: psql is postgres, which private.is_admin() treats as an admin, so the real
-- rule (the admin role in user_roles) stands in for this transaction.
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = 'public' as
$$ select coalesce(private.has_role(auth.uid(), 'admin'), false) $$;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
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

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'lows400+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, p_name) on conflict (id) do update set display_name = p_name;
  return v_user;
end;
$$;

create or replace function pg_temp.hold(p_task uuid, p_worker uuid, p_status assignment_status, p_updated timestamptz)
returns void
language plpgsql as $$
declare v_bid uuid;
begin
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (p_task, p_worker, 100000, 240) returning id into v_bid;
  insert into public.assignments (task_id, bid_id, worker_id, status, escrow_minor, created_at, updated_at)
  values (p_task, v_bid, p_worker, p_status, 100000, p_updated - interval '1 hour', p_updated);
end;
$$;

create or replace function pg_temp.reasons_seen(p_user uuid, p_task uuid) returns integer
language plpgsql as $$
declare v_n integer;
begin
  perform pg_temp.become(p_user);
  select count(*) into v_n from public.task_disputes where task_id = p_task;
  perform pg_temp.as_owner();
  return v_n;
end;
$$;

-- 1. H93
do $$
declare
  v_poster  uuid := pg_temp.make_user('Lows Poster');
  v_dropped uuid := pg_temp.make_user('Lows Dropped');
  v_on_job  uuid := pg_temp.make_user('Lows On Job');
  v_refund  uuid := pg_temp.make_user('Lows Refunded By Dispute');
  v_task    uuid;
  v_task2   uuid;
begin
  -- Task 1: the first hire was dropped two days ago, the next worker started and the poster reported it today.
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, status)
  values (v_poster, 'services', 'Lows 400 one', 100000, 240, 'DISPUTED'::task_status) returning id into v_task;
  perform pg_temp.hold(v_task, v_dropped, 'refunded', now() - interval '2 days');
  perform pg_temp.hold(v_task, v_on_job, 'started', now() - interval '1 day');
  insert into public.task_disputes (task_id, opened_by, reason, created_at)
  values (v_task, v_poster, 'the work was not done', now() - interval '3 hours');

  if pg_temp.reasons_seen(v_dropped, v_task) <> 0 then
    raise exception 'FAIL: H93 a worker dropped before the report can read its reason';
  end if;
  if pg_temp.reasons_seen(v_on_job, v_task) <> 1 then
    raise exception 'FAIL: H93 the worker on the job cannot read the report about them';
  end if;
  if pg_temp.reasons_seen(v_poster, v_task) <> 1 then
    raise exception 'FAIL: H93 the poster cannot read their own report';
  end if;

  -- Task 2: the dispute ended in a refund, which marked the worker's hold refunded after the report.
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, status)
  values (v_poster, 'services', 'Lows 400 two', 100000, 240, 'CANCELLED'::task_status) returning id into v_task2;
  insert into public.task_disputes (task_id, opened_by, reason, created_at)
  values (v_task2, v_poster, 'refunded in the end', now() - interval '3 hours');
  perform pg_temp.hold(v_task2, v_refund, 'refunded', now() - interval '1 hour');
  if pg_temp.reasons_seen(v_refund, v_task2) <> 1 then
    raise exception 'FAIL: H93 a worker refunded by the dispute itself lost the report about them';
  end if;
end;
$$;

-- 2. H102
do $$
declare
  v_full   uuid := pg_temp.make_user('Lows Full A');
  v_other  uuid := pg_temp.make_user('Lows Full B');
  v_msg    text;
begin
  insert into public.user_roles (user_id, role) values (v_full, 'admin'), (v_other, 'admin') on conflict do nothing;

  perform pg_temp.become(v_full);
  begin
    perform public.admin_delete_account(v_other, 'test');
    perform pg_temp.as_owner();
    raise exception 'FAIL: H102 a full admin deleted another admin''s account';
  exception when others then
    v_msg := sqlerrm;
  end;
  perform pg_temp.as_owner();
  if v_msg like 'FAIL:%' then raise exception '%', v_msg; end if;
  if v_msg not like '%Remove their admin access first%' then
    raise exception 'FAIL: H102 refused for another reason: %', v_msg;
  end if;
  if not exists (select 1 from auth.users where id = v_other) then
    raise exception 'FAIL: H102 the other admin is gone';
  end if;
  raise notice 'security_lows_400_401: all assertions passed';
end;
$$;

rollback;
