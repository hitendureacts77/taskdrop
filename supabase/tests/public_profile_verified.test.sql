-- The Verified badge other people see (migration 296).
--
-- What is asserted, read by a different signed-in person:
--   1. An active payout account makes `verified` true.
--   2. Pending, rejected, suspended or no payout account: false.
--   3. A deleted account is never verified.
--   4. The read exposes exactly five keys; nothing about the payout account leaks.
--   5. anon still cannot call it.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/public_profile_verified.test.sql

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
  return v_user;
end;
$$;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

do $$
declare
  v_helper  uuid := pg_temp.make_user('Checked Helper');
  v_viewer  uuid := pg_temp.make_user('Looking Customer');
  v_status  text;
  v_out     jsonb;
  v_failed  boolean;
begin
  -- No payout account.
  perform pg_temp.become(v_viewer);
  v_out := public.public_profile_stats(v_helper);
  perform set_config('role', 'postgres', true);
  assert (v_out ->> 'verified')::boolean = false, format('no account must not be verified: %s', v_out);
  assert (select array_agg(k order by k) from jsonb_object_keys(v_out) k)
       = array['jobsDone', 'leftAfterStart', 'tasksCompletedAsPoster', 'tasksPosted', 'verified'],
    format('public_profile_stats must expose exactly four keys: %s', v_out);

  insert into public.payout_accounts (user_id, provider, provider_account_id, status, method, method_hint, status_note)
  values (v_helper, 'simulated', 'acc_test_296', 'pending', 'upi', 'ab***@ok', 'kyc pending');

  foreach v_status in array array['pending', 'rejected', 'suspended'] loop
    update public.payout_accounts set status = v_status where user_id = v_helper;
    perform pg_temp.become(v_viewer);
    v_out := public.public_profile_stats(v_helper);
    perform set_config('role', 'postgres', true);
    assert (v_out ->> 'verified')::boolean = false, format('%s account must not be verified: %s', v_status, v_out);
  end loop;

  update public.payout_accounts set status = 'active' where user_id = v_helper;
  perform pg_temp.become(v_viewer);
  v_out := public.public_profile_stats(v_helper);
  perform set_config('role', 'postgres', true);
  assert (v_out ->> 'verified')::boolean = true, format('active account must be verified: %s', v_out);
  assert v_out::text not like '%acc_test_296%' and v_out::text not like '%ab***%' and v_out::text not ilike '%upi%'
     and v_out::text not like '%kyc%', format('payout details leaked: %s', v_out);

  -- Deleted account.
  update public.profiles set deleted_at = now() where id = v_helper;
  perform pg_temp.become(v_viewer);
  v_out := public.public_profile_stats(v_helper);
  perform set_config('role', 'postgres', true);
  assert (v_out ->> 'verified')::boolean = false, format('a deleted account must not be verified: %s', v_out);

  -- anon may not call it.
  perform set_config('role', 'anon', true);
  v_failed := false;
  begin
    perform public.public_profile_stats(v_helper);
  exception when insufficient_privilege then v_failed := true;
  end;
  perform set_config('role', 'postgres', true);
  assert v_failed, 'anon must not be able to read public_profile_stats';

  raise notice 'public_profile_verified: all checks passed';
end;
$$;

rollback;
