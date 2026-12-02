-- Plan B invites (migration 292): pay once, invite several offers, the first to accept gets the task.
--
-- The payment company is played by the service-role calls the money function makes (fund_terms,
-- set_fund_order, fund_authorized, claim_capture, record_capture). Checks:
--   inviting prices each offer as the poster saw it, and replaces an unpaid pick; invites stay hidden from
--   workers until paid; the first accept wins and the rest are told; a worker without UPI cannot accept;
--   a single hire is refused while invites are live; the capture records the hold and the difference a
--   cheaper winner leaves over; Razorpay's own "captured" message cannot mark the hold paid before that;
--   cancel one / all, decline, expiry and a cancelled task end the round with nothing taken; a refused capture
--   undoes the hire; a capture after the task was cancelled goes straight back; the app cannot call the
--   service functions. Rolls back; leaves nothing.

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

-- A task by p_poster with no offers yet.
create or replace function pg_temp.post(p_poster uuid, p_title text) returns uuid
language plpgsql as $$
declare
  v_task uuid;
begin
  perform pg_temp.become(p_poster);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (p_poster, 'services', p_title, 100000, 240) returning id into v_task;
  return v_task;
end;
$$;

create or replace function pg_temp.offer(p_task uuid, p_worker uuid, p_price bigint) returns uuid
language plpgsql as $$
declare
  v_bid uuid;
begin
  perform pg_temp.become(p_worker);
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (p_task, p_worker, p_price, 240) returning id into v_bid;
  return v_bid;
end;
$$;

create or replace function pg_temp.fund_of(p_task uuid) returns public.task_funds
language plpgsql as $$
declare
  v public.task_funds;
begin
  perform pg_temp.as_operator();
  -- Live round first: every row in this one test transaction has the same created_at.
  select * into v from public.task_funds where task_id = p_task
   order by (status in ('awaiting_payment', 'authorized', 'capture_asked')) desc, created_at desc limit 1;
  return v;
end;
$$;

create or replace function pg_temp.invite_of(p_task uuid, p_worker uuid) returns text
language plpgsql as $$
declare
  v text;
begin
  perform pg_temp.as_operator();
  select i.status into v from public.task_invites i join public.task_funds f on f.id = i.fund_id
   where i.task_id = p_task and i.worker_id = p_worker
   order by (f.status in ('awaiting_payment', 'authorized', 'capture_asked')) desc, f.created_at desc limit 1;
  return v;
end;
$$;

-- The poster pays the round (Razorpay authorises it). Returns what fund_authorized said.
create or replace function pg_temp.pay_round(p_task uuid, p_amount bigint default null) returns text
language plpgsql as $$
declare
  v public.task_funds := pg_temp.fund_of(p_task);
begin
  perform pg_temp.as_operator();
  perform public.plan_b_set_fund_order(v.id, 'forder_' || v.id, 'rzp_hosted');
  return public.plan_b_fund_authorized('forder_' || v.id, 'fpay_' || v.id, coalesce(p_amount, v.amount_minor));
end;
$$;

-- The money function collects and holds. Returns what record_capture said.
create or replace function pg_temp.capture(p_task uuid, p_ok boolean default true) returns text
language plpgsql as $$
declare
  v public.task_funds := pg_temp.fund_of(p_task);
  v_claim jsonb;
begin
  perform pg_temp.as_operator();
  v_claim := public.plan_b_claim_capture(v.id);
  if v_claim is null then return null; end if;
  return public.plan_b_record_capture(v.id, p_ok, case when p_ok then 'ftr_' || v.id end, case when p_ok then null else 'refused in test' end);
end;
$$;

-- Run p_sql as p_user; the error text, or null when it worked.
create or replace function pg_temp.err_as(p_user uuid, p_sql text) returns text
language plpgsql as $$
begin
  if p_user is null then perform pg_temp.as_operator(); else perform pg_temp.become(p_user); end if;
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_a      uuid := gen_random_uuid();
  v_b      uuid := gen_random_uuid();
  v_c      uuid := gen_random_uuid();
  v_task   uuid;
  v_bid_a  uuid;
  v_bid_b  uuid;
  v_bid_c  uuid;
  v_fund   public.task_funds;
  v_hold   public.task_holds;
  v_json   jsonb;
  v_err    text;
  v_res    text;
  v_c100   bigint;
  v_c80    bigint;
  v_s100   bigint;
begin
  perform pg_temp.as_operator();
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'invite+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_a), (v_b), (v_c)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_poster, 'Invite Poster'), (v_a, 'Asha Invite'), (v_b, 'Bala Invite'), (v_c, 'Chitra Invite')
  on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_poster), (v_a), (v_b), (v_c) on conflict (user_id) do nothing;
  insert into public.settings (key, value) values ('new_account_days', '0'::jsonb), ('new_account_tasks', '0'::jsonb)
  on conflict (key) do update set value = excluded.value;
  update public.settings set value = to_jsonb('plan_b'::text) where key = 'money_flow';
  update public.settings set value = to_jsonb('simulated'::text) where key = 'money_provider';
  update public.settings set value = 'false'::jsonb where key = 'money_paused';
  -- A and B can be paid; C has no UPI yet.
  perform public.plan_b_save_payee(v_a, 'simulated', 'acc_inv_a', 'active', 'upi', 'UPI ••••@okaxis');
  perform public.plan_b_save_payee(v_b, 'simulated', 'acc_inv_b', 'active', 'upi', 'UPI ••••@okhdfc');
  v_c100 := (select a.charged from private.plan_b_amounts(100000) a);
  v_c80  := (select a.charged from private.plan_b_amounts(80000) a);
  v_s100 := (select a.worker_share from private.plan_b_amounts(100000) a);

  -- ---- 1. invite three, pay once, the first to accept wins ------------------------------------
  v_task  := pg_temp.post(v_poster, 'invite main');
  v_bid_a := pg_temp.offer(v_task, v_a, 100000);
  v_bid_b := pg_temp.offer(v_task, v_b, 80000);
  v_bid_c := pg_temp.offer(v_task, v_c, 90000);

  v_err := pg_temp.err_as(v_poster, format('select public.plan_b_invite(%L, array[%L]::uuid[], array[99999]::bigint[])', v_task, v_bid_a));
  assert v_err ilike 'The offer changed%', format('an invite at a price the offer no longer has must be refused, got %s', coalesce(v_err, 'success'));
  v_err := pg_temp.err_as(v_a, format('select public.plan_b_invite(%L, array[%L]::uuid[], array[100000]::bigint[])', v_task, v_bid_a));
  assert v_err ilike 'Only the poster%', format('only the poster invites, got %s', coalesce(v_err, 'success'));

  perform pg_temp.become(v_poster);
  v_json := public.plan_b_invite(v_task, array[v_bid_a, v_bid_b, v_bid_c], array[100000, 80000, 90000]::bigint[]);
  assert v_json ->> 'status' = 'awaiting_payment', format('a new round waits for payment: %s', v_json);
  assert (v_json ->> 'amount_minor')::bigint = v_c100, 'the poster pays for the dearest invited offer';
  assert jsonb_array_length(v_json -> 'invites') = 3, 'three invites';

  perform pg_temp.become(v_a);
  assert public.my_task_invites(v_task) is null, 'a worker never sees an invite the poster has not paid for';
  v_err := pg_temp.err_as(v_a, format('select public.plan_b_accept_invite(%L)', v_task));
  assert v_err ilike '%not open%', format('an unpaid invite cannot be accepted, got %s', coalesce(v_err, 'success'));

  -- a single hire is refused while invites are live
  v_err := pg_temp.err_as(v_poster, format('select public.lock_bid(%L, ''one_time'', 100000)', v_bid_a));
  assert v_err ilike 'You have invited helpers%', format('a single hire must wait for the invites, got %s', coalesce(v_err, 'success'));
  perform pg_temp.as_operator();
  assert (select status from public.tasks where id = v_task) = 'OPEN', 'the refused hire leaves the task open';

  -- the app cannot call the money function's side
  v_err := pg_temp.err_as(v_poster, format('select public.plan_b_fund_terms(%L, %L)', v_task, v_poster));
  assert v_err is not null, 'the app must not read fund terms';
  v_err := pg_temp.err_as(v_poster, format('select public.plan_b_fund_authorized(%L, %L, 1)', 'x', 'y'));
  assert v_err is not null, 'the app must not mark a round paid';
  v_err := pg_temp.err_as(v_poster, format('select public.plan_b_claim_capture(%L)', gen_random_uuid()));
  assert v_err is not null, 'the app must not claim a capture';
  v_err := pg_temp.err_as(v_poster, 'select count(*) from public.task_funds');
  assert v_err is not null, 'the app must not read task_funds directly';

  perform pg_temp.as_operator();
  v_json := public.plan_b_fund_terms(v_task, v_poster);
  assert (v_json ->> 'accept_minutes')::int = 24 * 60 + 120, format('Razorpay gives back two hours after invites close: %s', v_json);
  v_res := pg_temp.pay_round(v_task);
  assert v_res = 'authorized', format('paying sends the invites, got %s', v_res);
  assert public.plan_b_fund_authorized('forder_' || (pg_temp.fund_of(v_task)).id, 'fpay_again', v_c100) = 'already', 'a repeat is harmless';

  perform pg_temp.become(v_a);
  v_json := public.my_task_invites(v_task);
  assert v_json ->> 'status' = 'invited' and (v_json ->> 'paid')::boolean, format('A sees the paid invite: %s', v_json);
  assert (v_json ->> 'worker_share_minor')::bigint = v_s100, 'A sees their own share';

  v_err := pg_temp.err_as(v_c, format('select public.plan_b_accept_invite(%L)', v_task));
  assert v_err ilike 'Add your UPI%', format('a worker without UPI cannot accept, got %s', coalesce(v_err, 'success'));

  -- inviting again within what was paid is fine (a dearer offer is refused in part 2)
  v_err := pg_temp.err_as(v_poster, format('select public.plan_b_invite(%L, array[%L]::uuid[], array[90000]::bigint[])', v_task, v_bid_c));
  assert v_err is null, format('re-inviting an offer within what was paid works, got %s', v_err);

  -- B accepts first, then A is too late
  perform pg_temp.become(v_b);
  v_json := public.plan_b_accept_invite(v_task);
  assert v_json ->> 'status' = 'accepted', format('B accepts: %s', v_json);
  v_err := pg_temp.err_as(v_a, format('select public.plan_b_accept_invite(%L)', v_task));
  assert v_err ilike 'Someone else accepted first%', format('the second accept loses, got %s', coalesce(v_err, 'success'));
  assert pg_temp.invite_of(v_task, v_a) = 'lost' and pg_temp.invite_of(v_task, v_b) = 'accepted', 'A lost, B accepted';
  assert exists (select 1 from public.notifications n where n.user_id = v_a and n.kind = 'invite_lost'), 'A is told someone else took it';

  perform pg_temp.as_operator();
  assert (select status from public.tasks where id = v_task) = 'LOCKED'
     and (select locked_minor from public.tasks where id = v_task) = 80000, 'the task is hired at B''s price';
  v_fund := pg_temp.fund_of(v_task);
  assert v_fund.status = 'capture_asked' and v_fund.winner_id = v_b, 'the round waits for the capture';
  select * into v_hold from public.task_holds where id = v_fund.hold_id;
  assert v_hold.status = 'awaiting_payment' and v_hold.charged_minor = v_c80 and v_hold.provider_order_id is null,
    format('B''s hold waits, priced at B''s offer, with no order id yet: %s', to_jsonb(v_hold));

  v_err := pg_temp.err_as(v_poster, format('select public.plan_b_cancel_invite(%L)', v_task));
  assert v_err ilike 'A helper already accepted%', format('invites cannot be cancelled after an accept, got %s', coalesce(v_err, 'success'));

  -- Razorpay's own "captured" message arrives first: it must not mark the hold paid
  perform pg_temp.as_operator();
  assert public.plan_b_mark_paid(v_fund.provider_order_id, v_fund.provider_payment_id, null, v_c100) = 'unknown',
    'mark_paid knows nothing of the round''s order until the capture is recorded';

  v_json := public.plan_b_claim_capture(v_fund.id);
  assert (v_json ->> 'amount_minor')::bigint = v_c100 and (v_json ->> 'charged_minor')::bigint = v_c80
     and v_json ->> 'payee_account_id' = 'acc_inv_b', format('the claim carries both amounts and B''s account: %s', v_json);
  assert public.plan_b_claim_capture(v_fund.id) is null, 'a second claim within ten minutes gets nothing';
  v_res := public.plan_b_record_capture(v_fund.id, true, 'ftr_main', null);
  assert v_res = 'held', format('the capture holds B''s money, got %s', v_res);
  select * into v_hold from public.task_holds where id = v_fund.hold_id;
  assert v_hold.status = 'held' and v_hold.provider_transfer_id = 'ftr_main' and v_hold.provider_order_id = v_fund.provider_order_id,
    format('the hold is held with the transfer: %s', to_jsonb(v_hold));
  assert (select funded_at from public.tasks where id = v_task) is not null, 'the task is funded';
  assert (select coalesce(sum(amount_minor), 0) from public.money_ledger where hold_id = v_hold.id and kind = 'paid') = v_c100,
    'the ledger shows everything the poster paid (the nightly match adds up)';
  assert (select coalesce(sum(amount_minor), 0) from public.money_ledger where hold_id = v_hold.id and kind = 'refunded') = v_c100 - v_c80,
    'and the difference refunded at once';
  assert public.plan_b_record_capture(v_fund.id, true, 'ftr_main', null) = 'already', 'recording twice is harmless';

  -- ---- 2. an unpaid pick is replaced; the cap holds -------------------------------------------
  v_task  := pg_temp.post(v_poster, 'invite replace');
  v_bid_a := pg_temp.offer(v_task, v_a, 50000);
  v_bid_b := pg_temp.offer(v_task, v_b, 60000);
  perform pg_temp.become(v_poster);
  perform public.plan_b_invite(v_task, array[v_bid_a], array[50000]::bigint[]);
  v_json := public.plan_b_invite(v_task, array[v_bid_b], array[60000]::bigint[]);
  assert jsonb_array_length(v_json -> 'invites') = 1 and v_json -> 'invites' -> 0 ->> 'worker_id' = v_b::text,
    format('a new pick before payment replaces the old one: %s', v_json);
  perform pg_temp.as_operator();
  assert (select count(*) from public.task_funds where task_id = v_task and status = 'cancelled') = 1, 'the old unpaid round ended';
  insert into public.settings (key, value) values ('plan_b_max_invites', '1'::jsonb)
  on conflict (key) do update set value = excluded.value;
  v_err := pg_temp.err_as(v_poster, format('select public.plan_b_invite(%L, array[%L, %L]::uuid[], array[50000, 60000]::bigint[])', v_task, v_bid_a, v_bid_b));
  assert v_err ilike 'You can invite up to 1%', format('the cap holds, got %s', coalesce(v_err, 'success'));
  perform pg_temp.as_operator();
  delete from public.settings where key = 'plan_b_max_invites';

  -- after payment, an offer dearer than what was paid cannot be added
  perform pg_temp.become(v_poster);
  perform public.plan_b_invite(v_task, array[v_bid_a], array[50000]::bigint[]);
  perform pg_temp.pay_round(v_task);
  v_err := pg_temp.err_as(v_poster, format('select public.plan_b_invite(%L, array[%L]::uuid[], array[60000]::bigint[])', v_task, v_bid_b));
  assert v_err ilike 'This offer costs more than you paid%', format('a dearer offer cannot join a paid round, got %s', coalesce(v_err, 'success'));

  -- ---- 3. cancel one, then all: nothing taken, a single hire works again ------------------------
  v_task  := pg_temp.post(v_poster, 'invite cancel');
  v_bid_a := pg_temp.offer(v_task, v_a, 70000);
  v_bid_b := pg_temp.offer(v_task, v_b, 70000);
  perform pg_temp.become(v_poster);
  perform public.plan_b_invite(v_task, array[v_bid_a, v_bid_b], array[70000, 70000]::bigint[]);
  perform pg_temp.pay_round(v_task);
  perform pg_temp.become(v_poster);
  v_json := public.plan_b_cancel_invite(v_task, v_a);
  assert v_json ->> 'status' = 'authorized', 'one invite left keeps the round';
  assert pg_temp.invite_of(v_task, v_a) = 'cancelled', 'A''s invite is closed';
  assert exists (select 1 from public.notifications n where n.user_id = v_a and n.kind = 'invite_ended'), 'A is told';
  v_err := pg_temp.err_as(v_a, format('select public.plan_b_accept_invite(%L)', v_task));
  assert v_err ilike '%not open%', format('a cancelled invite cannot be accepted, got %s', coalesce(v_err, 'success'));
  perform pg_temp.become(v_poster);
  v_json := public.plan_b_cancel_invite(v_task, v_b);
  assert v_json ->> 'status' = 'cancelled', format('no invite left ends the round: %s', v_json);
  assert (pg_temp.fund_of(v_task)).status = 'cancelled', 'nothing will be collected';
  perform pg_temp.become(v_poster);
  perform public.lock_bid(v_bid_a, 'one_time', 70000);
  perform pg_temp.as_operator();
  assert exists (select 1 from public.task_holds where task_id = v_task and status = 'awaiting_payment'), 'a single hire works again';

  -- ---- 4. the only invitee says no ------------------------------------------------------------
  v_task  := pg_temp.post(v_poster, 'invite decline');
  v_bid_a := pg_temp.offer(v_task, v_a, 40000);
  perform pg_temp.become(v_poster);
  perform public.plan_b_invite(v_task, array[v_bid_a], array[40000]::bigint[]);
  perform pg_temp.pay_round(v_task);
  perform pg_temp.become(v_a);
  perform public.plan_b_decline_invite(v_task);
  assert (pg_temp.fund_of(v_task)).status = 'cancelled', 'everyone said no: the round ends';
  assert exists (select 1 from public.notifications n where n.user_id = v_poster and n.kind = 'invites_ended'), 'the poster is told';

  -- ---- 5. nobody accepts in time ---------------------------------------------------------------
  v_task  := pg_temp.post(v_poster, 'invite expiry');
  v_bid_a := pg_temp.offer(v_task, v_a, 40000);
  perform pg_temp.become(v_poster);
  perform public.plan_b_invite(v_task, array[v_bid_a], array[40000]::bigint[]);
  perform pg_temp.pay_round(v_task);
  perform pg_temp.as_operator();
  update public.task_funds set expires_at = now() - interval '1 minute' where task_id = v_task and status = 'authorized';
  v_err := pg_temp.err_as(v_a, format('select public.plan_b_accept_invite(%L)', v_task));
  assert v_err ilike 'This invite has ended%', format('an invite past its time cannot be accepted, got %s', coalesce(v_err, 'success'));
  perform pg_temp.as_operator();
  perform public.plan_b_expire_unpaid();
  assert (pg_temp.fund_of(v_task)).status = 'lapsed' and pg_temp.invite_of(v_task, v_a) = 'expired', 'the round lapses';
  assert exists (select 1 from public.notifications n where n.user_id = v_poster and n.kind = 'invites_expired'), 'the poster is told';

  -- ---- 6. the poster cancels the task while invites are out ------------------------------------
  v_task  := pg_temp.post(v_poster, 'invite task cancel');
  v_bid_a := pg_temp.offer(v_task, v_a, 40000);
  perform pg_temp.become(v_poster);
  perform public.plan_b_invite(v_task, array[v_bid_a], array[40000]::bigint[]);
  perform pg_temp.pay_round(v_task);
  perform pg_temp.become(v_poster);
  perform public.cancel_task(v_task, 'changed my mind');
  assert (pg_temp.fund_of(v_task)).status = 'cancelled' and pg_temp.invite_of(v_task, v_a) = 'cancelled', 'cancelling the task ends the round';

  -- ---- 7. Razorpay refuses the capture: the hire is undone ------------------------------------
  v_task  := pg_temp.post(v_poster, 'invite capture refused');
  v_bid_a := pg_temp.offer(v_task, v_a, 40000);
  perform pg_temp.become(v_poster);
  perform public.plan_b_invite(v_task, array[v_bid_a], array[40000]::bigint[]);
  perform pg_temp.pay_round(v_task);
  perform pg_temp.become(v_a);
  perform public.plan_b_accept_invite(v_task);
  v_res := pg_temp.capture(v_task, false);
  assert v_res = 'failed', format('a refused capture fails the round, got %s', v_res);
  perform pg_temp.as_operator();
  assert (select status from public.tasks where id = v_task) = 'OPEN', 'the task opens again';
  assert not (select is_locked from public.bids where id = v_bid_a), 'A''s offer is free again';
  assert (select status from public.task_holds where task_id = v_task order by created_at desc limit 1) = 'expired', 'the hold ends';

  -- ---- 8. the task is cancelled after an accept, before the capture: it all goes back ------------
  v_task  := pg_temp.post(v_poster, 'invite cancel before capture');
  v_bid_a := pg_temp.offer(v_task, v_a, 40000);
  perform pg_temp.become(v_poster);
  perform public.plan_b_invite(v_task, array[v_bid_a], array[40000]::bigint[]);
  perform pg_temp.pay_round(v_task);
  perform pg_temp.become(v_a);
  perform public.plan_b_accept_invite(v_task);
  perform pg_temp.become(v_poster);
  perform public.cancel_task(v_task, 'not needed');
  v_res := pg_temp.capture(v_task, true);
  assert v_res = 'refund', format('a capture for a cancelled task is sent straight back, got %s', v_res);
  perform pg_temp.as_operator();
  select * into v_hold from public.task_holds where task_id = v_task order by created_at desc limit 1;
  assert v_hold.status = 'refund_asked' and v_hold.refund_minor = v_hold.charged_minor, format('full refund asked: %s', to_jsonb(v_hold));

  -- the single-hire checkout must not take a second payment for a hold the invite round pays for
  v_task  := pg_temp.post(v_poster, 'invite no double pay');
  v_bid_a := pg_temp.offer(v_task, v_a, 40000);
  perform pg_temp.become(v_poster);
  perform public.plan_b_invite(v_task, array[v_bid_a], array[40000]::bigint[]);
  perform pg_temp.pay_round(v_task);
  perform pg_temp.become(v_a);
  perform public.plan_b_accept_invite(v_task);
  v_err := pg_temp.err_as(null, format('select public.plan_b_checkout_terms(%L, %L)', v_task, v_poster));
  assert v_err ilike 'This task is paid by your invite payment%', format('no second checkout for an invite hold, got %s', coalesce(v_err, 'success'));

  -- ---- 9. collected but the held transfer was refused: all of it goes back ----------------------
  perform pg_temp.as_operator();
  v_fund := pg_temp.fund_of(v_task);
  perform public.plan_b_claim_capture(v_fund.id);
  v_res := public.plan_b_record_capture(v_fund.id, false, null, 'transfer refused', true);
  assert v_res = 'refund', format('collected but not held asks for a refund, got %s', v_res);
  select * into v_hold from public.task_holds where id = v_fund.hold_id;
  assert v_hold.status = 'refund_asked' and v_hold.refund_minor = v_fund.amount_minor and v_hold.provider_payment_id = v_fund.provider_payment_id,
    format('the whole payment is refunded through the hold: %s', to_jsonb(v_hold));
  assert (select status from public.tasks where id = v_task) = 'OPEN', 'the task opens again';

  -- ---- 10. Razorpay refused to refund the difference: never booked as refunded, staff told -------
  v_task  := pg_temp.post(v_poster, 'invite extra refused');
  v_bid_a := pg_temp.offer(v_task, v_a, 100000);
  v_bid_b := pg_temp.offer(v_task, v_b, 80000);
  perform pg_temp.become(v_poster);
  perform public.plan_b_invite(v_task, array[v_bid_a, v_bid_b], array[100000, 80000]::bigint[]);
  perform pg_temp.pay_round(v_task);
  perform pg_temp.become(v_b);
  perform public.plan_b_accept_invite(v_task);
  perform pg_temp.as_operator();
  v_fund := pg_temp.fund_of(v_task);
  perform public.plan_b_claim_capture(v_fund.id);
  v_res := public.plan_b_record_capture(v_fund.id, true, 'ftr_extra', 'refund refused', false, false);
  assert v_res = 'held', format('the worker''s share is held all the same, got %s', v_res);
  assert not exists (select 1 from public.money_ledger where hold_id = v_fund.hold_id and kind = 'refunded'),
    'a refused refund of the difference is not written as refunded';
  assert (select note from public.task_funds where id = v_fund.id) like 'extra_refund_due:%',
    'the round keeps what is still owed to the poster';

  -- ---- 11. hire dropped while the capture ran, then the transfer was refused: still refunded --------
  v_task  := pg_temp.post(v_poster, 'invite dropped then refused');
  v_bid_b := pg_temp.offer(v_task, v_b, 80000);
  perform pg_temp.become(v_poster);
  perform public.plan_b_invite(v_task, array[v_bid_b], array[80000]::bigint[]);
  perform pg_temp.pay_round(v_task);
  perform pg_temp.become(v_b);
  perform public.plan_b_accept_invite(v_task);
  perform pg_temp.as_operator();
  v_fund := pg_temp.fund_of(v_task);
  update public.task_holds set status = 'expired', settled_at = now() where id = v_fund.hold_id;
  perform public.plan_b_claim_capture(v_fund.id);
  v_res := public.plan_b_record_capture(v_fund.id, false, null, 'transfer refused', true);
  assert v_res = 'refund', format('collected money is sent back even after the hire ended, got %s', v_res);
  select * into v_hold from public.task_holds where id = v_fund.hold_id;
  assert v_hold.status = 'refund_asked' and v_hold.refund_minor = v_fund.amount_minor,
    format('the expired hold carries the full refund: %s', to_jsonb(v_hold));

  raise notice 'plan_b_invites: all checks passed';
end;
$$;

rollback;
