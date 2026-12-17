-- Migration 341: current Plan B, the money is held in TaskDrop's own account (provider 'taskdrop_account').
--
-- Customer pays by an ordinary Razorpay checkout (played here by plan_b_set_order / plan_b_mark_paid); on approval the
-- release does not move money, it writes one worker_payouts row that TaskDrop pays by hand (rail manual_bank) or through
-- RazorpayX (rail razorpayx). Covers: the payout row and its idempotence, who can read it, the admin queue and mark-sent,
-- cancel before start, the RazorpayX claim / record / webhook-lookup path, the money stop, and that the old Razorpay
-- flow (provider razorpay_route) still makes no payout row.
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/taskdrop_account_341.test.sql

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
  return v_task;
end;
$$;

create or replace function pg_temp.hold_of(p_task uuid) returns public.task_holds
language plpgsql as $$
declare
  v_hold public.task_holds;
begin
  perform pg_temp.as_operator();
  select * into v_hold from public.task_holds where task_id = p_task order by created_at desc limit 1;
  return v_hold;
end;
$$;

create or replace function pg_temp.pay(p_task uuid) returns text
language plpgsql as $$
declare
  v_hold public.task_holds := pg_temp.hold_of(p_task);
begin
  perform pg_temp.as_operator();
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/' || v_hold.id);
  return public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor);
end;
$$;

-- Worker starts, proves, marks done; poster approves. Leaves the hold at release_asked.
create or replace function pg_temp.approve(p_task uuid, p_poster uuid, p_worker uuid) returns void
language plpgsql as $$
begin
  perform pg_temp.become(p_worker);
  perform public.start_task(p_task);
  insert into public.task_proofs (task_id, worker_id, summary, files)
  values (p_task, p_worker, 'Finished the work as agreed', '[]'::jsonb);
  perform public.mark_work_done(p_task);
  perform pg_temp.become(p_poster);
  perform public.confirm_release(p_task);
  perform pg_temp.as_operator();
end;
$$;

-- Claim the waiting release and record it as done, as the money function would. Returns the claim's part.
create or replace function pg_temp.send_release(p_hold uuid) returns text
language plpgsql as $$
declare
  v_claim jsonb;
begin
  perform pg_temp.as_operator();
  v_claim := public.plan_b_claim_move(p_hold);
  if v_claim is null then return null; end if;
  perform public.plan_b_record_move(p_hold, v_claim ->> 'part', true, 'payout:' || (v_claim ->> 'key'), null);
  return v_claim ->> 'part';
end;
$$;

create or replace function pg_temp.ledger(p_hold uuid, p_kind text) returns bigint
language sql as $$
  select coalesce(sum(amount_minor), 0)::bigint from public.money_ledger where hold_id = p_hold and kind = p_kind;
$$;

create or replace function pg_temp.payout_of(p_hold uuid) returns public.worker_payouts
language plpgsql as $$
declare
  v_p public.worker_payouts;
begin
  perform pg_temp.as_operator();
  select * into v_p from public.worker_payouts where hold_id = p_hold order by created_at limit 1;
  return v_p;
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_worker uuid := gen_random_uuid();
  v_other  uuid := gen_random_uuid();
  v_admin  uuid := gen_random_uuid();
  v_price  constant bigint := 100000;
  v_task   uuid;
  v_hold   public.task_holds;
  v_po     public.worker_payouts;
  v_po2    public.worker_payouts;
  v_row    record;
  v_res    text;
  v_err    text;
  v_json   jsonb;
  v_id     uuid;
  v_n      bigint;
  v_cnt    int;
begin
  perform pg_temp.as_operator();

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'tdacct+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_worker), (v_other), (v_admin)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_poster, 'TD Poster'), (v_worker, 'TD Worker'), (v_other, 'TD Other'), (v_admin, 'TD Admin')
  on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_poster), (v_worker), (v_other) on conflict (user_id) do nothing;
  -- A full admin (no admin_staff row) counts as money staff.
  insert into public.user_roles (user_id, role) values (v_admin, 'admin') on conflict do nothing;
  insert into public.settings (key, value) values ('new_account_days', '0'::jsonb), ('new_account_tasks', '0'::jsonb)
  on conflict (key) do update set value = excluded.value;

  -- ---- current Plan B on -------------------------------------------------------------------
  update public.settings set value = to_jsonb('plan_b'::text) where key = 'money_flow';
  update public.settings set value = to_jsonb('taskdrop_account'::text) where key = 'money_provider';
  update public.settings set value = 'false'::jsonb where key = 'money_paused';
  insert into public.settings (key, value) values ('money_payout_rail', to_jsonb('manual_bank'::text))
  on conflict (key) do update set value = excluded.value;
  assert private.money_payout_rail() = 'manual_bank', 'the rail starts as manual_bank';

  -- ---- 1. payee, hire, pay, approve, release -> one due payout row --------------------------
  perform public.plan_b_save_payee(v_worker, 'taskdrop_account', 'td_' || v_worker, 'active', 'upi', 'UPI ••••@okhdfc');
  perform public.plan_b_save_destination(v_worker, 'upi', ' Worker@OkHDFC ', null, null, 'TD Worker');
  assert (select upi from private.payout_destinations where user_id = v_worker) = 'worker@okhdfc',
    'the UPI id is stored trimmed and lower case';
  assert private.payee_ready(v_worker), 'a taskdrop_account payee is ready while that is the provider';

  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'td341 approve');
  v_hold := pg_temp.hold_of(v_task);
  assert v_hold.provider = 'taskdrop_account' and v_hold.status = 'awaiting_payment',
    format('the hold should use the taskdrop_account provider, was %s / %s', v_hold.provider, v_hold.status);
  assert pg_temp.pay(v_task) = 'held', 'the exact payment holds the money';
  perform pg_temp.approve(v_task, v_poster, v_worker);
  v_hold := pg_temp.hold_of(v_task);
  assert v_hold.status = 'release_asked', format('approval asks for the release, was %s', v_hold.status);
  assert not exists (select 1 from public.worker_payouts where hold_id = v_hold.id), 'no payout row before the release is recorded';

  assert pg_temp.send_release(v_hold.id) = 'release', 'the release is claimed and recorded';
  v_hold := pg_temp.hold_of(v_task);
  assert v_hold.status = 'released', format('a recorded release finishes the hold, was %s', v_hold.status);
  assert (select count(*) from public.worker_payouts where hold_id = v_hold.id) = 1, 'exactly one payout row';
  v_po := pg_temp.payout_of(v_hold.id);
  assert v_po.status = 'due' and v_po.rail = 'manual_bank' and v_po.kind = 'release'
     and v_po.amount_minor = v_hold.release_minor and v_po.worker_id = v_worker and v_po.task_id = v_task,
    format('payout row wrong: %s %s %s %s', v_po.status, v_po.rail, v_po.kind, v_po.amount_minor);
  assert v_po.payout_key = 'payout:' || v_hold.release_key, format('payout key wrong: %s', v_po.payout_key);
  assert exists (select 1 from public.notifications where user_id = v_worker and task_id = v_task and kind = 'money_released'
                   and title = 'Your money is on its way'),
    'the worker is told the money is on its way';
  assert pg_temp.ledger(v_hold.id, 'released') = v_hold.release_minor and pg_temp.ledger(v_hold.id, 'paid_out') = 0,
    'released is booked, paid_out only when the money is sent';

  -- recording the same move again changes nothing
  perform public.plan_b_record_move(v_hold.id, 'release', true, 'again', null);
  assert (select count(*) from public.worker_payouts where hold_id = v_hold.id) = 1, 'a repeated record makes no second payout row';
  assert pg_temp.send_release(v_hold.id) is null, 'a finished hold has nothing more to claim';

  -- ---- 2. who can see it ---------------------------------------------------------------------
  perform pg_temp.become(v_worker);
  select count(*), coalesce(sum(amount_minor), 0) into v_n, v_cnt from public.my_payouts();
  assert v_n = 1 and v_cnt = v_hold.release_minor, format('the worker should see their one payout, saw %s / %s', v_n, v_cnt);
  assert (select status from public.my_payouts() limit 1) = 'due', 'the worker sees it as due';
  perform pg_temp.become(v_other);
  assert (select count(*) from public.my_payouts()) = 0, 'another person sees no payouts';
  perform pg_temp.become(v_poster);
  assert (select count(*) from public.my_payouts()) = 0, 'the customer sees no payouts';

  perform pg_temp.become(v_worker);
  v_err := null;
  begin
    perform 1 from public.worker_payouts limit 1;
  exception when others then v_err := sqlerrm;
  end;
  assert v_err like 'permission denied%', format('the app must not read worker_payouts, got %s', v_err);
  v_err := null;
  begin
    perform 1 from private.payout_destinations limit 1;
  exception when others then v_err := sqlerrm;
  end;
  assert v_err like 'permission denied%', format('the app must not read payout_destinations, got %s', v_err);
  perform pg_temp.as_operator();
  assert not has_table_privilege('authenticated', 'public.worker_payouts', 'select'), 'authenticated has no select on worker_payouts';
  assert not has_table_privilege('anon', 'public.worker_payouts', 'select'), 'anon has no select on worker_payouts';
  assert not has_table_privilege('authenticated', 'private.payout_destinations', 'select'), 'authenticated has no select on payout_destinations';
  assert not has_function_privilege('authenticated', 'public.plan_b_save_destination(uuid, text, text, text, text, text)', 'EXECUTE'),
    'the app must not save destinations directly';
  assert not has_function_privilege('authenticated', 'public.plan_b_record_payout(uuid, boolean, text, text, text, boolean)', 'EXECUTE'),
    'the app must not record payouts';
  assert not has_function_privilege('authenticated', 'public.plan_b_claim_payout(uuid)', 'EXECUTE'),
    'the app must not claim payouts';
  assert has_function_privilege('authenticated', 'public.my_payouts()', 'EXECUTE'), 'signed-in people can call my_payouts';
  assert not has_function_privilege('anon', 'public.my_payouts()', 'EXECUTE'), 'guests cannot call my_payouts';

  -- ---- 3. admin queue and mark sent ----------------------------------------------------------
  perform pg_temp.become(v_admin);
  select * into v_row from public.admin_worker_payout_queue('due') q where q.id = v_po.id;
  assert found and v_row.upi = 'worker@okhdfc' and v_row.status = 'due' and v_row.rail = 'manual_bank'
     and v_row.amount_minor = v_po.amount_minor and v_row.holder_name = 'TD Worker',
    'money staff see the full UPI id of a due payout';

  perform pg_temp.become(v_other);
  v_err := null;
  begin
    perform * from public.admin_worker_payout_queue('due');
  exception when others then v_err := sqlerrm;
  end;
  assert v_err like '%Admins only%' or v_err like '%staff role%', format('a non-staff person must be refused, got %s', v_err);
  v_err := null;
  begin
    perform public.admin_mark_payout_sent(v_po.id, 'UTR123456');
  exception when others then v_err := sqlerrm;
  end;
  assert v_err like '%Admins only%' or v_err like '%staff role%', format('a non-staff person cannot mark sent, got %s', v_err);

  perform pg_temp.become(v_admin);
  v_err := null;
  begin
    perform public.admin_mark_payout_sent(v_po.id, 'ab!');
  exception when others then v_err := sqlerrm;
  end;
  assert v_err like 'Type the bank reference%', format('a bad UTR must be refused, got %s', v_err);
  perform pg_temp.as_operator();
  assert (select status from public.worker_payouts where id = v_po.id) = 'due', 'a refused mark leaves the payout due';
  perform pg_temp.become(v_admin);

  v_po2 := public.admin_mark_payout_sent(v_po.id, 'UTR123456', 'sent by hand');
  assert v_po2.status = 'sent' and v_po2.utr = 'UTR123456' and v_po2.sent_by = v_admin and v_po2.sent_at is not null,
    format('mark sent should finish the payout, was %s', v_po2.status);
  perform pg_temp.as_operator();
  assert pg_temp.ledger(v_hold.id, 'paid_out') = v_hold.release_minor, 'the ledger records paid_out once, for the amount sent';
  assert (select count(*) from public.money_ledger where hold_id = v_hold.id and kind = 'paid_out') = 1, 'one paid_out row';
  assert exists (select 1 from public.notifications where user_id = v_worker and task_id = v_task and title = 'Your money was sent'),
    'the worker is told it was sent';
  assert exists (select 1 from public.admin_audit_log where actor = v_admin and action = 'money.payout_sent' and target_id = v_po.id::text),
    'marking sent is audited';

  perform pg_temp.become(v_admin);
  v_po2 := public.admin_mark_payout_sent(v_po.id, 'UTR 123456');
  assert v_po2.status = 'sent' and v_po2.utr = 'UTR123456', 'the same reference again returns the row unchanged';
  v_err := null;
  begin
    perform public.admin_mark_payout_sent(v_po.id, 'OTHER99999');
  exception when others then v_err := sqlerrm;
  end;
  assert v_err like '%already marked sent with another bank reference%', format('a second reference is refused (426), got %s', v_err);
  perform pg_temp.as_operator();
  assert (select count(*) from public.money_ledger where hold_id = v_hold.id and kind = 'paid_out') = 1, 'no second paid_out row';

  perform pg_temp.become(v_admin);
  select * into v_row from public.admin_worker_payout_queue('sent') q where q.id = v_po.id;
  assert found and v_row.upi = '••••@okhdfc' and v_row.utr = 'UTR123456', format('a sent payout shows a masked UPI, got %s', v_row.upi);
  assert not exists (select 1 from public.admin_worker_payout_queue('due') q where q.id = v_po.id), 'a sent payout leaves the due queue';
  perform pg_temp.become(v_worker);
  assert (select status from public.my_payouts() limit 1) = 'sent', 'the worker sees it as sent';

  -- ---- 4. cancel before start: refund, no payout row -----------------------------------------
  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'td341 cancel early');
  assert pg_temp.pay(v_task) = 'held', 'held before the cancel';
  perform pg_temp.become(v_poster);
  perform public.cancel_task(v_task, 'test');
  v_hold := pg_temp.hold_of(v_task);
  assert v_hold.provider = 'taskdrop_account' and v_hold.status = 'refund_asked' and v_hold.refund_minor = v_hold.charged_minor,
    format('an early cancel asks to refund everything, was %s', v_hold.status);
  assert pg_temp.send_release(v_hold.id) = 'refund', 'the refund is claimed and recorded';
  v_hold := pg_temp.hold_of(v_task);
  assert v_hold.status = 'refunded', format('the refund finishes the hold, was %s', v_hold.status);
  assert pg_temp.ledger(v_hold.id, 'refunded') = v_hold.charged_minor, 'the ledger records the refund';
  assert not exists (select 1 from public.worker_payouts where hold_id = v_hold.id), 'a refund makes no worker payout';

  -- ---- 5. rail razorpayx ---------------------------------------------------------------------
  update public.settings set value = to_jsonb('razorpayx'::text) where key = 'money_payout_rail';
  assert private.money_payout_rail() = 'razorpayx', 'the rail switches to razorpayx';
  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'td341 razorpayx');
  perform pg_temp.pay(v_task);
  perform pg_temp.approve(v_task, v_poster, v_worker);
  v_hold := pg_temp.hold_of(v_task);
  assert pg_temp.send_release(v_hold.id) = 'release', 'the release is recorded';
  v_po := pg_temp.payout_of(v_hold.id);
  assert v_po.status = 'due' and v_po.rail = 'razorpayx' and v_po.amount_minor = v_hold.release_minor,
    format('a razorpayx payout row, was %s %s', v_po.status, v_po.rail);
  assert v_po.id in (select p from public.plan_b_payouts_to_send(100) p), 'a due razorpayx payout is listed to send';

  -- the money stop: nothing listed, nothing claimed
  update public.settings set value = 'true'::jsonb where key = 'money_paused';
  assert not exists (select 1 from public.plan_b_payouts_to_send(100) p), 'with the money stop on nothing is listed';
  assert public.plan_b_claim_payout(v_po.id) is null, 'with the money stop on a payout cannot be claimed';
  assert (select status from public.worker_payouts where id = v_po.id) = 'due', 'a blocked claim leaves the payout due';
  update public.settings set value = 'false'::jsonb where key = 'money_paused';

  v_json := public.plan_b_claim_payout(v_po.id);
  assert v_json is not null and v_json ->> 'key' = v_po.payout_key and v_json ->> 'upi' = 'worker@okhdfc'
     and (v_json ->> 'amount_minor')::bigint = v_po.amount_minor and v_json ->> 'method' = 'upi',
    format('the claim should carry the key and UPI, got %s', v_json);
  assert (select status from public.worker_payouts where id = v_po.id) = 'sending', 'a claimed payout is sending';
  assert public.plan_b_claim_payout(v_po.id) is null, 'a payout cannot be claimed twice';
  assert not exists (select 1 from public.plan_b_payouts_to_send(100) p where p = v_po.id), 'a sending payout is not listed again';

  -- RazorpayX accepted it but is still processing: keep the id, stay sending
  assert public.plan_b_record_payout(v_po.id, true, 'pout_1', null, null, false) = 'sending', 'processing stays sending';
  select * into v_po2 from public.worker_payouts where id = v_po.id;
  assert v_po2.status = 'sending' and v_po2.provider_payout_id = 'pout_1', 'the provider id is kept while sending';
  assert public.plan_b_payout_by_ref('pout_1') = v_po.id, 'the webhook finds the payout by RazorpayX id';
  assert public.plan_b_payout_by_ref(v_po.payout_key) = v_po.id, 'and by our key';
  assert public.plan_b_payout_by_ref('pout_unknown') is null, 'an unknown reference finds nothing';
  assert public.plan_b_claim_payout(v_po.id) is null, 'a payout RazorpayX already took is never sent twice';

  assert public.plan_b_record_payout(v_po.id, true, 'pout_1', 'UTR987654', null, true) = 'sent', 'the final webhook marks it sent';
  select * into v_po2 from public.worker_payouts where id = v_po.id;
  assert v_po2.status = 'sent' and v_po2.utr = 'UTR987654' and v_po2.sent_at is not null, 'sent with its UTR';
  assert pg_temp.ledger(v_hold.id, 'paid_out') = v_po.amount_minor, 'the ledger records paid_out';
  assert public.plan_b_record_payout(v_po.id, true, 'pout_1', 'UTR987654', null, true) = 'sent', 'a repeated webhook is harmless';
  assert (select count(*) from public.money_ledger where hold_id = v_hold.id and kind = 'paid_out') = 1, 'still one paid_out row';

  -- a failed payout: staff can then mark it sent by hand
  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'td341 razorpayx failed');
  perform pg_temp.pay(v_task);
  perform pg_temp.approve(v_task, v_poster, v_worker);
  v_hold := pg_temp.hold_of(v_task);
  perform pg_temp.send_release(v_hold.id);
  v_po := pg_temp.payout_of(v_hold.id);
  assert v_po.rail = 'razorpayx' and v_po.status = 'due', 'second razorpayx payout is due';
  assert public.plan_b_claim_payout(v_po.id) is not null, 'claimed';
  assert public.plan_b_record_payout(v_po.id, false, null, null, 'bank said no', null) = 'failed', 'a refused payout is failed';
  select * into v_po2 from public.worker_payouts where id = v_po.id;
  assert v_po2.status = 'failed' and v_po2.note = 'bank said no', 'failed keeps the note';

  perform pg_temp.become(v_admin);
  select * into v_row from public.admin_worker_payout_queue('failed') q where q.id = v_po.id;
  assert found and v_row.upi = 'worker@okhdfc', 'staff see full details of a failed payout';
  v_po2 := public.admin_mark_payout_sent(v_po.id, 'UTR555555');
  assert v_po2.status = 'sent' and v_po2.utr = 'UTR555555', 'staff can mark a failed razorpayx payout sent by hand';
  perform pg_temp.as_operator();
  assert pg_temp.ledger(v_hold.id, 'paid_out') = v_po.amount_minor, 'paid_out is booked for the hand-sent payout';

  -- a razorpayx payout that is still due cannot be marked sent by hand
  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'td341 razorpayx due');
  perform pg_temp.pay(v_task);
  perform pg_temp.approve(v_task, v_poster, v_worker);
  v_hold := pg_temp.hold_of(v_task);
  perform pg_temp.send_release(v_hold.id);
  v_po := pg_temp.payout_of(v_hold.id);
  perform pg_temp.become(v_admin);
  v_err := null;
  begin
    perform public.admin_mark_payout_sent(v_po.id, 'UTR777777');
  exception when others then v_err := sqlerrm;
  end;
  assert v_err like 'This payout is being sent by RazorpayX%', format('a due razorpayx payout is not for hand-marking, got %s', v_err);
  perform pg_temp.as_operator();
  update public.settings set value = to_jsonb('manual_bank'::text) where key = 'money_payout_rail';

  -- ---- 6. the old Razorpay flow (razorpay_route) makes no payout row -------------------------
  update public.settings set value = to_jsonb('razorpay_route'::text) where key = 'money_provider';
  perform public.plan_b_save_payee(v_worker, 'razorpay_route', 'acc_rz_' || v_worker, 'active', 'upi', 'UPI ••••@okhdfc');
  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'td341 old razorpay flow');
  v_hold := pg_temp.hold_of(v_task);
  assert v_hold.provider = 'razorpay_route', format('the old flow keeps its provider, was %s', v_hold.provider);
  assert pg_temp.pay(v_task) = 'held', 'the old flow holds the money';
  perform pg_temp.approve(v_task, v_poster, v_worker);
  v_hold := pg_temp.hold_of(v_task);
  assert pg_temp.send_release(v_hold.id) = 'release', 'the old flow release runs';
  v_hold := pg_temp.hold_of(v_task);
  assert v_hold.status = 'released', 'the old flow release finishes the hold';
  assert not exists (select 1 from public.worker_payouts where hold_id = v_hold.id), 'the old flow makes no worker payout row';
  assert exists (select 1 from public.notifications where user_id = v_worker and task_id = v_task and kind = 'money_released'
                   and body like '%was sent to your bank or UPI%'),
    'the old flow still says the money was sent';

  raise notice 'taskdrop_account_341: all checks passed';
end;
$$;

rollback;
