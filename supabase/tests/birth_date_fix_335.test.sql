-- Migration 335 (plan 1.36): support corrects a birth date that was typed wrong.
--
-- One transaction, rolled back, so no rows are left behind.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/birth_date_fix_335.test.sql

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
  return true;
end;
$$;

create or replace function pg_temp.phone_user(p_digits text, p_meta text default null) returns uuid
language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
                          created_at, updated_at, raw_user_meta_data)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'p' || p_digits || '@phone.taskdrop.invalid', '', now(), now(), now(),
          jsonb_build_object('phone', coalesce(p_meta, p_digits)));
  insert into public.profiles (id, display_name) values (v_id, 'Fix test') on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_id) on conflict (user_id) do nothing;
  return v_id;
end;
$$;

do $$
declare
  v_young   date := ((now() at time zone 'Asia/Kolkata')::date - interval '15 years')::date;
  v_staff   uuid := pg_temp.phone_user('9888800350');
  v_finance uuid := pg_temp.phone_user('9888800351');
  v_used    uuid := pg_temp.phone_user('9888800352');
  v_bad     uuid := pg_temp.phone_user('9888800353');
  v_empty   uuid;
  v_thief   uuid;
  v_out     text;
  v_ok      boolean;
begin
  insert into public.user_roles (user_id, role) values (v_staff, 'admin'), (v_finance, 'admin') on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role) values (v_finance, 'finance');

  -- ---- 1. an account with a post is locked out by a typo; support lets it back in -------------------------------
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_used, 'services', 'Fix test post', 10000, 60);
  perform pg_temp.become(v_used);
  v_out := public.record_birth_date(v_young);
  perform pg_temp.as_owner();
  assert v_out = 'blocked' and (select banned_until > now() from auth.users where id = v_used), 'the typo locks the account';

  -- Only people-area staff, only an adult date, and only with a reason.
  perform pg_temp.become(v_used);
  assert pg_temp.refused(format('select public.admin_fix_birth_date(%L, %L, %L)', '1990-01-01', 'me', v_used)), 'FAIL: a user fixed their own date';
  perform pg_temp.become(v_finance);
  assert pg_temp.refused(format('select public.admin_fix_birth_date(%L, %L, %L)', '1990-01-01', 'x', v_used)), 'FAIL: finance fixed a date';
  perform pg_temp.become(v_staff);
  assert pg_temp.refused(format('select public.admin_fix_birth_date(%L, %L, %L)', v_young, 'x', v_used)), 'FAIL: an under-18 date was saved';
  assert pg_temp.refused(format('select public.admin_fix_birth_date(%L, %L, %L)', '1990-01-01', ' ', v_used)), 'FAIL: no reason was needed';
  -- By the number, as support has it from the person.
  v_out := public.admin_fix_birth_date('1990-01-01', 'Saw their ID', null, '+91 98888 00352');
  perform pg_temp.as_owner();
  assert v_out = 'account', 'the number finds the account, got ' || v_out;
  assert (select passed and birth_date = '1990-01-01' from public.age_checks where user_id = v_used), 'FAIL: the account must pass';
  assert (select banned_until is null from auth.users where id = v_used), 'FAIL: the sign-in lock must lift';
  assert not exists (select 1 from public.user_suspensions where user_id = v_used and lifted_at is null), 'FAIL: the suspension must lift';
  assert not exists (select 1 from private.age_refusals
                      where subject_hash = any (private.age_user_hashes(v_used)) and cleared_at is null), 'FAIL: the refusal must clear';
  assert exists (select 1 from public.admin_audit_log
                  where action = 'people.fix_birth_date' and target_id = v_used::text and actor = v_staff and detail = 'Saw their ID'), 'it is audited';

  -- ---- 2. a suspension staff gave for another reason stays ----------------------------------------------------------
  insert into public.user_suspensions (user_id, reason, suspended_by) values (v_bad, 'Spam', v_staff);
  perform pg_temp.become(v_staff);
  v_out := public.admin_fix_birth_date('1990-01-01', 'Saw their ID', v_bad);
  perform pg_temp.as_owner();
  assert v_out = 'still_suspended' and exists (select 1 from public.user_suspensions where user_id = v_bad and lifted_at is null),
    'FAIL: a staff suspension must stay';

  -- ---- 3. no account: the date waits for the number, and only for whoever proves it --------------------------------
  v_empty := pg_temp.phone_user('9888800354');
  perform pg_temp.become(v_empty);
  v_out := public.record_birth_date(v_young);
  perform pg_temp.as_owner();
  assert not exists (select 1 from auth.users where id = v_empty), 'the unused account was deleted';
  perform pg_temp.become(v_staff);
  v_out := public.admin_fix_birth_date('1991-02-03', 'Saw their ID', null, '9888800354');
  perform pg_temp.as_owner();
  assert v_out = 'next_sign_in', 'got ' || v_out;
  assert not exists (select 1 from private.age_fixes where subject_hash !~ '^[0-9a-f]{64}$'), 'FAIL: only keyed hashes are kept';

  v_thief := pg_temp.phone_user('9888800355', '9888800354');
  perform pg_temp.become(v_thief);
  v_ok := public.use_age_fix();
  perform pg_temp.as_owner();
  assert not v_ok, 'FAIL: a number only written in the account''s own metadata took the fix';
  assert exists (select 1 from auth.users where id = v_thief), 'asking without closeUnused deletes nothing';

  -- The person writes a refused stranger's number in their metadata: that refusal must stay.
  insert into private.age_refusals (subject_hash) select unnest(private.age_subject_hashes(null, '9888800357')) on conflict do nothing;
  v_empty := pg_temp.phone_user('9888800354', '9888800357');
  perform pg_temp.become(v_empty);
  v_ok := public.use_age_fix(true);
  perform pg_temp.as_owner();
  assert v_ok and (select passed and birth_date = '1991-02-03' from public.age_checks where user_id = v_empty), 'FAIL: the person must get in';
  assert not exists (select 1 from private.age_fixes where subject_hash = any (private.age_proved_hashes(v_empty))), 'a fix is used once';
  assert not exists (select 1 from private.age_fixes where subject_hash = any (private.age_subject_hashes(null, '9888800354'))), 'FAIL: part of the fix is left';
  assert not exists (select 1 from private.age_refusals where cleared_at is not null
                      and subject_hash = any (private.age_subject_hashes(null, '9888800357'))), 'FAIL: a stranger''s refusal was cleared';
  -- Asked again (the app may ask twice): still in, nothing deleted.
  perform pg_temp.become(v_empty);
  v_ok := public.use_age_fix(true);
  perform pg_temp.as_owner();
  assert v_ok and exists (select 1 from auth.users where id = v_empty), 'FAIL: the second ask must not undo the first';

  -- ---- 4. "Support fixed my birth date" when support did not: the new account goes again; a used one never does ----
  perform pg_temp.become(v_thief);
  v_ok := public.use_age_fix(true);
  perform pg_temp.as_owner();
  assert not v_ok and not exists (select 1 from auth.users where id = v_thief), 'FAIL: the just-made account must go';
  v_thief := pg_temp.phone_user('9888800356');
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_thief, 'services', 'Fix test used', 10000, 60);
  perform pg_temp.become(v_thief);
  v_ok := public.use_age_fix(true);
  perform pg_temp.as_owner();
  assert not v_ok and exists (select 1 from auth.users where id = v_thief), 'FAIL: an account in use must never be deleted here';

  -- ---- 5. grants ---------------------------------------------------------------------------------------------------
  assert not has_function_privilege('anon', 'public.admin_fix_birth_date(date, text, uuid, text, text)', 'EXECUTE'), 'FAIL: anon can fix dates';
  assert not has_function_privilege('anon', 'public.use_age_fix(boolean)', 'EXECUTE'), 'FAIL: anon can ask';
  assert not has_function_privilege('authenticated', 'private.pass_age_check(uuid, date, uuid)', 'EXECUTE'), 'FAIL: clients can pass themselves';
  assert not has_table_privilege('authenticated', 'private.age_fixes', 'SELECT'), 'FAIL: clients can read the fixes';
end;
$$;

rollback;
