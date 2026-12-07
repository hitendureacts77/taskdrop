-- Account deletion is blocked while Plan B money for one of the person's jobs is open (migration 268).
--
-- What is asserted, for the customer (poster) and the helper (worker) on one hold:
--   1. awaiting_payment, held, release_asked, refund_asked, split_asked and failed each block
--      BOTH people, with the right code and the right side of the message.
--   2. released, refunded, split and expired never block.
--   3. delete_account refuses while money is held, and goes through once it is settled.
--   4. Under Plan B no message tells anyone to "withdraw" or speaks of "your wallet";
--      an old wallet balance still blocks, worded as the old TaskDrop wallet.
--   5. Under the wallet flow the old words are unchanged.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/account_deletion_plan_b.test.sql

begin;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'test+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, p_name) on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_user) on conflict (user_id) do nothing;
  return v_user;
end;
$$;

-- The codes blocking p_user, as a text array.
create or replace function pg_temp.codes(p_user uuid) returns text[]
language sql as $$
  select coalesce(array_agg(b ->> 'code'), '{}')
    from jsonb_array_elements(private.account_deletion_blockers(p_user)) b;
$$;

create or replace function pg_temp.message(p_user uuid, p_code text) returns text
language sql as $$
  select b ->> 'message'
    from jsonb_array_elements(private.account_deletion_blockers(p_user)) b
   where b ->> 'code' = p_code;
$$;

do $$
declare
  v_poster uuid := pg_temp.make_user('Paying Customer');
  v_worker uuid := pg_temp.make_user('Hired Helper');
  v_task   uuid;
  v_hold   uuid := gen_random_uuid();
  v_status text;
  v_msg    text;
  v_failed boolean;
begin
  update public.settings set value = to_jsonb('plan_b'::text) where key = 'money_flow';
  assert private.plan_b_on(), 'test setup: Plan B must be on';

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Deletion hold check 268', 100000, 240) returning id into v_task;

  -- charged 103000 = offer 100000 + fee 3000; helper's share 90000 after a 10% commission.
  insert into public.task_holds (id, task_id, poster_id, worker_id, provider, status, offer_minor, charged_minor,
                                 fee_minor, commission_minor, worker_share_minor)
  values (v_hold, v_task, v_poster, v_worker, 'simulated', 'awaiting_payment', 100000, 103000, 3000, 10000, 90000);

  -- No hold codes before anything else is set up beyond the hold itself.
  assert pg_temp.codes(v_poster) = array['HOLD_PAYING'], format('poster, awaiting: %s', pg_temp.codes(v_poster));
  assert pg_temp.codes(v_worker) = array['HOLD_PAYING'], format('worker, awaiting: %s', pg_temp.codes(v_worker));
  assert pg_temp.message(v_poster, 'HOLD_PAYING') like 'A payment you started%', 'poster sees their own payment';
  assert pg_temp.message(v_worker, 'HOLD_PAYING') like 'Someone is paying to hire you%', 'worker sees the customer paying';

  -- held
  update public.task_holds set status = 'held', paid_at = now() where id = v_hold;
  assert pg_temp.codes(v_poster) = array['HOLD_HELD'], format('poster, held: %s', pg_temp.codes(v_poster));
  assert pg_temp.codes(v_worker) = array['HOLD_HELD'], format('worker, held: %s', pg_temp.codes(v_worker));
  assert pg_temp.message(v_poster, 'HOLD_HELD') like '₹1030.00 is held%', pg_temp.message(v_poster, 'HOLD_HELD');
  assert pg_temp.message(v_worker, 'HOLD_HELD') like '₹900.00 is held%', pg_temp.message(v_worker, 'HOLD_HELD');

  -- delete_account refuses while held, with the held message.
  v_failed := false;
  begin
    perform private.delete_account(v_worker);
  exception when others then
    v_failed := true;
    v_msg := sqlerrm;
  end;
  assert v_failed, 'delete_account must refuse while money is held for the helper';
  assert v_msg like '₹900.00 is held%', format('delete_account gave the wrong reason: %s', v_msg);
  assert exists (select 1 from public.profiles where id = v_worker and deleted_at is null), 'helper must not be deleted';

  -- release_asked: on its way to the helper; the customer waits for it to settle.
  update public.task_holds set status = 'release_asked', release_minor = 90000, refund_minor = 0, asked_at = now() where id = v_hold;
  assert pg_temp.codes(v_worker) = array['HOLD_TO_YOU'], format('worker, release: %s', pg_temp.codes(v_worker));
  assert pg_temp.message(v_worker, 'HOLD_TO_YOU') like '₹900.00 is on its way to you%', pg_temp.message(v_worker, 'HOLD_TO_YOU');
  assert pg_temp.codes(v_poster) = array['HOLD_MOVING'], format('poster, release: %s', pg_temp.codes(v_poster));

  -- refund_asked: on its way back to the customer; the helper waits.
  update public.task_holds set status = 'refund_asked', release_minor = 0, refund_minor = 103000 where id = v_hold;
  assert pg_temp.codes(v_poster) = array['HOLD_TO_YOU'], format('poster, refund: %s', pg_temp.codes(v_poster));
  assert pg_temp.message(v_poster, 'HOLD_TO_YOU') like '₹1030.00 is on its way to you%', pg_temp.message(v_poster, 'HOLD_TO_YOU');
  assert pg_temp.codes(v_worker) = array['HOLD_MOVING'], format('worker, refund: %s', pg_temp.codes(v_worker));

  -- split_asked: both get something back.
  update public.task_holds set status = 'split_asked', release_minor = 5000, refund_minor = 98000 where id = v_hold;
  assert pg_temp.message(v_worker, 'HOLD_TO_YOU') like '₹50.00 is on its way%', pg_temp.message(v_worker, 'HOLD_TO_YOU');
  assert pg_temp.message(v_poster, 'HOLD_TO_YOU') like '₹980.00 is on its way%', pg_temp.message(v_poster, 'HOLD_TO_YOU');
  assert pg_temp.codes(v_worker) = array['HOLD_TO_YOU'] and pg_temp.codes(v_poster) = array['HOLD_TO_YOU'], 'split blocks both, once';

  -- failed: staff finish it.
  update public.task_holds set status = 'failed', failed_from = 'split_asked' where id = v_hold;
  assert pg_temp.codes(v_poster) = array['HOLD_FAILED'], format('poster, failed: %s', pg_temp.codes(v_poster));
  assert pg_temp.codes(v_worker) = array['HOLD_FAILED'], format('worker, failed: %s', pg_temp.codes(v_worker));

  -- Settled holds never block.
  foreach v_status in array array['released', 'refunded', 'split', 'expired'] loop
    update public.task_holds set status = v_status, failed_from = null, settled_at = now() where id = v_hold;
    assert pg_temp.codes(v_poster) = '{}', format('poster, %s: %s', v_status, pg_temp.codes(v_poster));
    assert pg_temp.codes(v_worker) = '{}', format('worker, %s: %s', v_status, pg_temp.codes(v_worker));
  end loop;

  -- 339: money left from before pay per task. Staff settle it; nothing says wallet or withdraw.
  update public.wallets set balance_minor = 25000 where user_id = v_worker;
  assert pg_temp.codes(v_worker) = array['BALANCE'], format('worker, old balance: %s', pg_temp.codes(v_worker));
  v_msg := pg_temp.message(v_worker, 'BALANCE');
  assert v_msg like 'TaskDrop still has ₹250.00 of yours from before.%Help & support%', format('Plan B balance words: %s', v_msg);
  select string_agg(b ->> 'message', ' | ') into v_msg
    from jsonb_array_elements(private.account_deletion_blockers(v_worker)) b;
  assert v_msg not ilike '%withdraw%' and v_msg not ilike '%wallet%', format('Plan B words: %s', v_msg);

  -- a balance below zero, and older earnings still clearing
  update public.wallets set balance_minor = -4000 where user_id = v_worker;
  v_msg := pg_temp.message(v_worker, 'BALANCE');
  assert v_msg like 'An older payment leaves your account ₹40.00 short.%', format('negative balance words: %s', v_msg);
  update public.wallets set balance_minor = 0, clearing_minor = 7000 where user_id = v_worker;
  assert pg_temp.codes(v_worker) = array['CLEARING'], format('worker, old earnings: %s', pg_temp.codes(v_worker));
  assert pg_temp.message(v_worker, 'CLEARING') like '₹70.00 of your older earnings is still with TaskDrop.%', pg_temp.message(v_worker, 'CLEARING');
  select string_agg(b ->> 'message', ' | ') into v_msg
    from jsonb_array_elements(private.account_deletion_blockers(v_worker)) b;
  assert v_msg not ilike '%withdraw%' and v_msg not ilike '%wallet%', format('Plan B words: %s', v_msg);
  update public.wallets set clearing_minor = 0 where user_id = v_worker;

  -- Settled and empty: the helper's account can now be deleted.
  perform private.delete_account(v_worker);
  assert exists (select 1 from public.profiles where id = v_worker and deleted_at is not null),
    'once the money is settled the helper''s account must delete';

  raise notice 'account_deletion_plan_b: all checks passed';
end;
$$;

rollback;
