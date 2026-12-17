-- Every change of where a worker's money goes is told to them, once (migration 419). Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/payout_change_notice_419.test.sql

begin;

do $$
declare
  v_me uuid := gen_random_uuid();
  v_n  integer;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_me, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'pcn419+' || v_me || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_me, 'PCN Worker') on conflict (id) do nothing;

  -- The first set-up is not a change.
  perform public.plan_b_save_destination(v_me, 'upi', 'first@okaxis', null, null, 'PCN Worker');
  perform public.plan_b_save_payee(v_me, 'taskdrop_account', 'td_' || v_me, 'active', 'upi', 'UPI ••••@okaxis');
  select count(*) into v_n from public.notifications where user_id = v_me and title like '%were changed';
  assert v_n = 0, format('first set-up: %s notices', v_n);

  -- Saving the same details again is not one either, however they are typed.
  perform public.plan_b_save_destination(v_me, 'upi', ' First@okaxis ', null, null, 'PCN Worker');
  select count(*) into v_n from public.notifications where user_id = v_me and title like '%were changed';
  assert v_n = 0, format('same details: %s notices', v_n);

  -- Another UPI ID at the same bank is.
  perform public.plan_b_save_destination(v_me, 'upi', 'second@okaxis', null, null, 'PCN Worker');
  perform public.plan_b_save_payee(v_me, 'taskdrop_account', 'td_' || v_me, 'active', 'upi', 'UPI ••••@okaxis');
  select count(*) into v_n from public.notifications where user_id = v_me and title like '%were changed';
  assert v_n = 1, format('another UPI ID: %s notices', v_n);

  -- So is a bank account, and it is told once.
  perform public.plan_b_save_destination(v_me, 'bank', null, '123456789012', 'HDFC0001234', 'PCN Worker');
  perform public.plan_b_save_payee(v_me, 'taskdrop_account', 'td_' || v_me, 'active', 'bank', 'Bank ••9012');
  select count(*) into v_n from public.notifications where user_id = v_me and title like '%were changed';
  assert v_n = 2, format('a bank account: %s notices', v_n);
  assert exists (select 1 from public.notifications where user_id = v_me and body like '%Bank ••9012%'), 'the notice names it';
  assert not exists (select 1 from public.notifications where user_id = v_me and (body like '%123456789012%' or body like '%second@%')),
    'and never in full';
  assert private.push_allowed(v_me, 'payee_status'), 'it reaches the phone';

  raise notice 'PASS: payout_change_notice_419';
end;
$$;

rollback;
