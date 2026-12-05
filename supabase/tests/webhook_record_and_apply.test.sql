-- A Razorpay Route webhook is recorded and acted on in one step (migration 316, full app review F13):
--   the first delivery of an event pays the hold exactly once and records the event id;
--   the same event again is 'duplicate' and changes nothing (no second ledger row);
--   another event for the same order is recorded but the payment is still taken once ('already');
--   a step that fails rolls the event id back too, so Razorpay's next delivery is acted on (never lost);
--   a late payment for an ended hire answers 'refund' with the hold to send back;
--   a failed move raises a staff alert; a payee change updates the account;
--   the app cannot call it.
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/webhook_record_and_apply.test.sql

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

create or replace function pg_temp.hire(p_poster uuid, p_worker uuid, p_price bigint, p_title text) returns uuid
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
  perform pg_temp.become(p_poster);
  perform public.lock_bid(v_bid, 'one_time', p_price);
  perform pg_temp.as_operator();
  return v_task;
end;
$$;

create or replace function pg_temp.apply(p_event text, p_kind text, p_order text default null, p_amount bigint default null,
                                         p_account text default null, p_status text default null) returns jsonb
language plpgsql as $$
begin
  perform pg_temp.as_operator();
  return public.plan_b_webhook_apply('razorpay_route', p_event, p_kind, p_kind, p_order,
    case when p_order is null then null else 'pay_' || p_event end, null, p_amount, p_account, p_status);
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_worker uuid := gen_random_uuid();
  v_price  constant bigint := 50000;
  v_task   uuid;
  v_hold   public.task_holds;
  v_order  text;
  v_out    jsonb;
  v_err    text;
  v_paid   bigint;
  v_evt    text := 'evt_' || replace(gen_random_uuid()::text, '-', '');
begin
  perform pg_temp.as_operator();
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'webhook316+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_worker)) as u(id);
  insert into public.profiles (id, display_name) values (v_poster, 'Hook Poster'), (v_worker, 'Hook Worker')
  on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_poster), (v_worker) on conflict (user_id) do nothing;
  insert into public.settings (key, value) values ('new_account_days', '0'::jsonb), ('new_account_tasks', '0'::jsonb)
  on conflict (key) do update set value = excluded.value;
  update public.settings set value = to_jsonb('plan_b'::text) where key = 'money_flow';
  update public.settings set value = to_jsonb('simulated'::text) where key = 'money_provider';
  update public.settings set value = 'false'::jsonb where key = 'money_paused';
  perform public.plan_b_save_payee(v_worker, 'simulated', 'acc_hook_' || v_worker, 'active', 'upi', 'UPI ••••@okhdfc');

  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'webhook 316');
  select * into v_hold from public.task_holds where task_id = v_task order by created_at desc limit 1;
  v_order := 'order_' || v_hold.id;
  perform public.plan_b_set_order(v_hold.id, v_order, 'https://checkout.test/' || v_hold.id);

  -- ---- the first delivery pays the hold and records the event --------------------------------
  v_out := pg_temp.apply(v_evt, 'payment.paid', v_order, v_hold.charged_minor);
  assert (v_out ->> 'first')::boolean and v_out ->> 'result' = 'held', format('first delivery should hold the money, got %s', v_out);
  assert (select status from public.task_holds where id = v_hold.id) = 'held', 'the hold is held';
  assert exists (select 1 from public.money_webhook_events where provider = 'razorpay_route' and event_id = v_evt),
    'the event id is recorded with the payment';
  select coalesce(sum(amount_minor), 0) into v_paid from public.money_ledger where hold_id = v_hold.id and kind = 'paid';
  assert v_paid = v_hold.charged_minor, format('the ledger has the payment once, has %s', v_paid);

  -- ---- the same event again changes nothing ------------------------------------------------------
  v_out := pg_temp.apply(v_evt, 'payment.paid', v_order, v_hold.charged_minor);
  assert not (v_out ->> 'first')::boolean and v_out ->> 'result' = 'duplicate', format('a repeat should be a duplicate, got %s', v_out);

  -- ---- another event for the same order: recorded, but the money is taken once -------------------
  v_out := pg_temp.apply(v_evt || '_order_paid', 'payment.paid', v_order, v_hold.charged_minor);
  assert (v_out ->> 'first')::boolean and v_out ->> 'result' = 'already', format('order.paid after payment.captured is already, got %s', v_out);
  select coalesce(sum(amount_minor), 0) into v_paid from public.money_ledger where hold_id = v_hold.id and kind = 'paid';
  assert v_paid = v_hold.charged_minor, format('still one payment in the ledger, has %s', v_paid);

  -- ---- a failing step keeps nothing, so the next delivery is acted on ---------------------------
  v_err := null;
  begin
    perform pg_temp.apply(v_evt || '_bad', 'payee.status', null, null, 'acc_hook_' || v_worker, 'not-a-status');
  exception when others then v_err := sqlerrm;
  end;
  assert v_err is not null, 'an unknown payee status must fail';
  assert not exists (select 1 from public.money_webhook_events where event_id = v_evt || '_bad'),
    'a failed step must not keep the event id (Razorpay sends it again)';

  -- ---- a payee change, a failed move, and an event with nothing for us ---------------------------
  -- Razorpay's messages are about Razorpay accounts: give the test account that provider for this step.
  update public.payout_accounts set provider = 'razorpay_route' where user_id = v_worker;
  v_out := pg_temp.apply(v_evt || '_acc', 'payee.status', null, null, 'acc_hook_' || v_worker, 'suspended');
  assert v_out ->> 'result' = 'payee', format('payee event, got %s', v_out);
  assert (select status from public.payout_accounts where user_id = v_worker) = 'suspended', 'the payee status changed';

  v_out := pg_temp.apply(v_evt || '_fail', 'move.failed');
  assert v_out ->> 'result' = 'alerted', format('failed move, got %s', v_out);
  assert exists (select 1 from public.admin_alerts where kind = 'money_move_failed' and created_at >= now() - interval '1 minute'),
    'a failed move tells the team';
  v_out := pg_temp.apply(v_evt || '_fail', 'move.failed');
  assert v_out ->> 'result' = 'duplicate', 'a repeated failure does not alert twice';

  v_out := pg_temp.apply(v_evt || '_other', 'other');
  assert (v_out ->> 'first')::boolean and v_out ->> 'result' = 'ignored', format('other events are recorded only, got %s', v_out);

  -- ---- a late payment for an ended hire names the hold to refund ---------------------------------
  update public.payout_accounts set status = 'active', provider = 'simulated' where user_id = v_worker;
  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'webhook 316 late');
  select * into v_hold from public.task_holds where task_id = v_task order by created_at desc limit 1;
  v_order := 'order_' || v_hold.id;
  perform public.plan_b_set_order(v_hold.id, v_order, 'https://checkout.test/' || v_hold.id);
  update public.task_holds set expires_at = now() - interval '1 minute' where id = v_hold.id;
  perform public.plan_b_expire_unpaid();
  assert (select status from public.task_holds where id = v_hold.id) = 'expired', 'the unpaid hold expired';
  v_out := pg_temp.apply(v_evt || '_late', 'payment.paid', v_order, v_hold.charged_minor);
  assert v_out ->> 'result' = 'refund' and (v_out ->> 'hold_id')::uuid = v_hold.id,
    format('a late payment should name its hold for the refund, got %s', v_out);
  assert (select status from public.task_holds where id = v_hold.id) = 'refund_asked', 'the late payment waits to go back';

  -- ---- the app cannot call it ---------------------------------------------------------------------
  perform pg_temp.become(v_poster);
  v_err := null;
  begin
    perform public.plan_b_webhook_apply('razorpay_route', v_evt || '_app', 'payment.paid', 'payment.captured', v_order);
  exception when others then v_err := sqlstate;
  end;
  assert v_err = '42501', format('the app must not record webhooks, got %s', v_err);
  perform pg_temp.as_operator();

  raise notice 'webhook_record_and_apply: all assertions passed';
end;
$$;

rollback;
