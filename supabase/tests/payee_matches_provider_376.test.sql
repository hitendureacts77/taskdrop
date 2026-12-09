-- Migration 376: the worker's Money screen (my_money_mode) shows "Get paid is set up" only when the poster could
-- actually pay them (private.payee_ready): a payout account made under another money provider counts as not set up.
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/payee_matches_provider_376.test.sql

begin;

do $$
declare
  v_worker uuid := gen_random_uuid();
  v_mode   jsonb;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'postgres', true);
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_worker, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'p376+' || v_worker || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_worker, 'P376 Worker') on conflict (id) do nothing;
  update public.settings set value = to_jsonb('plan_b'::text) where key = 'money_flow';
  insert into public.settings (key, value) values ('money_provider', to_jsonb('simulated'::text))
  on conflict (key) do update set value = excluded.value;

  perform public.plan_b_save_payee(v_worker, 'simulated', 'sim_acc_' || v_worker, 'active', 'upi', 'UPI ••••@okicici');
  assert private.payee_ready(v_worker), 'a simulated payee is ready while simulated is the provider';

  perform set_config('request.jwt.claims', json_build_object('sub', v_worker, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
  v_mode := public.my_money_mode();
  assert v_mode -> 'payee' ->> 'status' = 'active', format('the worker sees Get paid set up: %s', v_mode);

  -- The provider changes: the old row no longer pays, so the worker must not be told it does.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'postgres', true);
  update public.settings set value = to_jsonb('taskdrop_account'::text) where key = 'money_provider';
  assert not private.payee_ready(v_worker), 'an account from the old provider is not ready';

  perform set_config('request.jwt.claims', json_build_object('sub', v_worker, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
  v_mode := public.my_money_mode();
  assert v_mode -> 'payee' = 'null'::jsonb or v_mode -> 'payee' is null,
    format('the worker should be asked to set up again, not told it is set up: %s', v_mode);
  assert v_mode ->> 'provider' = 'taskdrop_account', 'the mode names the current provider';

  -- Saving the details again under the new provider makes them payable and shown again.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'postgres', true);
  perform public.plan_b_save_payee(v_worker, 'taskdrop_account', 'td_' || v_worker, 'active', 'upi', 'UPI ••••@okicici');
  assert private.payee_ready(v_worker), 'saving again under the current provider makes the worker payable';
  perform set_config('request.jwt.claims', json_build_object('sub', v_worker, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
  assert public.my_money_mode() -> 'payee' ->> 'status' = 'active', 'and the worker sees it set up again';

  raise notice 'payee_matches_provider_376: ok';
end;
$$;

rollback;
