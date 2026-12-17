-- Migration 429: Supabase Auth holds a code made from the password, never the password itself.
-- Everything runs inside one transaction that is rolled back.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/password_door_429.test.sql

begin;

create or replace function pg_temp.person(p_email text, p_password text, p_meta jsonb) returns uuid
language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at,
                          updated_at, raw_app_meta_data, raw_user_meta_data)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          case when p_password = '' then '' else extensions.crypt(p_password, extensions.gen_salt('bf', 4)) end,
          now(), now(), now(), p_meta, '{}');
  return v;
end $$;

do $$
declare
  v_a uuid := pg_temp.person('door-a@example.test', 'typed password one', '{"provider":"email","password_set_at":"x"}');
  v_b uuid := pg_temp.person('door-b@example.test', 'typed password two', '{"provider":"email"}');
  v_none uuid := pg_temp.person('door-c@example.test', '', null);
  c_code constant text := 'Td1-' || repeat('A', 43);
  c_late constant text := 'Td1-' || repeat('B', 43);
  a record; b record; u record;
begin
  -- 1. One key an account, always the same, never the key behind them all.
  select * into a from public.password_door(v_a);
  select * into b from public.password_door(v_b);
  if a.user_key !~ '^[0-9a-f]{64}$' or a.moved or b.moved then raise exception 'FAIL 1a: %', a; end if;
  if a.user_key = b.user_key then raise exception 'FAIL 1b: two accounts share a key'; end if;
  if a.user_key <> (select user_key from public.password_door(v_a)) then raise exception 'FAIL 1c: the key changed'; end if;
  if exists (select 1 from private.password_door_key k where encode(k.key, 'hex') in (a.user_key, b.user_key)) then
    raise exception 'FAIL 1d: the key itself was handed out';
  end if;
  if exists (select 1 from public.password_door(gen_random_uuid())) then raise exception 'FAIL 1e: a key for nobody'; end if;

  -- 2. Moving stores the code, keeps the rest of the account, and ends the typed password.
  insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), v_a, now(), now());
  if not public.move_password_behind_door(v_a, c_code) then raise exception 'FAIL 2a: did not move'; end if;
  select * into u from auth.users where id = v_a;
  if u.encrypted_password <> extensions.crypt(c_code, u.encrypted_password) then raise exception 'FAIL 2b: the code does not sign in'; end if;
  if u.encrypted_password = extensions.crypt('typed password one', u.encrypted_password) then raise exception 'FAIL 2c: the typed password still works'; end if;
  if u.raw_app_meta_data ->> 'password_set_at' <> 'x' or not (select moved from public.password_door(v_a)) then raise exception 'FAIL 2d: %', u.raw_app_meta_data; end if;
  if not exists (select 1 from auth.sessions where user_id = v_a) then raise exception 'FAIL 2e: moving signed the person out'; end if;

  -- 3. Once moved, a late second call changes nothing; nobody else moved.
  if public.move_password_behind_door(v_a, c_late) then raise exception 'FAIL 3a: moved twice'; end if;
  if (select encrypted_password from auth.users where id = v_a) <> u.encrypted_password then raise exception 'FAIL 3b: overwritten'; end if;
  if (select moved from public.password_door(v_b)) then raise exception 'FAIL 3c: another account moved'; end if;

  -- 4. An account with no password (closed) gets none, and only a code can be stored.
  if public.move_password_behind_door(v_none, c_code) then raise exception 'FAIL 4a: a closed account got a password'; end if;
  begin
    perform public.move_password_behind_door(v_b, 'typed password two');
    raise exception 'FAIL 4b: a typed password was stored';
  exception when invalid_parameter_value then null;
  end;
end $$;

-- 5. Only the server may ask.
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.password_door(uuid)', 'execute')
       or has_function_privilege(r, 'public.move_password_behind_door(uuid, text)', 'execute')
       or has_table_privilege(r, 'private.password_door_key', 'select') then
      raise exception 'FAIL 5: % can reach the password door', r;
    end if;
  end loop;
  if not has_function_privilege('service_role', 'public.password_door(uuid)', 'execute') then raise exception 'FAIL 5b'; end if;
end $$;

select '429 password door: all passed' as result;
rollback;
