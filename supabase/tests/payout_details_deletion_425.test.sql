-- Migration 425: an account closes after its money has arrived, and its payout details go with it.
--
--   1. due, sending and failed payouts each block deletion (by the person and by staff), with a message that says why;
--      sent and cancelled do not.
--   2. After a deletion no payout detail is left; the payout record itself stays.
--   3. Details cannot be saved for a deleted account.
--   4. An account deleted earlier loses its details once nothing is owed, however often it is asked.
--   5. The "two accounts of one person" alert sees a shared bank account.
-- Everything is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/payout_details_deletion_425.test.sql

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

create or replace function pg_temp.codes(p_user uuid, p_by_admin boolean default false) returns text[]
language sql as $$
  select coalesce(array_agg(b ->> 'code'), '{}') from jsonb_array_elements(private.account_deletion_blockers(p_user, p_by_admin)) b;
$$;

do $$
declare
  v_poster uuid := pg_temp.make_user('Paying Customer');
  v_worker uuid := pg_temp.make_user('Paid Worker');
  v_old    uuid := pg_temp.make_user('Left Earlier');
  v_twin   uuid := pg_temp.make_user('Second Account');
  v_payout uuid;
  v_task   uuid;
  v_bid    uuid;
  v_status text;
  v_msg    text;
  v_row    public.worker_payouts;
begin
  insert into public.settings (key, value) values ('new_account_days', '0'::jsonb), ('new_account_tasks', '0'::jsonb)
  on conflict (key) do update set value = excluded.value;
  perform public.plan_b_save_destination(v_worker, 'bank', null, '123456789012', 'HDFC0001234', 'Paid Worker');
  perform public.plan_b_save_payee(v_worker, 'taskdrop_account', 'td_' || v_worker, 'active', 'bank', 'Bank ••9012');
  assert pg_temp.codes(v_worker) = '{}', format('nothing owed, nothing blocks: %s', pg_temp.codes(v_worker));

  -- 1. ------------------------------------------------------------------------------------------------
  v_payout := pg_temp.owe(v_poster, v_worker, 'manual_bank');
  foreach v_status in array array['due', 'sending', 'failed'] loop
    update public.worker_payouts set status = v_status where id = v_payout;
    v_msg := pg_temp.refused(format('select private.delete_account(%L)', v_worker));
    assert v_msg like '₹900.00 for your finished work%', format('%s must block with its amount, got %s', v_status, v_msg);
    assert pg_temp.codes(v_worker) = array[case v_status when 'failed' then 'PAYOUT_FAILED' else 'PAYOUT_DUE' end],
      format('%s: %s', v_status, pg_temp.codes(v_worker));
    assert pg_temp.codes(v_worker, true) = pg_temp.codes(v_worker), 'staff are stopped by the same payouts';
    assert pg_temp.codes(v_poster) = '{}', 'the customer is not held up by the worker''s payout';
  end loop;
  assert v_msg like '%Money%Help & support%', format('a failed payout says what to do: %s', v_msg);
  assert exists (select 1 from private.payout_destinations where user_id = v_worker), 'a refused deletion erases nothing';
  update public.worker_payouts set status = 'cancelled' where id = v_payout;
  assert pg_temp.codes(v_worker) = '{}', 'a cancelled payout does not block';

  -- 2. ------------------------------------------------------------------------------------------------
  update public.worker_payouts set status = 'failed' where id = v_payout;
  perform private.finish_payout(v_payout, true, true, null, 'UTR425001', null, v_poster);
  assert exists (select 1 from private.payout_destinations where user_id = v_worker), 'an open account keeps its details after a payout';
  perform private.delete_account(v_worker);
  assert not exists (select 1 from private.payout_destinations where user_id = v_worker), 'the bank account is erased';
  assert not exists (select 1 from public.payout_accounts where user_id = v_worker), 'and the payee row with its hint';
  select * into v_row from public.worker_payouts where id = v_payout;
  assert v_row.status = 'sent' and v_row.utr = 'UTR425001' and v_row.amount_minor = 90000, 'the payout record stays';

  -- 3. ------------------------------------------------------------------------------------------------
  v_msg := pg_temp.refused(format('select public.plan_b_save_destination(%L, ''upi'', ''a@okhdfc'', null, null, ''Paid Worker'')', v_worker));
  assert v_msg = 'This account is closed', format('a closed account takes no destination, got %s', v_msg);
  v_msg := pg_temp.refused(format('select public.plan_b_save_payee(%L, ''taskdrop_account'', ''td_x'', ''active'', ''upi'', ''UPI'')', v_worker));
  assert v_msg = 'This account is closed', format('nor a payee row, got %s', v_msg);

  -- 4. ------------------------------------------------------------------------------------------------
  perform public.plan_b_save_destination(v_old, 'upi', 'left@okhdfc', null, null, 'Left Earlier');
  v_payout := pg_temp.owe(v_poster, v_old, 'manual_bank');
  assert not private.forget_payout_details(v_old), 'an open account is never touched';
  update public.profiles set deleted_at = now() where id = v_old;
  assert not private.forget_payout_details(v_old), 'the details wait while the money is owed';
  assert exists (select 1 from private.payout_destinations where user_id = v_old), 'so staff can still pay';
  perform private.finish_payout(v_payout, true, true, null, 'UTR425002', null, v_poster);
  assert not exists (select 1 from private.payout_destinations where user_id = v_old), 'and go once it is sent';
  assert private.forget_payout_details(v_old) and private.forget_payout_details(v_old), 'asking again is harmless';

  -- 5. ------------------------------------------------------------------------------------------------
  perform public.plan_b_save_destination(v_poster, 'bank', null, '555566667777', 'ICIC0000001', 'One Person');
  perform public.plan_b_save_destination(v_twin, 'bank', null, '555566667777', 'ICIC0000001', 'One Person');
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Same bank account', 100000, 240) returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task, v_twin, 100000, 240) returning id into v_bid;
  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, status) values (v_task, v_bid, v_twin, 103000, 'assigned');
  assert (select count(*) from public.admin_alerts where kind = 'self_dealing' and data ->> 'taskId' = v_task::text) = 1,
    'a shared bank account leaves one alert';

  assert not has_function_privilege('authenticated', 'private.forget_payout_details(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'private.assert_account_open(uuid)', 'execute'), 'server only';
  raise notice 'payout_details_deletion_425: all checks passed';
end;
$$;

rollback;
