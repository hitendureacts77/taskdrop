-- What a profile says about a person's experience, and no "verified" mark (migration 438, the owner's answer of 19 Dec).
--
-- What is asserted, read by a different signed-in person:
--   1. public_profile_stats has exactly four numbers and no `verified`, even with an active payout account.
--   2. Nothing about the payout account leaks.
--   3. workers_jobs_done counts only finished, paid jobs, the same number as the profile, and leaves others out.
--   4. anon can call neither.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/profile_experience_438.test.sql

begin;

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

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

do $$
declare
  v_helper  uuid := pg_temp.make_user('Busy Helper');
  v_fresh   uuid := pg_temp.make_user('New Helper');
  v_poster  uuid := pg_temp.make_user('Looking Customer');
  v_status  text;
  v_task    uuid;
  v_bid     uuid;
  v_out     jsonb;
  v_jobs    jsonb;
  v_failed  integer := 0;
begin
  insert into public.wallets (user_id) values (v_helper), (v_fresh), (v_poster) on conflict (user_id) do nothing;
  insert into public.payout_accounts (user_id, provider, provider_account_id, status, method, method_hint, status_note)
  values (v_helper, 'simulated', 'acc_test_438', 'active', 'upi', 'ab***@ok', 'kyc done');

  -- Two finished and paid jobs, and one still going.
  foreach v_status in array array['COMPLETED', 'AUTO_COMPLETED', 'WORK_DONE'] loop
    insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
    values (v_poster, 'services', 'experience ' || v_status, 100000, 240) returning id into v_task;
    insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
    values (v_task, v_helper, 100000, 240) returning id into v_bid;
    insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, status)
    values (v_task, v_bid, v_helper, 103000, (case when v_status = 'WORK_DONE' then 'started' else 'released' end)::public.assignment_status);
    update public.tasks set status = v_status::public.task_status where id = v_task;
  end loop;

  perform pg_temp.become(v_poster);
  v_out := public.public_profile_stats(v_helper);
  select coalesce(jsonb_object_agg(worker_id, jobs_done), '{}') into v_jobs
    from public.workers_jobs_done(array[v_helper, v_fresh]);
  perform set_config('role', 'postgres', true);

  assert (select array_agg(k order by k) from jsonb_object_keys(v_out) k)
       = array['jobsDone', 'leftAfterStart', 'tasksCompletedAsPoster', 'tasksPosted'],
    format('public_profile_stats has exactly four numbers: %s', v_out);
  assert v_out::text not like '%acc_test_438%' and v_out::text not like '%ab***%' and v_out::text not ilike '%upi%'
     and v_out::text not like '%kyc%', format('payout details leaked: %s', v_out);
  assert (v_out ->> 'jobsDone')::int = 2, format('two finished, paid jobs: %s', v_out);
  assert v_jobs = jsonb_build_object(v_helper, 2), format('the offers list has the same number, nobody else: %s', v_jobs);

  perform set_config('role', 'anon', true);
  begin
    perform public.public_profile_stats(v_helper);
  exception when insufficient_privilege then v_failed := v_failed + 1;
  end;
  begin
    perform public.workers_jobs_done(array[v_helper]);
  exception when insufficient_privilege then v_failed := v_failed + 1;
  end;
  perform set_config('role', 'postgres', true);
  assert v_failed = 2, 'anon must not be able to read either';

  raise notice 'profile_experience_438: all checks passed';
end;
$$;

rollback;
