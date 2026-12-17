-- Migration 350 (plan 1.41, area P): only Admin and Support can lift the age check, and every lift is audited.
--
-- One transaction, rolled back, so no rows are left behind.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/age_gate_staff_350.test.sql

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
  -- Only a staff-role refusal (42501) or "Admins only" counts, so a different error cannot pass as a refusal.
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
  insert into public.profiles (id, display_name) values (v_id, 'Age staff test') on conflict (id) do nothing;
  return v_id;
end;
$$;

do $$
declare
  v_admin   uuid := pg_temp.person('9888800360');
  v_support uuid := pg_temp.person('9888800361');
  v_sales   uuid := pg_temp.person('9888800362');
  v_finance uuid := pg_temp.person('9888800363');
  v_viewer  uuid := pg_temp.person('9888800364');
  v_person  uuid := pg_temp.person('9888800365');
  v_n       integer;
begin
  insert into public.user_roles (user_id, role) values (v_admin, 'admin'), (v_support, 'admin'), (v_sales, 'admin'),
    (v_finance, 'admin'), (v_viewer, 'admin') on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role) values
    (v_support, 'support'), (v_sales, 'sales'), (v_finance, 'finance'), (v_viewer, 'viewer');

  -- ---- 1. who may lift the age check -------------------------------------------------------------------------------
  perform pg_temp.become(v_sales);
  assert pg_temp.refused(format('select public.admin_clear_age_refusal(%L)', v_person)), 'FAIL: sales cleared an age refusal';
  assert pg_temp.refused(format('select public.admin_fix_birth_date(%L, %L, %L)', '1990-01-01', 'x', v_person)), 'FAIL: sales fixed a birth date';
  perform pg_temp.become(v_finance);
  assert pg_temp.refused(format('select public.admin_clear_age_refusal(%L)', v_person)), 'FAIL: finance cleared an age refusal';
  assert pg_temp.refused(format('select public.admin_fix_birth_date(%L, %L, %L)', '1990-01-01', 'x', v_person)), 'FAIL: finance fixed a birth date';
  perform pg_temp.become(v_viewer);
  assert pg_temp.refused(format('select public.admin_clear_age_refusal(%L)', v_person)), 'FAIL: viewer cleared an age refusal';
  assert pg_temp.refused(format('select public.admin_fix_birth_date(%L, %L, %L)', '1990-01-01', 'x', v_person)), 'FAIL: viewer fixed a birth date';
  perform pg_temp.become(v_person);
  assert pg_temp.refused(format('select public.admin_clear_age_refusal(%L)', v_person)), 'FAIL: a person cleared their own refusal';
  perform pg_temp.as_owner();
  assert not exists (select 1 from public.admin_audit_log where action = 'people.clear_age_refusal' and actor in (v_sales, v_finance, v_viewer, v_person)),
    'FAIL: a refused call left an audit line';

  -- Support and a full admin may, and each lift is written to the audit log with no phone number or email in it.
  perform pg_temp.become(v_support);
  v_n := public.admin_clear_age_refusal(v_person);
  perform pg_temp.as_owner();
  assert v_n = 0, 'nothing to clear, got ' || v_n;
  assert exists (select 1 from public.admin_audit_log where action = 'people.clear_age_refusal' and actor = v_support
                  and target_id = v_person::text and detail not like '%9888800365%'), 'FAIL: support''s lift is not audited';
  perform pg_temp.become(v_admin);
  v_n := public.admin_clear_age_refusal(v_person);
  perform pg_temp.as_owner();
  assert exists (select 1 from public.admin_audit_log where action = 'people.clear_age_refusal' and actor = v_admin), 'FAIL: the admin''s lift is not audited';
  perform pg_temp.become(v_support);
  perform public.admin_fix_birth_date('1990-01-01', 'Saw their ID', v_person);
  perform pg_temp.as_owner();
  assert (select passed and birth_date = '1990-01-01' from public.age_checks where user_id = v_person), 'FAIL: support could not fix a birth date';

  -- ---- 2. grants -------------------------------------------------------------------------------------------------------
  assert not has_function_privilege('anon', 'public.admin_clear_age_refusal(uuid, text, text)', 'EXECUTE'), 'FAIL: anon can clear refusals';
  assert not has_function_privilege('authenticated', 'private.require_age_staff()', 'EXECUTE'), 'FAIL: clients can call the staff check';
end;
$$;

rollback;
