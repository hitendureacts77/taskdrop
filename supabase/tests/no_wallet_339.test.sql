-- No wallet (migration 339).
--
-- Pay per task is the only money flow. This checks that the old wallet doors are shut and that a task paid
-- before pay per task (funded_via = 'wallet', no task_holds row) can still be closed the old way.
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/no_wallet_339.test.sql

begin;

-- As in role_doors.test.sql: psql is postgres, which private.is_admin() treats as an admin, so the real rule
-- (the admin role in user_roles) stands in for this transaction.
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = 'public' as
$$ select coalesce(private.has_role(auth.uid(), 'admin'), false) $$;

create or replace function pg_temp.become(p_user uuid, p_aal text default 'aal2') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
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

-- null when the statement ran; otherwise the error message.
create or replace function pg_temp.try(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end;
$$;

-- ---- 1. the wallet functions are switched off, the switch is fixed ---------------------------------
do $$
declare
  v_fn  text;
  v_err text;
begin
  foreach v_fn in array array[
    'public.pay_task_from_wallet(gen_random_uuid())', 'public.set_default_payout_destination(gen_random_uuid())',
    'public.save_payout_profile(''x'', ''ABCDE1234F'')',
    'private.fund_task_from_wallet(gen_random_uuid())', 'private.move_card_payment_to_wallet(gen_random_uuid())'
  ] loop
    if coalesce(pg_temp.try('select ' || v_fn), '') not like 'There is no wallet any more%' then
      raise exception 'FAIL: % should refuse (339)', v_fn;
    end if;
  end loop;
  if public.settle_my_cleared_earnings() <> 0 or public.settle_cleared_earnings() <> 0
     or exists (select 1 from public.my_payout_profile()) then
    raise exception 'FAIL: the old wallet reads should answer nothing (339)';
  end if;

  -- Names the old app's server code still mentions: they refuse everyone, the owner too.
  foreach v_fn in array array[
    'public.request_withdrawal(10000, ''x@upi'')', 'public.claim_payout_for_sending(gen_random_uuid())',
    'public.record_payout_sent(gen_random_uuid(), ''x'', ''UPI'')',
    'public.record_payout_status(gen_random_uuid(), ''x'', ''processed'')',
    'public.cancel_withdrawal(gen_random_uuid())', 'public.admin_mark_payout(gen_random_uuid(), ''paid'')',
    'public.admin_set_payout_method(''manual'')', 'public.settle_payout(gen_random_uuid(), ''paid'')',
    'public.unclaim_payout(gen_random_uuid(), ''x'')', 'public.fail_unsent_payout(gen_random_uuid(), ''x'')',
    'public.save_payout_fund_account(gen_random_uuid(), ''x'', ''y'')'
  ] loop
    if coalesce(pg_temp.try('select ' || v_fn), '') not like 'Withdrawals have closed%' then
      raise exception 'FAIL: % should refuse (339)', v_fn;
    end if;
  end loop;

  -- A saved segment that filters on wallet money reaches nobody, not everybody.
  if exists (select 1 from private.crm_segment_ids('{"min_wallet_minor": 0, "include_suspended": true}'::jsonb)) then
    raise exception 'FAIL: a wallet segment still matches people';
  end if;

  if not private.plan_b_on() then
    raise exception 'FAIL: pay per task should always be on';
  end if;
  if (select value from public.settings where key = 'money_flow') is distinct from to_jsonb('plan_b'::text) then
    raise exception 'FAIL: money_flow should be plan_b';
  end if;
  v_err := pg_temp.try($q$update public.settings set value = to_jsonb('wallet'::text) where key = 'money_flow'$q$);
  if v_err is null then
    raise exception 'FAIL: money_flow could be switched back to the wallet';
  end if;
end;
$$;

-- ---- 2. the money sweep and the payout table ------------------------------------------------
do $$
declare
  v_user uuid := gen_random_uuid();
  v_err  text;
begin
  if exists (select 1 from cron.job where jobname = 'settle-cleared-often') then
    raise exception 'FAIL: settle-cleared-often should be unscheduled';
  end if;
  if (select max_gap from private.cron_jobs where job = 'settle-cleared-often') <> interval '100 years' then
    raise exception 'FAIL: the settle-cleared-often row should keep a 100 year max_gap';
  end if;
  if exists (select 1 from private.stopped_cron_jobs() s where s.job = 'settle-cleared-often') then
    raise exception 'FAIL: settle-cleared-often must never show as stopped';
  end if;

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'nowallet+' || v_user || '@taskdrop.test', '', now(), now(), now());
  perform pg_temp.become(v_user);
  v_err := pg_temp.try(format('insert into public.payout_destinations (user_id, kind, label) values (%L, ''upi'', ''x'')', v_user));
  perform pg_temp.as_owner();
  if v_err is null then
    raise exception 'FAIL: a person could write payout_destinations';
  end if;
end;
$$;

-- ---- 3. a task paid before pay per task can still be closed -------------------------------------
-- Inserted directly: funded_via = 'wallet', funded_at set, an assignment, and no task_holds row.
create or replace function pg_temp.legacy_task(p_poster uuid, p_worker uuid, p_status text, p_assign text) returns uuid
language plpgsql as $$
declare
  v_task uuid;
  v_bid  uuid;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, status, locked_minor,
                            funded_at, funded_via, funded_minor, auto_complete_at)
  values (p_poster, 'services', 'Old wallet task', 100000, 240, p_status::task_status, 100000,
          now(), 'wallet', 103000, now() + interval '3 days')
  returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, p_worker, 100000, 240) returning id into v_bid;
  insert into public.assignments (task_id, bid_id, worker_id, status, escrow_minor)
  values (v_task, v_bid, p_worker, p_assign::assignment_status, 100000);
  return v_task;
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_worker uuid := gen_random_uuid();
  v_admin  uuid := gen_random_uuid();
  v_task   uuid;
  v_status text;
  v_bal    bigint;
  v_clear  bigint;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'nowallet+' || u.id || '@taskdrop.test', '', now(), now(), now()
    from (values (v_poster), (v_worker), (v_admin)) as u(id);
  insert into public.wallets (user_id) values (v_poster), (v_worker) on conflict (user_id) do nothing;
  insert into public.user_roles (user_id, role) values (v_admin, 'admin') on conflict do nothing;

  -- (a) the customer approves: the worker is paid into the old wallet, no hold appears.
  v_task := pg_temp.legacy_task(v_poster, v_worker, 'WORK_DONE', 'started');
  perform pg_temp.become(v_poster);
  perform public.confirm_release(v_task);
  perform pg_temp.as_owner();
  select status::text into v_status from public.tasks where id = v_task;
  select balance_minor + clearing_minor into v_bal from public.wallets where user_id = v_worker;
  if v_status <> 'COMPLETED' then
    raise exception 'FAIL: an old wallet task could not be approved (status %)', v_status;
  end if;
  if coalesce(v_bal, 0) <= 0 then
    raise exception 'FAIL: approving an old wallet task paid the worker nothing';
  end if;
  if exists (select 1 from public.task_holds where task_id = v_task) then
    raise exception 'FAIL: approving an old wallet task opened a hold';
  end if;

  -- (b) the customer cancels after work started: the refund goes back to the old wallet.
  v_task := pg_temp.legacy_task(v_poster, v_worker, 'TASK_STARTED', 'started');
  perform pg_temp.become(v_poster);
  perform public.cancel_task(v_task);
  perform pg_temp.as_owner();
  select status::text into v_status from public.tasks where id = v_task;
  select balance_minor into v_bal from public.wallets where user_id = v_poster;
  if v_status <> 'CANCELLED' then
    raise exception 'FAIL: an old wallet task could not be cancelled (status %)', v_status;
  end if;
  if coalesce(v_bal, 0) <= 0 then
    raise exception 'FAIL: cancelling an old wallet task refunded nothing';
  end if;
  if exists (select 1 from public.task_holds where task_id = v_task) then
    raise exception 'FAIL: cancelling an old wallet task opened a hold';
  end if;

  -- (c) an admin settles a dispute for the customer and for the worker.
  v_task := pg_temp.legacy_task(v_poster, v_worker, 'DISPUTED', 'started');
  select balance_minor into v_bal from public.wallets where user_id = v_poster;
  perform pg_temp.become(v_admin);
  perform public.admin_resolve_dispute(v_task, 'poster', 'old wallet task');
  perform pg_temp.as_owner();
  select status::text into v_status from public.tasks where id = v_task;
  if v_status <> 'CANCELLED' then
    raise exception 'FAIL: a dispute on an old wallet task could not be settled for the customer (status %)', v_status;
  end if;
  if (select balance_minor from public.wallets where user_id = v_poster) <= v_bal then
    raise exception 'FAIL: settling for the customer paid nothing back to the old wallet';
  end if;

  v_task := pg_temp.legacy_task(v_poster, v_worker, 'DISPUTED', 'started');
  select balance_minor + clearing_minor into v_clear from public.wallets where user_id = v_worker;
  perform pg_temp.become(v_admin);
  perform public.admin_resolve_dispute(v_task, 'worker', 'old wallet task');
  perform pg_temp.as_owner();
  select status::text into v_status from public.tasks where id = v_task;
  if v_status <> 'COMPLETED' then
    raise exception 'FAIL: a dispute on an old wallet task could not be settled for the worker (status %)', v_status;
  end if;
  if (select balance_minor + clearing_minor from public.wallets where user_id = v_worker) <= v_clear then
    raise exception 'FAIL: settling for the worker paid nothing to the old wallet';
  end if;
  if exists (select 1 from public.task_holds where task_id = v_task) then
    raise exception 'FAIL: settling an old wallet dispute opened a hold';
  end if;

  raise notice 'no_wallet_339: all assertions passed';
end;
$$;

rollback;
