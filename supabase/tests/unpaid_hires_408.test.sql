-- Migration 408 (B21): an unpaid hire gets one reminder and ends after 3 days; money is never touched by a timer.
--
-- What is asserted:
--   1. Before 24 hours: no reminder, nothing ends.
--   2. At 24 hours: one reminder to whoever must act (customer when the worker can be paid, else the worker), once.
--      When the worker then adds their UPI, the customer's own clock starts and they get one reminder too.
--   3. At 3 days unpaid: the task is OPEN, the offer is free, both are told once, a second run does nothing, and the
--      customer can hire again.
--   4. Paid or held money, a wrong-amount payment, an invite payment being taken, an old payment link: never
--      reopened; one admin alert each, not repeated.
--   5. A late payment for an ended (and re-hired) task is refunded and never lands on the new hire; a late payment of
--      the wrong amount raises an admin alert.
--   6. A hire with no hold at all ends after 3 days, and the customer is not told "your worker left".
--   7. A Hunt that takes no more finds tells its poster once and stays open.
--   8. Nothing is reminded while money is paused. Signed-in people and guests cannot call any of it.
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/unpaid_hires_408.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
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

create or replace function pg_temp.post_and_offer(p_poster uuid, p_worker uuid, p_price bigint, p_title text) returns uuid
language plpgsql as $$
declare
  v_task uuid;
  v_bid  uuid;
begin
  perform pg_temp.become(p_poster);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (p_poster, 'services', p_title, p_price, 240) returning id into v_task;
  perform pg_temp.become(p_worker);
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, p_worker, p_price, 240) returning id into v_bid;
  return v_bid;
end;
$$;

create or replace function pg_temp.hire(p_poster uuid, p_worker uuid, p_price bigint, p_title text) returns uuid
language plpgsql as $$
declare
  v_bid uuid := pg_temp.post_and_offer(p_poster, p_worker, p_price, p_title);
begin
  perform pg_temp.become(p_poster);
  perform public.lock_bid(v_bid, 'one_time', p_price);
  perform pg_temp.as_operator();
  return (select task_id from public.bids where id = v_bid);
end;
$$;

create or replace function pg_temp.pay(p_task uuid) returns text
language plpgsql as $$
declare
  v_hold public.task_holds;
begin
  perform pg_temp.as_operator();
  select * into v_hold from public.task_holds where task_id = p_task order by created_at desc limit 1;
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/' || v_hold.id);
  return public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor);
end;
$$;

create or replace function pg_temp.notes(p_user uuid, p_task uuid, p_kind text, p_like text default '%') returns integer
language sql as $$
  select count(*)::integer from public.notifications
   where user_id = p_user and task_id = p_task and kind = p_kind and title like p_like;
$$;

-- As if the hire had been made this long ago.
create or replace function pg_temp.age(p_task uuid, p_ago interval) returns void
language plpgsql as $$
begin
  perform pg_temp.as_operator();
  update public.assignments set created_at = now() - p_ago where task_id = p_task;
  update public.task_holds set created_at = now() - p_ago, expires_at = now() - p_ago + interval '72 hours'
   where task_id = p_task and status in ('awaiting_payment', 'held');
end;
$$;

create or replace function pg_temp.alerts(p_task uuid) returns integer
language sql as $$
  select count(*)::integer from public.admin_alerts where kind = 'hire_money_stuck' and data ->> 'task_id' = p_task::text;
$$;

create or replace function pg_temp.state(p_task uuid) returns text
language sql as $$ select status::text from public.tasks where id = p_task; $$;

-- Both timers, as the server runs them.
create or replace function pg_temp.sweep() returns void
language plpgsql as $$
begin
  perform pg_temp.as_operator();
  perform public.plan_b_expire_unpaid();
  perform private.run_unpaid_hires();
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_worker uuid := gen_random_uuid();
  v_unset  uuid := gen_random_uuid();
  v_price  constant bigint := 100000;
  v_task   uuid;
  v_paid   uuid;
  v_wrong  uuid;
  v_link   uuid;
  v_fund   uuid;
  v_odd    uuid;
  v_bid    uuid;
  v_hold   public.task_holds;
  v_new    public.task_holds;
  v_id     uuid;
  v_role   text;
  v_fn     text;
begin
  perform pg_temp.as_operator();
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'unpaid+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_worker), (v_unset)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_poster, 'Unpaid Poster'), (v_worker, 'Unpaid Worker'), (v_unset, 'Unpaid Unset')
  on conflict (id) do nothing;
  insert into public.settings (key, value) values ('new_account_days', '0'::jsonb), ('new_account_tasks', '0'::jsonb)
  on conflict (key) do update set value = excluded.value;
  update public.settings set value = to_jsonb('plan_b'::text) where key = 'money_flow';
  update public.settings set value = to_jsonb('simulated'::text) where key = 'money_provider';
  update public.settings set value = 'false'::jsonb where key = 'money_paused';
  perform public.plan_b_save_payee(v_worker, 'simulated', 'acc_unpaid_worker', 'active', 'upi', 'UPI ••••@okhdfc');

  assert private.setting_num('plan_b_unpaid_hours', 0) = 72, 'the time to pay is 3 days';

  -- ---- 1 and 2: the customer must pay ---------------------------------------------------------------------------
  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'unpaid customer');
  assert (select expires_at from public.task_holds where task_id = v_task) = now() + interval '72 hours', 'a new hire has 3 days';
  perform pg_temp.age(v_task, interval '23 hours');
  perform pg_temp.sweep();
  assert pg_temp.state(v_task) = 'LOCKED', '1: nothing ends before 24 hours';
  assert pg_temp.notes(v_poster, v_task, 'payee_ready') = 0, '1: no reminder before 24 hours';

  perform pg_temp.age(v_task, interval '24 hours');
  perform pg_temp.sweep();
  perform pg_temp.sweep();
  assert pg_temp.notes(v_poster, v_task, 'payee_ready', 'Still waiting%') = 1, '2: exactly one reminder to the customer';
  assert pg_temp.notes(v_worker, v_task, 'payee_needed') = 0, '2: the worker has nothing to do';
  perform pg_temp.age(v_task, interval '71 hours');
  perform pg_temp.sweep();
  assert pg_temp.state(v_task) = 'LOCKED', '2: still hired just before 3 days';

  -- ---- 3: three days, unpaid ------------------------------------------------------------------------------------
  select * into v_hold from public.task_holds where task_id = v_task;
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/' || v_hold.id);
  perform pg_temp.age(v_task, interval '73 hours');
  perform pg_temp.sweep();
  assert pg_temp.state(v_task) = 'OPEN', '3: the task takes offers again';
  assert (select status from public.task_holds where id = v_hold.id) = 'expired', '3: the hold ended';
  assert not (select is_locked from public.bids where task_id = v_task), '3: the offer is free again';
  assert (select status::text from public.assignments where task_id = v_task) = 'refunded', '3: the hire ended';
  assert (select locked_bid_id is null and locked_minor is null from public.tasks where id = v_task), '3: nothing left of the hire';
  perform pg_temp.sweep();
  assert pg_temp.notes(v_poster, v_task, 'hire_expired') = 1 and pg_temp.notes(v_worker, v_task, 'hire_expired') = 1,
    '3: both told, once';
  assert pg_temp.notes(v_poster, v_task, 'reopened') = 0, '3: not "your worker left"';
  assert pg_temp.alerts(v_task) = 0, '3: no money, no alert';

  -- ---- 5: the old payment arrives after a new hire -----------------------------------------------------------------
  perform pg_temp.become(v_poster);
  perform public.lock_bid((select id from public.bids where task_id = v_task), 'one_time', v_price);
  perform pg_temp.as_operator();
  select * into v_new from public.task_holds where task_id = v_task and status = 'awaiting_payment';
  assert v_new.id is not null and v_new.id <> v_hold.id, '5: hired again with its own hold';
  assert public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, null, v_hold.charged_minor) = 'refund',
    '5: the late payment goes straight back';
  assert (select status = 'refund_asked' and refund_minor = charged_minor from public.task_holds where id = v_hold.id),
    '5: all of it is refunded';
  assert (select status from public.task_holds where id = v_new.id) = 'awaiting_payment', '5: the new hire is not marked paid';
  assert (select funded_at is null from public.tasks where id = v_task), '5: the task is not marked paid';
  -- While that refund is on its way there is money for this task: no timer touches it.
  perform pg_temp.age(v_task, interval '73 hours');
  perform pg_temp.sweep();
  assert pg_temp.state(v_task) = 'LOCKED', '5: not reopened while a refund is on its way';
  perform public.plan_b_claim_move(v_hold.id);
  perform public.plan_b_record_move(v_hold.id, 'refund', true, 'rf_' || v_hold.id);
  perform pg_temp.sweep();
  assert pg_temp.state(v_task) = 'OPEN', '5: once refunded, the unpaid hire ends as usual';

  -- A late payment of the wrong amount cannot refund itself: the team hears at once.
  perform public.plan_b_set_order(v_new.id, 'order_' || v_new.id, 'https://checkout.test/' || v_new.id);
  update public.task_holds set provider_order_id = 'order_' || v_new.id where id = v_new.id;
  assert public.plan_b_mark_paid('order_' || v_new.id, 'pay_' || v_new.id, null, 100) = 'amount_mismatch', '5: wrong amount';
  delete from public.admin_alerts where kind = 'hire_money_stuck' and data ->> 'task_id' = v_task::text;
  perform pg_temp.sweep();
  perform pg_temp.sweep();
  assert pg_temp.alerts(v_task) = 1, '5: one alert for a late payment of the wrong amount';

  -- ---- 2: the worker must add their UPI ----------------------------------------------------------------------------
  v_task := pg_temp.hire(v_poster, v_unset, v_price, 'unpaid worker');
  delete from public.notifications where task_id = v_task;
  perform pg_temp.age(v_task, interval '25 hours');
  perform pg_temp.sweep();
  perform pg_temp.sweep();
  assert pg_temp.notes(v_unset, v_task, 'payee_needed') = 1, '2: exactly one reminder to the worker';
  assert pg_temp.notes(v_poster, v_task, 'payee_ready') = 0, '2: the customer cannot act yet';
  perform public.plan_b_save_payee(v_unset, 'simulated', 'acc_unpaid_unset', 'active', 'upi', 'UPI ••••@okhdfc');
  perform private.plan_b_tell_waiting_posters(v_unset);
  assert (select expires_at from public.task_holds where task_id = v_task) = now() + interval '72 hours',
    '2: the customer''s own 3 days start when they can pay';
  perform pg_temp.sweep();
  assert pg_temp.notes(v_poster, v_task, 'payee_ready', 'Still waiting%') = 0, '2: no reminder on the same day';
  update public.task_holds set expires_at = now() + interval '48 hours', reminded_at = now() - interval '25 hours' where task_id = v_task;
  perform pg_temp.sweep();
  perform pg_temp.sweep();
  assert pg_temp.notes(v_poster, v_task, 'payee_ready', 'Still waiting%') = 1, '2: then one reminder to the customer';

  -- ---- 8: money paused ----------------------------------------------------------------------------------------------
  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'unpaid paused');
  perform pg_temp.age(v_task, interval '30 hours');
  update public.settings set value = 'true'::jsonb where key = 'money_paused';
  perform pg_temp.sweep();
  assert pg_temp.notes(v_poster, v_task, 'payee_ready', 'Still waiting%') = 0, '8: nobody is told to pay while money is paused';
  update public.settings set value = 'false'::jsonb where key = 'money_paused';

  -- ---- 4: money: never reopened, the team decides -------------------------------------------------------------------
  v_paid := pg_temp.hire(v_poster, v_worker, v_price, 'unpaid but paid');
  assert pg_temp.pay(v_paid) = 'held', 'the payment holds';
  perform pg_temp.sweep();
  assert pg_temp.alerts(v_paid) = 0, '4: a fresh payment is normal';
  perform pg_temp.age(v_paid, interval '10 days');
  update public.tasks set funded_at = now() - interval '10 days' where id = v_paid;

  -- Held money on a task that is not marked paid (two such rows on staging).
  v_odd := pg_temp.hire(v_poster, v_worker, v_price, 'unpaid odd held');
  perform pg_temp.age(v_odd, interval '10 days');
  update public.task_holds set status = 'held' where task_id = v_odd;

  -- A wrong amount was paid.
  v_wrong := pg_temp.hire(v_poster, v_worker, v_price, 'unpaid wrong amount');
  select * into v_hold from public.task_holds where task_id = v_wrong;
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/' || v_hold.id);
  assert public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, null, 100) = 'amount_mismatch', 'wrong amount';
  perform pg_temp.age(v_wrong, interval '10 days');

  -- An invite payment is being taken (the customer's money is authorised).
  v_fund := pg_temp.hire(v_poster, v_worker, v_price, 'unpaid invite');
  perform pg_temp.age(v_fund, interval '10 days');
  insert into public.task_funds (task_id, poster_id, provider, status, amount_minor, hold_id, expires_at)
  select v_fund, v_poster, 'simulated', 'capture_asked', h.charged_minor, h.id, now() from public.task_holds h where h.task_id = v_fund;

  -- No hold, but an old payment link that could still be paid.
  v_link := pg_temp.hire(v_poster, v_worker, v_price, 'unpaid old link');
  perform pg_temp.age(v_link, interval '10 days');
  delete from public.task_holds where task_id = v_link;
  insert into public.payments (user_id, task_id, purpose, amount_minor, status)
  values (v_poster, v_link, 'escrow', 103000, 'created');

  perform pg_temp.sweep();
  perform pg_temp.sweep();
  foreach v_id in array array[v_paid, v_odd, v_wrong, v_fund, v_link] loop
    assert pg_temp.state(v_id) = 'LOCKED', format('4: "%s" must not be reopened', (select title from public.tasks where id = v_id));
    assert pg_temp.alerts(v_id) = 1, format('4: "%s" needs exactly one alert, has %s', (select title from public.tasks where id = v_id), pg_temp.alerts(v_id));
    assert pg_temp.notes(v_poster, v_id, 'hire_expired') = 0, '4: nobody is told the hire ended';
    assert not private.end_unpaid_hire(v_id), '4: the one-hire step refuses too';
  end loop;

  -- ---- 6: a hire with no hold at all ----------------------------------------------------------------------------------
  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'unpaid no hold');
  delete from public.task_holds where task_id = v_task;
  perform pg_temp.age(v_task, interval '71 hours');
  perform pg_temp.sweep();
  assert pg_temp.state(v_task) = 'LOCKED', '6: not before 3 days';
  perform pg_temp.age(v_task, interval '73 hours');
  perform pg_temp.sweep();
  perform pg_temp.sweep();
  assert pg_temp.state(v_task) = 'OPEN', '6: ends after 3 days';
  assert pg_temp.notes(v_poster, v_task, 'hire_expired') = 1 and pg_temp.notes(v_worker, v_task, 'hire_expired') = 1, '6: both told, once';
  assert pg_temp.notes(v_poster, v_task, 'reopened') = 0, '6: not "your worker left"';
  assert coalesce(current_setting('taskdrop.hunt_accept', true), '') = '', '6: the quiet switch is off again';

  -- ---- 8: who may call it -----------------------------------------------------------------------------------------------
  foreach v_role in array array['anon', 'authenticated'] loop
    foreach v_fn in array array['public.plan_b_expire_unpaid()', 'private.run_unpaid_hires()', 'private.end_unpaid_hire(uuid)',
                                'private.hire_money_seen(uuid)'] loop
      assert not has_function_privilege(v_role, v_fn, 'EXECUTE'), format('8: %s must not run %s', v_role, v_fn);
    end loop;
  end loop;
  assert exists (select 1 from cron.job where jobname = 'unpaid-hires' and schedule = '46 * * * *'), '8: the job is scheduled hourly';
  assert (private.cron_dispatch('unpaid-hires')) ? 'reminded', '8: the job has its case';
end;
$$;

-- ---- 7: a Hunt that takes no more finds ------------------------------------------------------------------------------
do $$
declare
  v_poster uuid := gen_random_uuid();
  v_task   uuid;
begin
  perform pg_temp.as_operator();
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_poster, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'unpaid+' || v_poster || '@taskdrop.test', '', now(), now(), now());
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'ended hunt', 10000, 60) returning id into v_task;
  alter table public.tasks disable trigger user;
  update public.tasks set hunt_window = '2h', hunt_needs = array['photo'], hunt_until = now() - interval '23 hours', due_at = now() - interval '23 hours'
   where id = v_task;
  perform pg_temp.sweep();
  assert pg_temp.notes(v_poster, v_task, 'date_passed') = 0, '7: finds can still be accepted for a day';
  update public.tasks set hunt_until = now() - interval '30 hours' where id = v_task;
  perform pg_temp.sweep();
  perform pg_temp.sweep();
  assert pg_temp.notes(v_poster, v_task, 'date_passed', 'Your Hunt has ended') = 1, '7: the poster is told once';
  assert pg_temp.state(v_task) = 'OPEN', '7: it stays open';
  alter table public.tasks enable trigger user;
end;
$$;

rollback;
