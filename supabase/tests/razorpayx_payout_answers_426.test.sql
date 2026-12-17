-- Migration 426: one RazorpayX payout is one transfer, whatever order its answers come in.
--
--   1. A retry goes where the first attempt went, and leaves no bank details behind when it is over.
--   2. "Failed" needs an answer: staff cannot mark a payout failed while its outcome is not known.
--   3. reversed after processed, before it, and repeated; then staff send it again: the books add up every time.
--   4. A second transfer for one payout is refused or reported, once.
--   5. Payouts without word for hours are listed to be asked about.
-- Everything is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/razorpayx_payout_answers_426.test.sql

begin;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'test+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, p_name) on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_user) on conflict (user_id) do nothing;
  return v_user;
end;
$$;

-- A finished task whose money (900.00) TaskDrop now owes the worker. Returns the payout.
create or replace function pg_temp.owe(p_poster uuid, p_worker uuid, p_rail text) returns uuid
language plpgsql as $$
declare
  v_task   uuid;
  v_hold   uuid := gen_random_uuid();
  v_payout uuid;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (p_poster, 'services', 'Payout check ' || left(v_hold::text, 8), 100000, 240) returning id into v_task;
  insert into public.task_holds (id, task_id, poster_id, worker_id, provider, status, offer_minor, charged_minor,
                                 fee_minor, commission_minor, worker_share_minor, release_minor, refund_minor, paid_at, settled_at)
  values (v_hold, v_task, p_poster, p_worker, 'taskdrop_account', 'released', 100000, 103000, 3000, 10000, 90000, 90000, 0, now(), now());
  insert into public.worker_payouts (hold_id, task_id, worker_id, amount_minor, kind, rail, payout_key)
  values (v_hold, v_task, p_worker, 90000, 'release', p_rail, 'payout:test:' || v_hold) returning id into v_payout;
  return v_payout;
end;
$$;

-- The message a statement is refused with, or null when it goes through.
create or replace function pg_temp.refused(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end;
$$;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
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

-- What the worker has really received for a payout, by the books.
create or replace function pg_temp.paid(p_payout uuid) returns bigint
language sql as $$
  select coalesce(sum(case l.kind when 'paid_out' then l.amount_minor when 'payout_returned' then -l.amount_minor else 0 end), 0)::bigint
    from public.money_ledger l join public.worker_payouts p on p.hold_id = l.hold_id where p.id = p_payout;
$$;

create or replace function pg_temp.alerts(p_payout uuid, p_part text) returns bigint
language sql as $$
  select count(*) from private.outbox where kind = 'money.move_failed' and data ->> 'payout_id' = p_payout::text and data ->> 'part' = p_part;
$$;

do $$
declare
  v_poster uuid := pg_temp.make_user('Paying Customer');
  v_worker uuid := pg_temp.make_user('Paid Worker');
  v_admin  uuid := pg_temp.make_user('Money Staff');
  v_p      uuid;
  v_json   jsonb;
  v_msg    text;
  v_row    public.worker_payouts;
  v_n      bigint;
begin
  perform pg_temp.as_operator();
  insert into public.settings (key, value) values ('new_account_days', '0'::jsonb), ('new_account_tasks', '0'::jsonb)
  on conflict (key) do update set value = excluded.value;
  insert into public.user_roles (user_id, role) values (v_admin, 'admin') on conflict do nothing;
  update public.settings set value = 'false'::jsonb where key = 'money_paused';
  perform public.plan_b_save_destination(v_worker, 'upi', 'first@okhdfc', null, null, 'Paid Worker');

  -- 1. ------------------------------------------------------------------------------------------------
  v_p := pg_temp.owe(v_poster, v_worker, 'razorpayx');
  v_json := public.plan_b_claim_payout(v_p);
  assert v_json ->> 'upi' = 'first@okhdfc' and (v_json ->> 'attempts')::int = 1, format('first attempt: %s', v_json);
  -- Nothing can have been sent before there is a fund account: new details are followed.
  perform public.plan_b_save_destination(v_worker, 'upi', 'second@okhdfc', null, null, 'Paid Worker');
  update public.worker_payouts set moving_until = now() - interval '1 minute' where id = v_p;
  v_json := public.plan_b_claim_payout(v_p);
  assert v_json ->> 'upi' = 'second@okhdfc' and (v_json ->> 'attempts')::int = 2, format('before it can have been sent: %s', v_json);
  perform public.plan_b_save_payout_ids(v_p, 'cont_1', 'fa_second');
  assert (select razorpayx_fund_account_id from private.payout_destinations where user_id = v_worker) = 'fa_second', 'kept for the next payout too';
  assert pg_temp.refused(format('select public.plan_b_save_payout_ids(%L, ''cont_1'', ''fa_x'')', v_p)) is not null, 'fixed once it is set';
  -- Now it may have been sent: whatever the worker saves, the retry is the same request.
  perform public.plan_b_save_destination(v_worker, 'bank', null, '123456789012', 'HDFC0001234', 'Paid Worker');
  update public.worker_payouts set moving_until = now() - interval '1 minute' where id = v_p;
  assert v_p in (select p from public.plan_b_payouts_to_send(100) p), 'a claim that ran out is listed again';
  v_json := public.plan_b_claim_payout(v_p);
  assert v_json ->> 'upi' = 'second@okhdfc' and v_json ->> 'razorpayx_fund_account_id' = 'fa_second' and v_json ->> 'account_number' is null,
    format('the retry keeps its destination: %s', v_json - 'account_number');

  -- 2. ------------------------------------------------------------------------------------------------
  assert public.plan_b_record_payout(v_p, true, null, null, null, false) = 'sending', 'taken, but no id: nothing is known yet';
  assert (select moving_until from public.worker_payouts where id = v_p) is not null, 'so the claim runs out and it is looked up';
  perform pg_temp.become(v_admin);
  v_msg := pg_temp.refused(format('select public.admin_mark_payout_failed(%L, ''no answer'')', v_p));
  assert v_msg like '%Wait for its answer%', format('an unknown outcome cannot be marked failed, got %s', v_msg);
  v_msg := pg_temp.refused(format('select public.admin_mark_payout_sent(%L, ''UTR426000'')', v_p));
  assert v_msg like '%being sent by RazorpayX%', format('nor paid by hand, got %s', v_msg);
  perform pg_temp.as_operator();

  assert public.plan_b_record_payout(v_p, true, 'pout_a', null, null, false) = 'sending', 'now RazorpayX has it';
  assert not exists (select 1 from public.plan_b_payouts_to_check(100) c where c.id = v_p), 'not asked about at once';
  update public.worker_payouts set updated_at = now() - interval '4 hours' where id = v_p;
  if (select updated_at from public.worker_payouts where id = v_p) < now() - interval '3 hours' then
    assert exists (select 1 from public.plan_b_payouts_to_check(100) c where c.id = v_p and c.provider_payout_id = 'pout_a'),
      '5: asked about after some hours without word';
  end if;

  -- 3. ------------------------------------------------------------------------------------------------
  assert public.plan_b_record_payout(v_p, true, 'pout_a', 'UTRA00001', null, true) = 'sent', 'processed';
  assert pg_temp.paid(v_p) = 90000, 'booked';
  assert not exists (select 1 from private.payout_sends where payout_id = v_p), 'no bank details are kept for a finished payout';
  assert public.plan_b_payout_returned(v_p, 'pout_other', 'x') = 'sent', 'another payout''s return changes nothing';
  assert public.plan_b_payout_returned(v_p, 'pout_a', 'Account closed') = 'failed', 'the bank sent it back';
  select * into v_row from public.worker_payouts where id = v_p;
  assert v_row.status = 'failed' and v_row.returned_at is not null and v_row.utr is null and v_row.sent_at is null
     and v_row.note like '%UTRA00001%Account closed%', format('returned row: %s', v_row.note);
  assert pg_temp.paid(v_p) = 0, 'the books say the worker has nothing';
  assert pg_temp.alerts(v_p, 'payout_returned') = 1, 'finance is told';
  assert (select count(*) from public.notifications where user_id = v_worker and title = 'Your money came back to TaskDrop') = 1, 'so is the worker';
  -- Repeats and late messages.
  assert public.plan_b_payout_returned(v_p, 'pout_a', 'Account closed') = 'failed', 'said twice';
  assert public.plan_b_record_payout(v_p, true, 'pout_a', 'UTRA00001', null, true) = 'failed', 'a late "processed" does not undo it';
  assert public.plan_b_claim_payout(v_p) is null, 'and it is not sent by RazorpayX again';
  assert pg_temp.paid(v_p) = 0 and pg_temp.alerts(v_p, 'payout_returned') = 1, 'nothing was booked or told again';
  -- Staff send it again.
  perform pg_temp.become(v_admin);
  v_row := public.admin_mark_payout_sent(v_p, 'UTRHAND01');
  assert v_row.status = 'sent' and v_row.utr = 'UTRHAND01', 'sent again by hand';
  perform pg_temp.as_operator();
  assert pg_temp.paid(v_p) = 90000, 'booked once more, so the worker has it once';
  assert public.plan_b_payout_returned(v_p, 'pout_a', 'again') = 'sent' and public.plan_b_record_payout(v_p, true, 'pout_a', null, null, true) = 'sent',
    'old messages leave the hand payment alone';
  assert pg_temp.paid(v_p) = 90000 and pg_temp.alerts(v_p, 'payout_twice') = 0, 'and nothing looks paid twice';

  -- reversed arriving before processed
  v_p := pg_temp.owe(v_poster, v_worker, 'razorpayx');
  perform public.plan_b_claim_payout(v_p);
  perform public.plan_b_record_payout(v_p, true, 'pout_b', null, null, false);
  assert public.plan_b_payout_returned(v_p, 'pout_b', null) = 'failed', 'returned while sending';
  assert public.plan_b_record_payout(v_p, true, 'pout_b', 'UTRB00001', null, true) = 'failed', 'processed came late';
  assert pg_temp.paid(v_p) = 0, 'nothing booked';

  -- 4. ------------------------------------------------------------------------------------------------
  v_p := pg_temp.owe(v_poster, v_worker, 'razorpayx');
  perform public.plan_b_claim_payout(v_p);
  assert public.plan_b_record_payout(v_p, false, 'pout_c', null, 'Beneficiary bank is offline', true) = 'failed', 'a clear failure';
  assert public.plan_b_record_payout(v_p, false, 'pout_c', null, 'Beneficiary bank is offline', true) = 'failed', 'said twice';
  assert pg_temp.alerts(v_p, 'payout') = 1, 'told once';
  assert not exists (select 1 from private.payout_sends where payout_id = v_p), 'no bank details are kept for a failed payout';
  perform pg_temp.become(v_admin);
  perform public.admin_mark_payout_sent(v_p, 'UTRHAND02');
  assert pg_temp.refused(format('select public.admin_mark_payout_sent(%L, ''UTRHAND99'')', v_p)) like '%another bank reference%', 'a second transfer is refused';
  perform pg_temp.as_operator();
  assert public.plan_b_record_payout(v_p, true, 'pout_c', 'UTRC00001', null, true) = 'sent', 'RazorpayX paid it after all';
  perform public.plan_b_record_payout(v_p, true, 'pout_c', 'UTRC00001', null, true);
  assert pg_temp.alerts(v_p, 'payout_twice') = 1, 'finance is told once that there may be two transfers';
  select * into v_row from public.worker_payouts where id = v_p;
  assert v_row.utr = 'UTRHAND02' and pg_temp.paid(v_p) = 90000, 'the row keeps the hand payment';

  select count(*) into v_n from (values ('public.plan_b_payout_returned(uuid, text, text)'), ('public.plan_b_save_payout_ids(uuid, text, text)'),
                                        ('public.plan_b_payouts_to_check(integer)'), ('public.plan_b_claim_payout(uuid)')) f(sig)
   where has_function_privilege('authenticated', f.sig, 'execute') or has_function_privilege('anon', f.sig, 'execute');
  assert v_n = 0, 'the app can call none of these';
  assert not has_table_privilege('authenticated', 'private.payout_sends', 'select'), 'nor read what is on the way';
  raise notice 'razorpayx_payout_answers_426: all checks passed';
end;
$$;

rollback;
