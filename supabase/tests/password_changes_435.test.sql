-- Migration 435: Supabase Auth changes a password only right after the server allowed it, once.
-- Everything runs inside one transaction that is rolled back.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/password_changes_435.test.sql
-- The guard itself looks at who opened the connection (Auth), so its refusal is tested here only where the tests may
-- become that role; the local end-to-end try covers it through Auth.

begin;

do $$
declare
  v uuid := gen_random_uuid();
  r text;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'change-435@example.test', 'old', now(), now(), now());

  -- 1. A database function (here: the test) may still change or clear it.
  update auth.users set encrypted_password = 'two' where id = v;
  update auth.users set encrypted_password = '' where id = v;

  -- 2. Allowing it twice keeps one row, with a short life.
  perform public.allow_password_change(v);
  perform public.allow_password_change(v);
  if (select count(*) from private.password_change_allowed where user_id = v and until between now() and now() + interval '31 seconds') <> 1 then
    raise exception 'FAIL 2: not allowed once';
  end if;

  -- 3. Only the server may allow it, and the guard is on.
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.allow_password_change(uuid)', 'execute')
       or has_table_privilege(r, 'private.password_change_allowed', 'insert') then
      raise exception 'FAIL 3: % can allow a change', r;
    end if;
  end loop;
  if not exists (select 1 from pg_trigger where tgname = 'guard_password_change' and tgrelid = 'auth.users'::regclass and tgenabled = 'O') then
    raise exception 'FAIL 3b: no guard';
  end if;
end $$;

-- 4. As Auth's own connection: refused without the word, passes with it once, other columns untouched.
do $$
declare v uuid := (select id from auth.users where email = 'change-435@example.test');
begin
  begin
    set local session authorization supabase_auth_admin;
  exception when others then
    raise notice '4 skipped: this login may not become supabase_auth_admin';
    return;
  end;
  update auth.users set updated_at = now() where id = v;
  update auth.users set encrypted_password = 'allowed' where id = v;
  begin
    update auth.users set encrypted_password = 'again' where id = v;
    raise exception 'FAIL 4: changed without the word';
  exception when insufficient_privilege then null;
  end;
end $$;
reset session authorization;

rollback;
select '435 password changes: all passed' as result;
