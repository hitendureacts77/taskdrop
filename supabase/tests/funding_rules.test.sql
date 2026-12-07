-- Funding rules.
--
-- The rule this asserts is the one every marketplace holding money works to,
-- Fiverr included: no work begins until the buyer's money is actually in.
--
-- Pay per task (339): locking a quote opens a hold, and only the payment company's exact
-- payment funds the task. The older Razorpay-link path (fund_task_from_payment, service
-- role, with a settled payment) still exists for tasks that reach LOCKED unfunded (an old
-- Payment Link has no expiry), and its checks are asserted too; the app-callable fund_task
-- is closed (migration 169). Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/funding_rules.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

-- payments and wallets have no client write policy on purpose -- rows are
-- written by SECURITY DEFINER code and the edge functions -- so the test steps
-- out of the user role to stand fixtures up.
create or replace function pg_temp.as_operator() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_worker uuid := gen_random_uuid();
  v_task   uuid;
  v_bid    uuid;
  v_pay    uuid;
  v_short  uuid;
  v_row    public.tasks;
  v_escrow bigint;
  v_hold   public.task_holds;
  v_failed boolean;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'fund+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_worker)) as u(id);

  insert into public.profiles (id, display_name)
  values (v_poster, 'Funding Poster'), (v_worker, 'Funding Worker')
  on conflict (id) do nothing;

  insert into public.wallets (user_id) values (v_poster), (v_worker)
  on conflict (user_id) do nothing;

  -- ---- a task is posted and quoted on -----------------------------------
  perform pg_temp.become(v_poster);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'funding gate', 100000, 240)
  returning id into v_task;

  perform pg_temp.become(v_worker);
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, v_worker, 100000, 240)
  returning id into v_bid;

  -- ---- hiring opens a hold; nothing is funded and the work cannot start ----
  -- Pay per task (339): locking a quote does not take money, it opens a hold the poster pays at checkout.
  perform pg_temp.as_operator();
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.plan_b_save_payee(v_worker, 'simulated', 'acc_funding_worker', 'active', 'upi', 'UPI ••••@okaxis');
  perform pg_temp.become(v_poster);
  perform public.lock_bid(v_bid, 'one_time');
  select * into v_row from public.tasks where id = v_task;
  assert v_row.status = 'LOCKED' and v_row.funded_at is null, 'a hire is locked but not funded until paid';
  perform pg_temp.as_operator();
  select * into v_hold from public.task_holds where task_id = v_task;
  assert v_hold.status = 'awaiting_payment' and v_hold.charged_minor = 103000,
    format('hiring should open an unpaid hold for the quote plus the 3%% fee, was %s %s', v_hold.status, v_hold.charged_minor);
  assert (select balance_minor from public.wallets where user_id = v_poster) = 0, 'hiring must not touch the wallet';

  perform pg_temp.become(v_worker);
  v_failed := false;
  begin
    perform public.start_task(v_task);
  exception when others then
    v_failed := true;
  end;
  assert v_failed, 'a worker must not be able to start before the payment is held';

  -- ---- only the exact amount funds it, once ------------------------------
  perform pg_temp.as_operator();
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/' || v_hold.id);
  assert public.plan_b_mark_paid('order_' || v_hold.id, 'pay_short_' || v_hold.id, null, v_hold.charged_minor - 1) = 'amount_mismatch',
    'a short payment must be kept for staff, not funded';
  assert (select funded_at from public.tasks where id = v_task) is null, 'a short payment must not mark the task funded';

  assert public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor) = 'held',
    'the exact payment should hold the money';
  select escrow_minor into v_escrow from public.assignments where task_id = v_task;
  assert v_escrow = 103000,
    format('escrow should be the quote plus the 3%% fee, was %s', v_escrow);
  select * into v_row from public.tasks where id = v_task;
  assert v_row.funded_at is not null and v_row.funded_via = 'payment' and v_row.funded_minor = v_escrow,
    'a paid task should record how and how much it was funded';

  -- ---- paying again must not take the money twice ------------------------
  assert public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor) = 'already',
    'a repeated payment message must change nothing';
  assert (select count(*) from public.money_ledger where hold_id = v_hold.id and kind = 'paid') = 1, 'the payment is booked once';

  -- ---- only now can the work begin ---------------------------------------
  perform pg_temp.become(v_worker);
  v_row := public.start_task(v_task);
  assert v_row.status = 'TASK_STARTED',
    format('a funded task should start, status was %s', v_row.status);

  -- ---- the settled-payment path still refuses what it should -------------
  -- A second task, brought to LOCKED without funding (as a legacy row would be),
  -- must still be un-startable, and fund_task must reject bad payments.
  perform pg_temp.as_operator();
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, status)
  values (v_poster, 'services', 'legacy unfunded', 100000, 240, 'LOCKED')
  returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes, is_locked)
  values (v_task, v_worker, 100000, 240, true) returning id into v_bid;
  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor)
  values (v_task, v_bid, v_worker, 103000);

  perform pg_temp.become(v_worker);
  v_failed := false;
  begin
    perform public.start_task(v_task);
  exception when others then
    v_failed := true;
  end;
  assert v_failed, 'a worker must not be able to start an unpaid task';

  perform pg_temp.as_operator();
  insert into public.payments (user_id, task_id, purpose, amount_minor, provider_ref, status)
  values (v_poster, v_task, 'escrow', 103000, 'plink_unpaid', 'created')
  returning id into v_pay;

  -- The old app-callable fund_task is closed to signed-in people (migration 169, B57).
  perform pg_temp.become(v_poster);
  v_failed := false;
  begin
    perform public.fund_task(v_task, v_pay);
  exception when others then
    v_failed := true;
  end;
  assert v_failed, 'a signed-in poster cannot call fund_task';

  -- The payment path the razorpay functions use (service role) refuses what it should.
  perform pg_temp.as_operator();
  -- fund_task_from_payment reads the JWT claims as json, so give it the service role's.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  v_row := public.fund_task_from_payment(v_pay);
  assert v_row.funded_at is null, 'a payment that has not settled must not fund a task';

  insert into public.payments (user_id, task_id, purpose, amount_minor, provider_ref, status, paid_at)
  values (v_poster, v_task, 'escrow', 102999, 'plink_short', 'paid', now())
  returning id into v_short;
  v_row := public.fund_task_from_payment(v_short);
  assert v_row.funded_at is null, 'an underpayment must not fund a task';

  update public.payments set status = 'paid', paid_at = now() where id = v_pay;
  v_row := public.fund_task_from_payment(v_pay);
  assert v_row.funded_at is not null, 'a settled payment should fund the task';
  v_row := public.fund_task_from_payment(v_pay);
  assert v_row.funded_at is not null, 'funding again should be harmless, not an error';

  raise notice 'funding_rules: all assertions passed';
end;
$$;

rollback;
