-- Migration 327 (task 1.31 row F): a Plan B refund marks the cancelled task refunded, and closing an open task tells
-- the workers whose offers were still out.
--
-- One transaction, rolled back, so no rows are left behind.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/flow_fixes_327.test.sql

begin;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_worker uuid := gen_random_uuid();
  v_other  uuid := gen_random_uuid();
  v_task   uuid;
  v_open   uuid;
  v_hold   uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'test+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_worker), (v_other)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_poster, 'Flow Poster'), (v_worker, 'Flow Worker'), (v_other, 'Flow Other')
  on conflict (id) do nothing;

  -- ---- 1. a refunded hold marks its cancelled task -----------------------------------------------------------
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Flow refund mark', 10000, 60) returning id into v_task;
  update public.tasks set status = 'CANCELLED', completed_at = now() where id = v_task;
  insert into public.task_holds (id, task_id, poster_id, worker_id, provider, status, offer_minor, charged_minor,
                                 fee_minor, commission_minor, worker_share_minor, refund_minor, paid_at)
  values (v_hold, v_task, v_poster, v_worker, 'simulated', 'refund_asked', 10000, 10300, 300, 1000, 9000, 10300, now());
  assert (select wallet_refunded_at from public.tasks where id = v_task) is null, 'not marked while the refund is only asked';

  update public.task_holds set status = 'refunded', settled_at = now() where id = v_hold;
  assert (select wallet_refunded_at from public.tasks where id = v_task) is not null,
    'FAIL: a refunded hold must mark the cancelled task refunded (the closed card said "being processed" for ever)';

  -- ---- 2. closing an open task tells each worker with an offer out -------------------------------------------
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Flow close with offers', 10000, 60) returning id into v_open;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_open, v_worker, 10000, 60), (v_open, v_other, 12000, 60);
  delete from public.notifications where task_id = v_open;

  update public.tasks set status = 'CANCELLED', completed_at = now() where id = v_open;
  assert (select count(*) from public.notifications where task_id = v_open and user_id = v_worker and kind = 'cancelled') = 1,
    'FAIL: a worker with an offer out must be told the task closed';
  assert (select count(*) from public.notifications where task_id = v_open and user_id = v_other and kind = 'cancelled') = 1,
    'FAIL: every worker with an offer out must be told';
end;
$$;

rollback;
