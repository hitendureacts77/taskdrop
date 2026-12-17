-- Migration 402 (task 2.25, finding F4): only Admin and Support lift an age lock, also through crm_unsuspend_user.
-- Sales can still lift an ordinary suspension.
--
-- One transaction, rolled back, so no rows are left behind.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/age_lock_unsuspend_402.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_owner() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end;
$$;

create or replace function pg_temp.refused(p_sql text) returns boolean
language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return sqlstate = '42501' or sqlerrm = 'Admins only';
end;
$$;

create or replace function pg_temp.person(p_digits text) returns uuid
language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
                          created_at, updated_at, raw_user_meta_data)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'p' || p_digits || '@phone.taskdrop.invalid', '', now(), now(), now(),
          jsonb_build_object('phone', p_digits));
  insert into public.profiles (id, display_name) values (v_id, 'Unsuspend 402 test') on conflict (id) do nothing;
  return v_id;
end;
$$;

do $$
declare
  v_support uuid := pg_temp.person('9888800402');
  v_sales   uuid := pg_temp.person('9888800403');
  v_minor   uuid := pg_temp.person('9888800404');
  v_other   uuid := pg_temp.person('9888800405');
begin
  insert into public.user_roles (user_id, role) values (v_support, 'admin'), (v_sales, 'admin') on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role) values (v_support, 'support'), (v_sales, 'sales');
  insert into public.user_suspensions (user_id, reason, suspended_by) values
    (v_minor, 'Under the minimum age (self-declared at the age check). Settle any money, then delete the account.', null),
    (v_other, 'Spam posts', v_support);

  -- Sales cannot lift the age lock ...
  perform pg_temp.become(v_sales);
  assert pg_temp.refused(format('select public.crm_unsuspend_user(%L, %L)', v_minor, 'ok')), 'FAIL: sales lifted an age lock';
  perform pg_temp.as_owner();
  assert exists (select 1 from public.user_suspensions where user_id = v_minor and lifted_at is null), 'FAIL: age lock was lifted';

  -- ... but can still lift an ordinary suspension.
  perform pg_temp.become(v_sales);
  perform public.crm_unsuspend_user(v_other, 'ok');
  perform pg_temp.as_owner();
  assert not exists (select 1 from public.user_suspensions where user_id = v_other and lifted_at is null), 'FAIL: sales could not lift an ordinary suspension';

  -- Support lifts the age lock.
  perform pg_temp.become(v_support);
  perform public.crm_unsuspend_user(v_minor, 'birth date checked');
  perform pg_temp.as_owner();
  assert not exists (select 1 from public.user_suspensions where user_id = v_minor and lifted_at is null), 'FAIL: support could not lift an age lock';

  raise notice 'age_lock_unsuspend_402: all checks passed';
end;
$$;

rollback;
