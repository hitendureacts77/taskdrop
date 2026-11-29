-- Admin checks in policies run once per query, not once per row (migration 265, debug round 9 B180).
--
-- 1. No public policy calls `private.is_admin()` or `private.is_money_blind()` bare; each must be
--    wrapped as `(select ...)` so Postgres plans it once (an InitPlan) instead of per row.
-- 2. An admin still reads every audit row and every task through the wrapped policies.
--    (A non-admin refusal cannot be shown here: private.is_admin() is true for the operator
--    connection, session_user postgres, as noted in admin_growth.test.sql. The rewrite only adds
--    `(select ...)` around the same call, so the answer per statement is unchanged.)
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_admin_check_once.test.sql

begin;

do $$
declare
  v_bad text;
begin
  select string_agg(tablename || '.' || policyname, ', ') into v_bad
    from pg_policies
   where schemaname = 'public'
     and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ '(?<!SELECT )private\.(is_admin|is_money_blind)\(\)';
  if v_bad is not null then
    raise exception 'FAIL: policies call is_admin()/is_money_blind() per row (wrap in (select ...)): %', v_bad;
  end if;
end $$;

do $$
declare
  v_admin     uuid := gen_random_uuid();
  v_all_audit bigint;
  v_all_tasks bigint;
  v_n         bigint;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_admin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'rls265a+' || v_admin || '@taskdrop.test', '', now(), now(), now());
  insert into public.user_roles (user_id, role) values (v_admin, 'admin');

  -- What the table owner sees, before any policy applies.
  select count(*) into v_all_audit from public.admin_audit_log;
  select count(*) into v_all_tasks from public.tasks;

  perform set_config('role', 'authenticated', true);

  -- An admin (no session id in the token, so the young-session check passes) sees every row.
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  select count(*) into v_n from public.admin_audit_log;
  if v_n <> v_all_audit then
    raise exception 'FAIL: admin sees % audit rows, expected all %', v_n, v_all_audit;
  end if;
  select count(*) into v_n from public.tasks;
  if v_n <> v_all_tasks then
    raise exception 'FAIL: admin sees % tasks, expected all %', v_n, v_all_tasks;
  end if;

  perform set_config('role', 'postgres', true);
  raise notice 'PASS rls_admin_check_once';
end $$;

rollback;
