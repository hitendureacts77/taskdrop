-- How many times a worker left a task after starting it (migration 340, plan 1.40 F).
--
-- Counts: the worker leaves a started task, on time or late. Does not count: leaving before the start, the customer
-- cancelling, staff refunding a report, a suspension. Anyone signed in reads the number and nothing else about it;
-- nobody can change it.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/left_after_start_340.test.sql
-- Rolls back; leaves nothing behind.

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
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- A task by p_poster with p_worker hired and the payment held; started when p_start.
create or replace function pg_temp.hired(p_poster uuid, p_worker uuid, p_start boolean) returns uuid
language plpgsql as $$
declare
  v_task uuid;
  v_bid  uuid;
  v_hold public.task_holds;
begin
  perform pg_temp.as_operator();
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (p_poster, 'services', 'Left after start', 100000, 240) returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, p_worker, 100000, 240) returning id into v_bid;
  perform pg_temp.become(p_poster);
  perform public.lock_bid(v_bid);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'postgres', true);
  select * into v_hold from public.task_holds where task_id = v_task and status = 'awaiting_payment';
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/' || v_hold.id);
  perform public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor);
  if p_start then
    perform pg_temp.become(p_worker);
    perform public.start_task(v_task);
  end if;
  perform pg_temp.as_operator();
  return v_task;
end;
$$;

-- The count as another signed-in person reads it.
create or replace function pg_temp.seen(p_viewer uuid, p_worker uuid) returns int
language plpgsql as $$
declare
  v_n int;
begin
  perform pg_temp.become(p_viewer);
  v_n := (public.public_profile_stats(p_worker) ->> 'leftAfterStart')::int;
  perform pg_temp.as_operator();
  return v_n;
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_worker uuid := gen_random_uuid();
  v_other  uuid := gen_random_uuid();
  v_task   uuid;
  v_who    uuid;
  v_sql    text;
  v_rows   int;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'left+' || u.id || '@taskdrop.test', '', now(), now(), now()
    from (values (v_poster), (v_worker), (v_other)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_poster, 'Left Customer'), (v_worker, 'Left Worker'), (v_other, 'Other Worker')
  on conflict (id) do nothing;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.plan_b_save_payee(v_worker, 'simulated', 'acc_left_worker', 'active', 'upi', 'UPI ••••@okaxis');
  perform public.plan_b_save_payee(v_other, 'simulated', 'acc_left_other', 'active', 'upi', 'UPI ••••@okaxis');
  perform pg_temp.as_operator();

  assert pg_temp.seen(v_poster, v_worker) = 0, 'a new worker has left nothing';

  -- ---- does not count ------------------------------------------------------------------
  v_task := pg_temp.hired(v_poster, v_worker, false);
  perform pg_temp.become(v_worker);
  perform public.cancel_task(v_task);
  assert pg_temp.seen(v_poster, v_worker) = 0, 'leaving before the start must not count';

  v_task := pg_temp.hired(v_poster, v_worker, true);
  perform pg_temp.become(v_poster);
  perform public.cancel_task(v_task);
  assert pg_temp.seen(v_poster, v_worker) = 0, 'the customer cancelling must not count';

  -- A report decided for the customer, as the staff functions log it.
  v_task := pg_temp.hired(v_poster, v_worker, true);
  update public.tasks set status = 'DISPUTED' where id = v_task;
  insert into public.cancellations_log (task_id, cancelled_by, reason, phase, penalty_or_refund_minor)
  values (v_task, 'poster', 'normal', 'DISPUTED', 0);
  assert pg_temp.seen(v_poster, v_worker) = 0, 'a report must not count';

  -- ---- counts --------------------------------------------------------------------------
  v_task := pg_temp.hired(v_poster, v_worker, true);
  perform pg_temp.become(v_worker);
  perform public.cancel_task(v_task);
  assert pg_temp.seen(v_poster, v_worker) = 1, 'leaving after the start must count';
  assert (select status from public.tasks where id = v_task) = 'OPEN', 'the task still opens again';

  v_task := pg_temp.hired(v_poster, v_worker, true);
  update public.tasks set status = 'OVERDUE' where id = v_task;
  perform pg_temp.become(v_worker);
  perform public.cancel_task(v_task);
  assert pg_temp.seen(v_poster, v_worker) = 2, 'leaving a late task must count';

  assert pg_temp.seen(v_worker, v_worker) = 2, 'the worker sees the same number';
  assert pg_temp.seen(v_poster, v_other) = 0 and pg_temp.seen(v_other, v_poster) = 0, 'nobody else gets the count';

  -- A suspension is staff's doing: neither the hired task nor the started one counts.
  perform pg_temp.hired(v_poster, v_other, false);
  perform pg_temp.hired(v_poster, v_other, true);
  insert into public.user_suspensions (user_id, reason) values (v_other, 'left test');
  assert pg_temp.seen(v_poster, v_other) = 0, 'a suspension must not count';

  -- ---- nobody can change it ------------------------------------------------------------
  foreach v_who in array array[v_worker, v_poster] loop
    foreach v_sql in array array[
      format('update public.cancellations_log set left_by = null where left_by = %L', v_worker),
      format('delete from public.cancellations_log where left_by = %L', v_worker),
      format('insert into public.cancellations_log (task_id, cancelled_by, phase, left_by) values (%L, ''worker'', ''TASK_STARTED'', %L)', v_task, v_worker)
    ] loop
      perform pg_temp.become(v_who);
      begin
        execute v_sql;
        get diagnostics v_rows = row_count;
        perform pg_temp.as_operator();
        assert v_rows = 0, format('an app user changed the log: %s', v_sql);
      exception when insufficient_privilege then
        perform pg_temp.as_operator();
      end;
    end loop;
  end loop;
  assert pg_temp.seen(v_poster, v_worker) = 2, 'the count must be unchanged';

  -- Who left which task is for staff only. (The SQL prompt counts as an admin, so this reads the rule, not the rows.)
  assert (select array_agg(p.policyname::text) from pg_policies p
           where p.schemaname = 'public' and p.tablename = 'cancellations_log' and p.permissive = 'PERMISSIVE')
       = array['cancel_log_admin_select'], 'only staff may read cancellations_log';

  raise notice 'left_after_start_340: all checks passed';
end;
$$;

rollback;
