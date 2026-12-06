-- Migration 331 (plan 1.36): dates that come back after a hire ends, promised hours, more time, a silent worker,
-- paid but not started, auto-hire keeps the date, the time to pay, offers that count again.
--
-- One transaction, rolled back, so no rows are left behind. Everything shares one timestamp, so the test moves
-- dates back by hand to stand for the days between the steps.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/logic_flow_fixes_331.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
end;
$$;

create or replace function pg_temp.refused(p_sql text) returns boolean
language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return true;
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_w1     uuid := gen_random_uuid();
  v_w2     uuid := gen_random_uuid();
  v_task   uuid;
  v_b1     uuid;
  v_b2     uuid;
  v_own    timestamptz := now() + interval '2 days';
  v_later  timestamptz := now() + interval '9 days';
  v_n      integer;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'test+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_w1), (v_w2)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_poster, 'Logic Poster'), (v_w1, 'Logic One'), (v_w2, 'Logic Two')
  on conflict (id) do nothing;

  -- ---- 1 and 8: the hire moved the date; the worker leaves; the customer's date and the other offer come back -----
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, due_at)
  values (v_poster, 'services', 'Logic date back', 10000, 60, v_own) returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes, proposed_due_at)
  values (v_task, v_w1, 10000, 60, v_later) returning id into v_b1;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, v_w2, 11000, 60) returning id into v_b2;
  insert into public.assignments (task_id, bid_id, worker_id, status, escrow_minor) values (v_task, v_b1, v_w1, 'assigned', 10300);
  update public.bids set is_locked = true where id = v_b1;
  update public.tasks set status = 'LOCKED', locked_bid_id = v_b1, locked_minor = 10000 where id = v_task;
  assert (select due_at from public.tasks where id = v_task) = v_later, 'the accepted offer sets the date';
  assert exists (select 1 from public.notifications where task_id = v_task and user_id = v_w2 and kind = 'offer_not_picked'),
    'the other worker is told they were not picked';

  perform pg_temp.become(v_w1);
  perform public.cancel_task(v_task, null);
  assert (select status::text from public.tasks where id = v_task) = 'OPEN', 'the task opens again';
  assert (select due_at from public.tasks where id = v_task) = v_own,
    'FAIL: the customer''s own date must come back when the hire ends';
  assert exists (select 1 from public.notifications where task_id = v_task and user_id = v_w2 and kind = 'offer_open_again'),
    'FAIL: a worker told "your offer is closed" must hear that it counts again';
  assert not exists (select 1 from public.notifications where task_id = v_task and user_id = v_w1 and kind = 'offer_open_again'),
    'the worker who left is not told';

  -- ---- 10: a new date on the open post tells the workers who offered for the old one ----------------------------
  perform pg_temp.become(v_poster);
  perform public.set_task_due(v_task, now() + interval '1 day');
  assert (select count(*) from public.notifications where task_id = v_task and kind = 'date_changed' and user_id = v_w2) = 1,
    'FAIL: a worker whose offer was for the old date must be told';
  assert not exists (select 1 from public.notifications where task_id = v_task and kind = 'date_changed' and user_id = v_w1),
    'an offer with its own date is not affected';

  -- ---- 2: hours promised on a no-date task become its date when the worker starts ---------------------------------
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Logic hours', 10000, 10080) returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes, message)
  values (v_task, v_w1, 10000, 300, E'I can do it.\nEstimated time: 5 hours') returning id into v_b1;
  insert into public.assignments (task_id, bid_id, worker_id, status, escrow_minor) values (v_task, v_b1, v_w1, 'started', 10300);
  update public.bids set is_locked = true where id = v_b1;
  update public.tasks set status = 'LOCKED', locked_bid_id = v_b1, locked_minor = 10000, funded_at = now() where id = v_task;
  assert (select due_at from public.tasks where id = v_task) is null, 'no date before the start';
  update public.tasks set status = 'TASK_STARTED', started_at = now() where id = v_task;
  assert (select due_at from public.tasks where id = v_task) = now() + interval '5 hours',
    'FAIL: the promised hours must count from the start';

  -- ---- 3: more time ---------------------------------------------------------------------------------------------
  update public.tasks set due_at = now() - interval '1 hour', status = 'OVERDUE' where id = v_task;
  delete from public.notifications where task_id = v_task;
  perform pg_temp.become(v_w1);
  assert pg_temp.refused(format('select public.set_task_due(%L, %L)', v_task, v_own)), 'only the customer gives more time';
  perform pg_temp.become(v_poster);
  assert pg_temp.refused(format('select public.set_task_due(%L, null)', v_task)), 'a hired task keeps a date';
  perform public.set_task_due(v_task, v_own);
  assert (select status::text from public.tasks where id = v_task) = 'TASK_STARTED', 'FAIL: more time ends OVERDUE';
  assert (select due_at from public.tasks where id = v_task) = v_own, 'the new date is set';
  assert exists (select 1 from public.notifications where task_id = v_task and user_id = v_w1 and kind = 'more_time'),
    'the worker is told';
  assert not exists (select 1 from public.notifications where task_id = v_task and kind = 'started'),
    'FAIL: more time must not say the worker started';
  assert pg_temp.refused(format('select public.set_task_due(%L, %L)', v_task, now() + interval '1 day')),
    'FAIL: the date can never be moved earlier on a hired worker';

  -- ---- 4: started, no date, silent ---------------------------------------------------------------------------------
  update public.tasks set due_at = null, started_at = now() - interval '2 days' where id = v_task;
  assert pg_temp.refused(format('select public.open_dispute(%L, %L)', v_task, 'silent')), 'too early at 2 days';
  update public.tasks set started_at = now() - interval '4 days' where id = v_task;
  perform public.open_dispute(v_task, 'silent');
  assert (select status::text from public.tasks where id = v_task) = 'DISPUTED',
    'FAIL: the customer must be able to report a silent worker on a task with no date';

  -- ---- 9: a report decided as a refund sends no extra "Task cancelled" ---------------------------------------------
  delete from public.notifications where task_id = v_task;
  update public.tasks set status = 'CANCELLED' where id = v_task;
  assert not exists (select 1 from public.notifications where task_id = v_task and kind = 'cancelled'),
    'FAIL: the decision has its own notice';

  -- ---- 6: auto-hire leaves an offer that asks for a later date to the customer --------------------------------------
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, due_at, assignment_mode)
  values (v_poster, 'services', 'Logic auto', 10000, 60, v_own, 'auto') returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes, proposed_due_at)
  values (v_task, v_w1, 9000, 60, v_later);
  assert (select status::text from public.tasks where id = v_task) = 'OPEN',
    'FAIL: auto-hire must not accept a later date for the customer';

  -- ---- 7: the time to pay starts when the worker can be paid -----------------------------------------------------
  insert into public.payout_accounts (user_id, provider, provider_account_id, status)
  values (v_w2, private.money_provider(), 'acc_logic_' || left(v_w2::text, 8), 'active');
  insert into public.task_holds (task_id, poster_id, worker_id, provider, status, offer_minor, charged_minor,
                                 fee_minor, commission_minor, worker_share_minor, expires_at)
  values (v_task, v_poster, v_w2, private.money_provider(), 'awaiting_payment', 10000, 10300, 300, 1000, 9000, now() + interval '1 hour');
  perform private.plan_b_tell_waiting_posters(v_w2);
  assert (select expires_at from public.task_holds where task_id = v_task) > now() + interval '20 hours',
    'FAIL: the customer gets the full time to pay once paying is possible';

  -- ---- 5 and 11: the timed job ------------------------------------------------------------------------------------
  perform set_config('request.jwt.claims', '', true);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Logic idle', 10000, 60) returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task, v_w1, 10000, 60) returning id into v_b1;
  insert into public.assignments (task_id, bid_id, worker_id, status, escrow_minor) values (v_task, v_b1, v_w1, 'assigned', 10300);
  update public.tasks set status = 'LOCKED', locked_bid_id = v_b1, funded_at = now() - interval '3 days' where id = v_task;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, due_at, flag)
  values (v_poster, 'services', 'Logic red', 10000, 60, now() - interval '1 hour', 'urgent') returning id into v_b2;
  perform public.run_task_reminders();
  select count(*) into v_n from public.notifications where task_id = v_task and kind = 'not_started';
  assert v_n = 2, 'FAIL: both people must hear that a paid task was not started, got ' || v_n;
  perform public.run_task_reminders();
  select count(*) into v_n from public.notifications where task_id = v_task and kind = 'not_started';
  assert v_n = 2, 'told once, got ' || v_n;
  assert (select flag::text from public.tasks where id = v_b2) = 'none', 'FAIL: a post whose time passed is not urgent any more';
end;
$$;

rollback;
