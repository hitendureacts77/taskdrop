-- Staff cancel an Overdue task with everything back to the customer (migration 381, plan 1.41 decision 1).
--
-- A started task whose worker is late (private.worker_is_late, 335): Admin and Finance may cancel it through
-- admin_cancel_task_with_refund; the whole hold goes back (offer + service fee), the worker gets nothing, no fine.
-- Sales, Support and Viewer may not. Not late = the old answer. Sent work or a dispute = Disputes. A second press
-- moves nothing. One transaction, rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/admin_cancel_overdue_381.test.sql

begin;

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

create or replace function pg_temp.try(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end;
$$;

create or replace function pg_temp.hold_of(p_task uuid) returns public.task_holds
language plpgsql as $$
declare
  v_hold public.task_holds;
begin
  perform pg_temp.as_owner();
  select * into v_hold from public.task_holds where task_id = p_task order by created_at desc limit 1;
  return v_hold;
end;
$$;

-- A paid hire whose worker has started. p_late: the agreed date passed an hour ago (paid two days ago, on time).
create or replace function pg_temp.started(p_poster uuid, p_worker uuid, p_title text, p_late boolean) returns uuid
language plpgsql as $$
declare
  v_task uuid;
  v_bid  uuid;
  v_hold public.task_holds;
begin
  perform pg_temp.as_owner();
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (p_poster, 'services', p_title, 100000, 240) returning id into v_task;
  perform pg_temp.become(p_worker);
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, p_worker, 200000, 240) returning id into v_bid;
  perform pg_temp.become(p_poster);
  perform public.lock_bid(v_bid);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'postgres', true);
  select * into v_hold from public.task_holds where task_id = v_task and status = 'awaiting_payment';
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/' || v_hold.id);
  perform public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor);
  perform pg_temp.become(p_worker);
  perform public.start_task(v_task);
  perform pg_temp.as_owner();
  if p_late then
    update public.tasks
       set due_at = now() - interval '1 hour', funded_at = now() - interval '2 days', status = 'OVERDUE'
     where id = v_task;
  else
    update public.tasks set due_at = now() + interval '1 day' where id = v_task;
  end if;
  return v_task;
end;
$$;

do $$
declare
  v_admin   uuid := gen_random_uuid();
  v_finance uuid := gen_random_uuid();
  v_support uuid := gen_random_uuid();
  v_sales   uuid := gen_random_uuid();
  v_viewer  uuid := gen_random_uuid();
  v_poster  uuid := gen_random_uuid();
  v_worker  uuid := gen_random_uuid();
  v_task    uuid;
  v_hold    public.task_holds;
  v_after   public.task_holds;
  v_row     public.tasks;
  v_err     text;
  v_who     uuid;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'late381+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_admin), (v_finance), (v_support), (v_sales), (v_viewer), (v_poster), (v_worker)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_admin, 'L Admin'), (v_finance, 'L Finance'), (v_support, 'L Support'), (v_sales, 'L Sales'),
         (v_viewer, 'L Viewer'), (v_poster, 'L Customer'), (v_worker, 'L Worker')
  on conflict (id) do nothing;
  insert into public.user_roles (user_id, role)
  select u, 'admin' from unnest(array[v_admin, v_finance, v_support, v_sales, v_viewer]) u on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role)
  values (v_finance, 'finance'), (v_support, 'support'), (v_sales, 'sales'), (v_viewer, 'viewer')
  on conflict (user_id) do update set staff_role = excluded.staff_role;
  update public.settings set value = 'true'::jsonb where key = 'admin_require_mfa';

  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.plan_b_save_payee(v_worker, 'simulated', 'acc_late381_worker', 'active', 'upi', 'UPI ••••@okaxis');

  -- ---- an overdue task: only money staff with the authenticator code -----------------------
  v_task := pg_temp.started(v_poster, v_worker, 'late 381 admin', true);
  perform pg_temp.as_owner();
  assert private.worker_is_late((select t from public.tasks t where t.id = v_task)), 'setup: the worker must be late';
  foreach v_who in array array[v_support, v_sales, v_viewer] loop
    perform pg_temp.become(v_who);
    v_err := pg_temp.try(format('select public.admin_cancel_task_with_refund(%L, ''late'')', v_task));
    assert coalesce(v_err, '') like '%staff role%', format('a non-money role cancelled an overdue task (%s)', v_err);
  end loop;
  perform pg_temp.become(v_admin, 'aal1');
  v_err := pg_temp.try(format('select public.admin_cancel_task_with_refund(%L, ''late'')', v_task));
  assert coalesce(v_err, '') like '%authenticator%', format('cancelled without the authenticator code (%s)', v_err);
  perform pg_temp.become(v_admin);
  v_err := pg_temp.try(format('select public.admin_cancel_task_with_refund(%L, ''  '')', v_task));
  assert coalesce(v_err, '') like '%why%', format('cancelled without a reason (%s)', v_err);
  assert (pg_temp.hold_of(v_task)).status = 'held', 'a refused cancel moves no money';

  -- ---- Admin: everything back, nothing to the worker, no fine ----------------------------------
  perform pg_temp.become(v_admin);
  v_row := public.admin_cancel_task_with_refund(v_task, 'worker never came, customer asked on support chat');
  assert v_row.status = 'CANCELLED', format('the task is %s after the cancel', v_row.status);
  v_hold := pg_temp.hold_of(v_task);
  assert v_hold.status = 'refund_asked' and v_hold.refund_minor = v_hold.charged_minor
     and coalesce(v_hold.release_minor, 0) = 0 and v_hold.release_key is null,
    format('the customer gets everything back: %s, refund %s of %s, worker %s',
           v_hold.status, v_hold.refund_minor, v_hold.charged_minor, v_hold.release_minor);
  assert v_hold.charged_minor > 200000, 'the refund includes the service fee';
  assert (select penalty_or_refund_minor from public.cancellations_log where task_id = v_task) = 0, 'no fine is logged';
  assert (select status from public.assignments where task_id = v_task order by created_at desc limit 1) = 'refunded',
    'the hire ends';
  assert exists (select 1 from public.admin_audit_log where action = 'cancel_task_with_refund' and target_id = v_task::text
                   and detail like '%worker late%'),
    'the cancel leaves an audit row that says the worker was late';
  assert exists (select 1 from public.notifications where user_id = v_worker and task_id = v_task and kind = 'admin_cancelled'
                   and body like '%not paid%'),
    'the late worker is told they are not paid';
  assert exists (select 1 from public.notifications where user_id = v_poster and task_id = v_task and kind = 'admin_cancelled'),
    'the customer is told';

  -- ---- a second press moves nothing ----------------------------------------------------------
  perform pg_temp.become(v_admin);
  v_err := pg_temp.try(format('select public.admin_cancel_task_with_refund(%L, ''again'')', v_task));
  assert coalesce(v_err, '') like '%already closed%', format('cancelled twice (%s)', v_err);
  v_after := pg_temp.hold_of(v_task);
  assert v_after.status = v_hold.status and v_after.refund_minor = v_hold.refund_minor and v_after.asked_at = v_hold.asked_at,
    'the second press changed the hold';
  assert (select count(*) from public.cancellations_log where task_id = v_task) = 1, 'the second press logged again';

  -- ---- Finance may too -----------------------------------------------------------------------
  v_task := pg_temp.started(v_poster, v_worker, 'late 381 finance', true);
  perform pg_temp.become(v_finance);
  perform public.admin_cancel_task_with_refund(v_task, 'worker late');
  v_hold := pg_temp.hold_of(v_task);
  assert v_hold.status = 'refund_asked' and v_hold.refund_minor = v_hold.charged_minor, 'finance: everything back';

  -- ---- not overdue: the old answer, no money moves -------------------------------------------
  v_task := pg_temp.started(v_poster, v_worker, 'late 381 on time', false);
  perform pg_temp.become(v_admin);
  v_err := pg_temp.try(format('select public.admin_cancel_task_with_refund(%L, ''on time'')', v_task));
  assert coalesce(v_err, '') like '%already started%', format('cancelled a task whose worker is on time (%s)', v_err);
  assert (pg_temp.hold_of(v_task)).status = 'held', 'an on-time task keeps its money held';

  -- ---- overdue but the worker sent proof: Disputes -------------------------------------------
  v_task := pg_temp.started(v_poster, v_worker, 'late 381 proof', true);
  insert into public.task_proofs (task_id, worker_id, summary, files)
  values (v_task, v_worker, 'Sent the work just now', '[]'::jsonb);
  perform pg_temp.become(v_admin);
  v_err := pg_temp.try(format('select public.admin_cancel_task_with_refund(%L, ''proof'')', v_task));
  assert coalesce(v_err, '') like '%Disputes%', format('cancelled a task with proof sent (%s)', v_err);
  assert (pg_temp.hold_of(v_task)).status = 'held', 'proof: the money stays held';

  -- ---- disputed: Disputes --------------------------------------------------------------------
  v_task := pg_temp.started(v_poster, v_worker, 'late 381 dispute', true);
  perform pg_temp.become(v_worker);
  insert into public.task_proofs (task_id, worker_id, summary, files)
  values (v_task, v_worker, 'Finished the work as agreed', '[]'::jsonb);
  perform public.mark_work_done(v_task);
  perform pg_temp.become(v_poster);
  perform public.open_dispute(v_task, 'late 381: not happy');
  perform pg_temp.become(v_admin);
  v_err := pg_temp.try(format('select public.admin_cancel_task_with_refund(%L, ''dispute'')', v_task));
  assert coalesce(v_err, '') like '%Disputes%', format('cancelled a disputed task (%s)', v_err);
  assert (pg_temp.hold_of(v_task)).status = 'held', 'dispute: the money stays held';

  raise notice 'admin_cancel_overdue_381: all checks passed';
end;
$$;

rollback;
