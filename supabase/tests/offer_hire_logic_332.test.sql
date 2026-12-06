-- Migration 332 (plan 1.36): offers and hires.
--
--   1. an offer over a new account's limit cannot be invited;       2. an invite keeps the offer's finish date;
--   3. an offer whose invite is over can be withdrawn or declined;  4. a paid round with no invite left ends;
--   5. any unpaid hire can be dropped, a late payment goes back;    6. crews: one spot each, offers move on;
--   7. a suspended worker's tasks open again or become a report.
--
-- The payment company is played by the service-role calls the money function makes. One transaction, rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/offer_hire_logic_332.test.sql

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

-- Run p_sql as p_user, then go back to the operator. The error text, or null when it worked.
create or replace function pg_temp.err_as(p_user uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_err text;
begin
  begin
    perform pg_temp.become(p_user);
    execute p_sql;
  exception when others then
    v_err := sqlerrm;
  end;
  perform pg_temp.as_operator();
  return v_err;
end;
$$;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  perform pg_temp.as_operator();
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'logic332+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, p_name) on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_user) on conflict (user_id) do nothing;
  perform public.plan_b_save_payee(v_user, 'simulated', 'acc_' || v_user, 'active', 'upi', 'UPI ••••@okaxis');
  return v_user;
end;
$$;

-- A task; with p_crew it is one spot of a crew.
create or replace function pg_temp.post(p_poster uuid, p_title text, p_crew uuid default null, p_slot int default null, p_size int default null)
returns uuid
language plpgsql as $$
declare
  v_task uuid;
begin
  perform pg_temp.as_operator();
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, crew_id, crew_size, crew_slot)
  values (p_poster, 'services', p_title, 100000, 240, p_crew, p_size, p_slot) returning id into v_task;
  return v_task;
end;
$$;

create or replace function pg_temp.offer(p_task uuid, p_worker uuid, p_price bigint, p_due timestamptz default null) returns uuid
language plpgsql as $$
declare
  v_bid uuid;
begin
  perform pg_temp.as_operator();
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes, proposed_due_at)
  values (p_task, p_worker, p_price, 240, p_due) returning id into v_bid;
  return v_bid;
end;
$$;

create or replace function pg_temp.hire_sql(p_bid uuid) returns text
language sql as $$
  select format('select public.lock_bid(%L, ''one_time'', %s)', b.id, b.price_minor) from public.bids b where b.id = p_bid;
$$;

create or replace function pg_temp.invite_sql(p_task uuid, p_bids uuid[]) returns text
language sql as $$
  select format('select public.plan_b_invite(%L, %L::uuid[], %L::bigint[])', p_task, p_bids,
                (select array_agg(b.price_minor order by array_position(p_bids, b.id)) from public.bids b where b.id = any (p_bids)));
$$;

-- The customer invites these offers and pays the round.
create or replace function pg_temp.paid_round(p_poster uuid, p_task uuid, p_bids uuid[]) returns uuid
language plpgsql as $$
declare
  v_err  text := pg_temp.err_as(p_poster, pg_temp.invite_sql(p_task, p_bids));
  v_fund public.task_funds;
begin
  assert v_err is null, format('inviting should work, got %s', v_err);
  v_fund := private.live_fund(p_task);
  perform public.plan_b_set_fund_order(v_fund.id, 'forder_' || v_fund.id, 'rzp_hosted');
  assert public.plan_b_fund_authorized('forder_' || v_fund.id, 'fpay_' || v_fund.id, v_fund.amount_minor) = 'authorized',
    'the round is paid';
  return v_fund.id;
end;
$$;

-- The payment company takes the money for the task's unpaid hold. Returns the hold.
create or replace function pg_temp.pay(p_task uuid) returns uuid
language plpgsql as $$
declare
  v_hold public.task_holds;
begin
  perform pg_temp.as_operator();
  select * into v_hold from public.task_holds where task_id = p_task and status = 'awaiting_payment';
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/' || v_hold.id);
  assert public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor) = 'held',
    'the payment is held';
  return v_hold.id;
end;
$$;

create or replace function pg_temp.notes(p_user uuid, p_task uuid, p_kind text) returns integer
language sql as $$
  select count(*)::integer from public.notifications where user_id = p_user and task_id = p_task and kind = p_kind;
$$;

do $$
declare
  v_poster uuid;
  v_a      uuid;
  v_b      uuid;
  v_c      uuid;
  v_gone   uuid;
  v_susp   uuid;
  v_task   uuid;
  v_task2  uuid;
  v_bid_a  uuid;
  v_bid_b  uuid;
  v_bid_c  uuid;
  v_bid_b2 uuid;
  v_fund   uuid;
  v_hold   public.task_holds;
  v_crew   uuid;
  v_s1     uuid;
  v_s2     uuid;
  v_s3     uuid;
  v_paid   uuid;
  v_unpaid uuid;
  v_start  uuid;
  v_rev    uuid;
  v_done   uuid;
  v_own    uuid;
  v_h_paid uuid;
  v_h_start uuid;
  v_err    text;
  v_d1     timestamptz := now() + interval '2 days';
  v_d2     timestamptz := now() + interval '9 days';
begin
  perform pg_temp.as_operator();
  update public.settings set value = to_jsonb('plan_b'::text) where key = 'money_flow';
  update public.settings set value = to_jsonb('simulated'::text) where key = 'money_provider';
  update public.settings set value = 'false'::jsonb where key = 'money_paused';
  v_poster := pg_temp.make_user('Logic Customer');
  v_a      := pg_temp.make_user('Asha Logic');
  v_b      := pg_temp.make_user('Bala Logic');
  v_c      := pg_temp.make_user('Chitra Logic');
  v_gone   := pg_temp.make_user('Gopal Logic');
  v_susp   := pg_temp.make_user('Suresh Logic');

  -- ---- 1. an offer over a new account's limit cannot be invited -----------------------------------------------------
  insert into public.settings (key, value)
  values ('new_account_days', '30'::jsonb), ('new_account_tasks', '3'::jsonb), ('new_account_max_task_minor', '500000'::jsonb)
  on conflict (key) do update set value = excluded.value;
  v_task  := pg_temp.post(v_poster, 'limit');
  v_bid_a := pg_temp.offer(v_task, v_a, 600000);
  v_bid_b := pg_temp.offer(v_task, v_b, 400000);
  v_err := pg_temp.err_as(v_poster, pg_temp.invite_sql(v_task, array[v_bid_b, v_bid_a]));
  assert v_err like 'Your account is new%5,000%', format('FAIL: an offer over the limit must be refused before paying, got %s', coalesce(v_err, 'success'));
  assert not exists (select 1 from public.task_funds where task_id = v_task), 'nothing is left to pay';
  perform pg_temp.paid_round(v_poster, v_task, array[v_bid_b]);
  v_err := pg_temp.err_as(v_b, format('select public.plan_b_accept_invite(%L)', v_task));
  assert v_err is null, format('an offer within the limit is accepted, got %s', v_err);
  update public.settings set value = '0'::jsonb where key in ('new_account_days', 'new_account_tasks');

  -- ---- 2. an invite keeps the finish date ---------------------------------------------------------------------------
  v_task  := pg_temp.post(v_poster, 'invite date');
  v_bid_a := pg_temp.offer(v_task, v_a, 90000, v_d1);
  perform pg_temp.paid_round(v_poster, v_task, array[v_bid_a]);
  update public.bids set proposed_due_at = v_d2 where id = v_bid_a;
  v_err := pg_temp.err_as(v_a, format('select public.plan_b_accept_invite(%L)', v_task));
  assert v_err like 'Your offer changed%', format('FAIL: a changed finish date needs a new invite, got %s', coalesce(v_err, 'success'));
  v_err := pg_temp.err_as(v_poster, pg_temp.invite_sql(v_task, array[v_bid_a]));
  assert v_err is null, format('inviting the new date works, got %s', v_err);
  v_err := pg_temp.err_as(v_a, format('select public.plan_b_accept_invite(%L)', v_task));
  assert v_err is null, format('the new date is accepted, got %s', v_err);
  assert (select due_at from public.tasks where id = v_task) = v_d2, 'the task has the accepted date';

  -- (5) a hire paid by an invite round is not an unpaid hire
  v_err := pg_temp.err_as(v_poster, format('select public.plan_b_drop_unpaid_hire(%L)', v_task));
  assert v_err like 'Your invite payment%', format('FAIL: a hire paid by a round cannot be dropped, got %s', coalesce(v_err, 'success'));

  -- an invite from before 332 has no date kept
  v_task  := pg_temp.post(v_poster, 'old invite');
  v_bid_a := pg_temp.offer(v_task, v_a, 90000, v_d1);
  v_fund  := pg_temp.paid_round(v_poster, v_task, array[v_bid_a]);
  update public.task_invites set proposed_due_at = null, due_saved = false where fund_id = v_fund;
  v_err := pg_temp.err_as(v_a, format('select public.plan_b_accept_invite(%L)', v_task));
  assert v_err is null, format('FAIL: an invite from before the column must still be acceptable, got %s', v_err);

  -- ---- 3. an offer whose invite is over is free again ---------------------------------------------------------------
  v_task  := pg_temp.post(v_poster, 'withdraw after invite');
  v_bid_a := pg_temp.offer(v_task, v_a, 90000);
  v_bid_b := pg_temp.offer(v_task, v_b, 90000);
  v_fund  := pg_temp.paid_round(v_poster, v_task, array[v_bid_a, v_bid_b]);
  v_err := pg_temp.err_as(v_a, format('select public.withdraw_offer(%L)', v_task));
  assert v_err like 'This offer is part of a hire%', format('an offer with a live invite stays, got %s', coalesce(v_err, 'success'));
  v_err := pg_temp.err_as(v_poster, format('select public.decline_offer(%L)', v_bid_b));
  assert v_err like 'This offer is part of a hire%', format('nor can it be declined, got %s', coalesce(v_err, 'success'));
  v_err := pg_temp.err_as(v_a, format('select public.plan_b_decline_invite(%L)', v_task));
  assert v_err is null, format('A says no, got %s', v_err);
  v_err := pg_temp.err_as(v_a, format('select public.withdraw_offer(%L)', v_task));
  assert v_err is null, format('FAIL: after saying no to the invite the offer can be withdrawn, got %s', v_err);
  assert (select status from public.task_funds where id = v_fund) = 'authorized', 'B''s invite keeps the round';
  v_err := pg_temp.err_as(v_poster, format('select public.plan_b_cancel_invite(%L)', v_task));
  assert v_err is null, format('the customer closes the invites, got %s', v_err);
  v_err := pg_temp.err_as(v_poster, format('select public.decline_offer(%L)', v_bid_b));
  assert v_err is null, format('FAIL: after the invite is closed the offer can be declined, got %s', v_err);
  assert (select provider_payment_id from public.task_funds where id = v_fund) is not null, 'the payment record stays';
  assert pg_temp.notes(v_poster, v_task, 'invites_ended') = 0, 'removing an old invite says nothing';

  -- ---- 4. a paid round with no invite left ends ---------------------------------------------------------------------
  -- a block
  v_task  := pg_temp.post(v_poster, 'round block');
  v_bid_a := pg_temp.offer(v_task, v_a, 90000);
  v_bid_b := pg_temp.offer(v_task, v_b, 90000);
  v_bid_c := pg_temp.offer(v_task, v_c, 90000);
  v_fund  := pg_temp.paid_round(v_poster, v_task, array[v_bid_a, v_bid_b]);
  v_err := pg_temp.err_as(v_poster, format('select public.block_user(%L)', v_a));
  assert v_err is null, format('blocking works, got %s', v_err);
  assert (select status from public.task_funds where id = v_fund) = 'authorized', 'one invite left keeps the round';
  v_err := pg_temp.err_as(v_b, format('select public.block_user(%L)', v_poster));
  assert v_err is null, format('a worker blocking the customer works, got %s', v_err);
  assert (select status from public.task_funds where id = v_fund) = 'cancelled', 'FAIL: a round with no invite left must end';
  assert pg_temp.notes(v_poster, v_task, 'invites_ended') = 1, 'FAIL: the customer must be told, once';
  v_err := pg_temp.err_as(v_poster, pg_temp.hire_sql(v_bid_c));
  assert v_err is null, format('FAIL: hiring works again, got %s', v_err);
  delete from public.blocks where blocker_id in (v_poster, v_b);

  -- an unpaid pick ends quietly
  v_task  := pg_temp.post(v_poster, 'unpaid round block');
  v_bid_a := pg_temp.offer(v_task, v_a, 90000);
  v_err := pg_temp.err_as(v_poster, pg_temp.invite_sql(v_task, array[v_bid_a]));
  v_err := coalesce(v_err, pg_temp.err_as(v_poster, format('select public.block_user(%L)', v_a)));
  assert v_err is null and (private.live_fund(v_task)).id is null, format('an unpaid round ends too, got %s', v_err);
  assert pg_temp.notes(v_poster, v_task, 'invites_ended') = 0, 'nothing was paid, so nothing to say';
  delete from public.blocks where blocker_id = v_poster;

  -- a suspension
  v_task  := pg_temp.post(v_poster, 'round suspension');
  v_bid_a := pg_temp.offer(v_task, v_susp, 90000);
  v_fund  := pg_temp.paid_round(v_poster, v_task, array[v_bid_a]);
  insert into public.user_suspensions (user_id, reason) values (v_susp, 'test');
  assert (select status from public.task_funds where id = v_fund) = 'cancelled' and pg_temp.notes(v_poster, v_task, 'invites_ended') = 1,
    'FAIL: a suspended last invitee must end the round and tell the customer';
  update public.user_suspensions set lifted_at = now() where user_id = v_susp;

  -- a deleted account
  v_task  := pg_temp.post(v_poster, 'round deletion');
  v_bid_a := pg_temp.offer(v_task, v_gone, 90000);
  v_fund  := pg_temp.paid_round(v_poster, v_task, array[v_bid_a]);
  perform private.delete_account(v_gone);
  assert (select status from public.task_funds where id = v_fund) = 'cancelled' and pg_temp.notes(v_poster, v_task, 'invites_ended') = 1,
    'FAIL: a deleted last invitee must end the round and tell the customer';

  -- deleting the task itself still works with a live round
  v_task  := pg_temp.post(v_poster, 'round task deleted');
  v_bid_a := pg_temp.offer(v_task, v_a, 90000);
  perform pg_temp.paid_round(v_poster, v_task, array[v_bid_a]);
  delete from public.tasks where id = v_task;
  assert not exists (select 1 from public.task_funds where task_id = v_task), 'the round goes with its task';

  -- ---- 5. any unpaid hire can be dropped; a late payment goes back --------------------------------------------------
  v_task  := pg_temp.post(v_poster, 'drop payable');
  v_bid_a := pg_temp.offer(v_task, v_a, 90000);
  v_err := pg_temp.err_as(v_poster, pg_temp.hire_sql(v_bid_a));
  select * into v_hold from public.task_holds where task_id = v_task and status = 'awaiting_payment';
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/drop');
  v_err := coalesce(v_err, pg_temp.err_as(v_poster, format('select public.plan_b_drop_unpaid_hire(%L)', v_task)));
  assert v_err is null, format('FAIL: an unpaid hire of a payable worker can be dropped, got %s', v_err);
  assert (select status from public.tasks where id = v_task) = 'OPEN', 'the task takes offers again';
  assert exists (select 1 from public.notifications where user_id = v_a and task_id = v_task and kind = 'hire_dropped'
                   and body like '%had not paid yet%' and body not like '%UPI%'), 'a payable worker hears the true reason';
  assert pg_temp.notes(v_poster, v_task, 'reopened') = 0, 'the customer is not told the worker left';
  assert public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor) = 'refund',
    'FAIL: a payment that lands after the drop must go back';
  select * into v_hold from public.task_holds where id = v_hold.id;
  assert v_hold.status = 'refund_asked' and v_hold.refund_minor = v_hold.charged_minor, 'all of it goes back';
  v_err := pg_temp.err_as(v_poster, pg_temp.hire_sql(v_bid_a));
  assert v_err is null, format('the same worker can be hired again, got %s', v_err);

  -- ---- 6. crews -----------------------------------------------------------------------------------------------------
  v_crew := gen_random_uuid();
  v_s1 := pg_temp.post(v_poster, 'crew move', v_crew, 1, 3);
  v_s2 := pg_temp.post(v_poster, 'crew move', v_crew, 2, 3);
  v_s3 := pg_temp.post(v_poster, 'crew move', v_crew, 3, 3);
  v_bid_a  := pg_temp.offer(v_s1, v_a, 90000);
  v_bid_b  := pg_temp.offer(v_s1, v_b, 90000);
  v_bid_c  := pg_temp.offer(v_s1, v_c, 90000);
  v_bid_b2 := pg_temp.offer(v_s2, v_b, 95000);
  v_err := pg_temp.err_as(v_poster, pg_temp.hire_sql(v_bid_a));
  assert v_err is null, format('hiring on spot 1 works, got %s', v_err);
  assert (select task_id from public.bids where id = v_bid_a) = v_s1, 'the picked offer stays';
  assert (select task_id from public.bids where id = v_bid_c) = v_s2, 'FAIL: C''s offer must move to the next open spot';
  assert (select task_id from public.bids where id = v_bid_b) = v_s3, 'FAIL: B has an offer on spot 2, so this one goes to spot 3';
  assert pg_temp.notes(v_c, v_s1, 'offer_not_picked') = 0 and pg_temp.notes(v_c, v_s2, 'offer_open_again') = 1,
    'FAIL: C hears that the offer still counts, not that it is closed';

  -- one spot each, through every way to hire
  v_bid_a := pg_temp.offer(v_s2, v_a, 90000);
  v_err := pg_temp.err_as(v_poster, pg_temp.hire_sql(v_bid_a));
  assert v_err like 'This worker is already hired for another spot%', format('FAIL: A is on spot 1 already, got %s', coalesce(v_err, 'success'));
  v_err := pg_temp.err_as(v_poster, pg_temp.invite_sql(v_s2, array[v_bid_a]));
  assert v_err like 'This worker is already hired for another spot%', format('FAIL: nor can A be invited, got %s', coalesce(v_err, 'success'));
  update public.tasks set assignment_mode = 'auto' where id = v_s3;
  perform pg_temp.offer(v_s3, v_a, 90000);
  assert (select status from public.tasks where id = v_s3) = 'OPEN', 'FAIL: auto-hire must skip a worker hired on another spot';

  perform pg_temp.paid_round(v_poster, v_s3, array[v_bid_b]);
  v_err := pg_temp.err_as(v_poster, pg_temp.hire_sql(v_bid_b2));
  assert v_err is null, format('B is hired on spot 2, got %s', v_err);
  assert (select task_id from public.bids where id = v_bid_c) = v_s3, 'C''s offer moves on again';
  v_err := pg_temp.err_as(v_b, format('select public.plan_b_accept_invite(%L)', v_s3));
  assert v_err like 'You are already hired for another spot%', format('FAIL: B cannot take spot 3 too, got %s', coalesce(v_err, 'success'));

  -- a filled spot opens again: the offers left on the other filled spot count for it
  v_crew := gen_random_uuid();
  v_s1 := pg_temp.post(v_poster, 'crew reopen', v_crew, 1, 2);
  v_s2 := pg_temp.post(v_poster, 'crew reopen', v_crew, 2, 2);
  v_bid_a := pg_temp.offer(v_s1, v_a, 90000);
  v_bid_b := pg_temp.offer(v_s1, v_b, 90000);
  v_bid_c := pg_temp.offer(v_s2, v_c, 90000);
  v_err := coalesce(pg_temp.err_as(v_poster, pg_temp.hire_sql(v_bid_a)), pg_temp.err_as(v_poster, pg_temp.hire_sql(v_bid_c)));
  assert v_err is null, format('both spots are hired, got %s', v_err);
  assert (select task_id from public.bids where id = v_bid_b) = v_s2 and pg_temp.notes(v_b, v_s2, 'offer_not_picked') = 1,
    'no spot is open any more, so B is told';
  v_err := pg_temp.err_as(v_poster, format('select public.plan_b_drop_unpaid_hire(%L)', v_s1));
  assert v_err is null, format('spot 1 opens again, got %s', v_err);
  assert (select task_id from public.bids where id = v_bid_b) = v_s1, 'FAIL: B''s offer must count for the spot that opened again';
  assert (select task_id from public.bids where id = v_bid_c) = v_s2, 'the hired offer stays';

  -- declined on the other spot: the offer stays and is closed
  v_crew := gen_random_uuid();
  v_s1 := pg_temp.post(v_poster, 'crew declined', v_crew, 1, 2);
  v_s2 := pg_temp.post(v_poster, 'crew declined', v_crew, 2, 2);
  v_bid_a := pg_temp.offer(v_s1, v_a, 90000);
  v_bid_b := pg_temp.offer(v_s1, v_b, 90000);
  insert into public.offer_declines (task_id, worker_id) values (v_s2, v_b);
  v_err := pg_temp.err_as(v_poster, pg_temp.hire_sql(v_bid_a));
  assert v_err is null and (select task_id from public.bids where id = v_bid_b) = v_s1 and pg_temp.notes(v_b, v_s1, 'offer_not_picked') = 1,
    format('a declined worker is not moved to that spot, got %s', v_err);

  -- invites on a crew: the one who was too late keeps an offer on the open spot
  v_crew := gen_random_uuid();
  v_s1 := pg_temp.post(v_poster, 'crew invites', v_crew, 1, 2);
  v_s2 := pg_temp.post(v_poster, 'crew invites', v_crew, 2, 2);
  v_bid_a := pg_temp.offer(v_s1, v_a, 90000);
  v_bid_b := pg_temp.offer(v_s1, v_b, 90000);
  perform pg_temp.paid_round(v_poster, v_s1, array[v_bid_a, v_bid_b]);
  v_err := pg_temp.err_as(v_a, format('select public.plan_b_accept_invite(%L)', v_s1));
  assert v_err is null and (select task_id from public.bids where id = v_bid_b) = v_s2, format('FAIL: B''s offer must move, got %s', v_err);
  assert pg_temp.notes(v_b, v_s1, 'invite_lost') = 0 and pg_temp.notes(v_b, v_s2, 'offer_open_again') = 1, 'B hears it once';

  -- ---- 7. a suspended worker's tasks --------------------------------------------------------------------------------
  v_paid   := pg_temp.post(v_poster, 'susp paid');
  v_unpaid := pg_temp.post(v_poster, 'susp unpaid');
  v_start  := pg_temp.post(v_poster, 'susp started');
  v_rev    := pg_temp.post(v_poster, 'susp changes');
  v_done   := pg_temp.post(v_poster, 'susp sent');
  foreach v_task2 in array array[v_paid, v_unpaid, v_start, v_rev, v_done] loop
    v_err := pg_temp.err_as(v_poster, pg_temp.hire_sql(pg_temp.offer(v_task2, v_susp, 90000)));
    assert v_err is null, format('hired, got %s', v_err);
  end loop;
  v_h_paid  := pg_temp.pay(v_paid);
  v_h_start := pg_temp.pay(v_start);
  perform pg_temp.pay(v_rev);
  perform pg_temp.pay(v_done);
  foreach v_task2 in array array[v_start, v_rev, v_done] loop
    v_err := pg_temp.err_as(v_susp, format('select public.start_task(%L)', v_task2));
    assert v_err is null, format('started, got %s', v_err);
  end loop;
  update public.tasks set status = 'REVISION_REQUESTED' where id = v_rev;
  update public.tasks set status = 'WORK_DONE' where id = v_done;
  -- Suresh is a customer too
  v_own := pg_temp.post(v_susp, 'susp own task');
  v_err := pg_temp.err_as(v_susp, pg_temp.hire_sql(pg_temp.offer(v_own, v_a, 90000)));
  assert v_err is null, format('his own task is hired, got %s', v_err);
  perform pg_temp.pay(v_own);

  insert into public.user_suspensions (user_id, reason) values (v_susp, 'test');

  assert (select status = 'OPEN' and locked_bid_id is null and funded_at is null from public.tasks where id = v_paid),
    'FAIL: a paid task that was not started opens again';
  select * into v_hold from public.task_holds where id = v_h_paid;
  assert v_hold.status = 'refund_asked' and v_hold.refund_minor = v_hold.charged_minor, 'FAIL: the customer gets everything back';
  assert pg_temp.notes(v_poster, v_paid, 'reopened') = 1
     and exists (select 1 from public.notifications where user_id = v_poster and task_id = v_paid and kind = 'reopened'
                   and body like '%full payment%'), 'FAIL: the customer is told once, with the money';
  assert (select status from public.assignments where task_id = v_paid and worker_id = v_susp) = 'refunded', 'the hire is over';

  assert (select status from public.tasks where id = v_unpaid) = 'OPEN', 'FAIL: an unpaid hire opens again';
  assert (select status from public.task_holds where task_id = v_unpaid) = 'expired', 'its unpaid hold ends';
  assert pg_temp.notes(v_poster, v_unpaid, 'reopened') = 1
     and not exists (select 1 from public.notifications where user_id = v_poster and task_id = v_unpaid and kind = 'reopened'
                       and body like '%full payment%'), 'nothing was paid, so nothing is said about money';

  assert (select count(*) from public.tasks where id in (v_start, v_rev) and status = 'DISPUTED') = 2,
    'FAIL: a started task and one with changes asked become reports';
  assert (select status from public.task_holds where id = v_h_start) = 'held', 'FAIL: the money stays held';
  assert exists (select 1 from public.task_disputes where task_id = v_start and opened_by is null and reason like '%suspended%'),
    'the report says why';
  assert pg_temp.notes(v_poster, v_start, 'dispute') = 1, 'the customer is told once';

  assert (select status from public.tasks where id = v_done) = 'WORK_DONE', 'work already sent waits for the customer';
  assert (select status from public.tasks where id = v_own) = 'LOCKED', 'FAIL: the tasks he posted are left alone';
  assert coalesce(current_setting('taskdrop.hunt_accept', true), '') = '', 'notices are switched back on';

  raise notice 'offer_hire_logic_332: all assertions passed';
end;
$$;

rollback;
