-- Migrations 412, 413 and 414: sign-in limits, ended sign-ins, adding a sign-in way, proved contacts, own rows.
-- Everything runs inside one transaction that is rolled back.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/sign_in_limits_412.test.sql

begin;

create or replace function pg_temp.person(p_email text, p_meta jsonb default '{}') returns uuid
language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at,
                          updated_at, raw_app_meta_data, raw_user_meta_data)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email, 'x', now(), now(), now(),
          '{"provider":"email","providers":["email"]}', p_meta);
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v, v::text, 'email', jsonb_build_object('sub', v, 'email', p_email), now(), now(), now());
  return v;
end $$;

-- A signed-in session whose sign-in (by p_method) was p_ago.
create or replace function pg_temp.session(p_user uuid, p_method text, p_ago interval) returns uuid
language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.sessions (id, user_id, created_at, updated_at) values (v, p_user, now() - p_ago, now());
  insert into auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method)
  values (gen_random_uuid(), v, now() - p_ago, now() - p_ago, p_method);
  return v;
end $$;

create or replace function pg_temp.link(p_user uuid, p_provider text, p_email text) returns boolean
language plpgsql as $$
begin
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), p_user, gen_random_uuid()::text, p_provider,
          jsonb_build_object('sub', 's', 'email', p_email, 'email_verified', true), now(), now(), now());
  return true;
exception when insufficient_privilege then return false;
end $$;

create or replace function pg_temp.act_as(p_user uuid, p_session uuid) returns void
language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2',
                    'session_id', p_session)::text, true);
$$;

-- 1. Password tries -----------------------------------------------------------------------------------------------
do $$
declare
  v_me uuid := pg_temp.person('p412@example.test');
  r record;
  i integer;
  v_n integer;
begin
  update public.profiles set username = 'limits_412' where id = v_me;

  -- A try counts as soon as it is allowed, before anyone knows how it went.
  for i in 1..8 loop
    select * into r from public.take_password_attempt('limits_412', 'ip-a');
    if r.wait_minutes <> 0 or r.attempt_id is null then raise exception 'FAIL 1a: try % refused', i; end if;
  end loop;
  select * into r from public.take_password_attempt('limits_412', 'ip-a');
  if r.wait_minutes <> 15 or r.attempt_id is not null then raise exception 'FAIL 1b: a ninth try was allowed'; end if;

  -- Another address is not held up by it, and is after its own eight.
  select * into r from public.take_password_attempt('limits_412', 'ip-b');
  if r.wait_minutes <> 0 then raise exception 'FAIL 1c: one address stopped another'; end if;
  perform public.settle_password_attempt(r.attempt_id, 'ok');

  -- Not judged: not counted.
  select * into r from public.take_password_attempt('limits_412', 'ip-c');
  perform public.settle_password_attempt(r.attempt_id, 'void');
  if exists (select 1 from public.password_attempts where ip = 'ip-c') then raise exception 'FAIL 1d: a void try stayed'; end if;

  -- The name's own wider limit stops an address it does not know, not one that has signed in before.
  insert into public.password_attempts (username, ip) select 'limits_412', 'ip-x' || g from generate_series(1, 40) g;
  select * into r from public.take_password_attempt('limits_412', 'ip-new');
  if r.wait_minutes <> 15 then raise exception 'FAIL 1e: no limit across addresses'; end if;
  select * into r from public.take_password_attempt('limits_412', 'ip-b');
  if r.wait_minutes <> 0 then raise exception 'FAIL 1f: a known address was stopped by others'; end if;

  -- The owner is told, once.
  perform public.settle_password_attempt(r.attempt_id, 'wrong');
  perform public.settle_password_attempt(r.attempt_id, 'wrong');
  select count(*) into v_n from public.notifications where user_id = v_me and title = 'Wrong password entered on your account';
  if v_n <> 1 then raise exception 'FAIL 1g: % notices', v_n; end if;

  -- One address over many names.
  insert into public.password_attempts (username, ip) select 'name_' || g, 'ip-many' from generate_series(1, 40) g;
  select * into r from public.take_password_attempt('other_name', 'ip-many');
  if r.wait_minutes <> 15 then raise exception 'FAIL 1h: no limit per address'; end if;
end $$;

-- 2. Code tries ---------------------------------------------------------------------------------------------------
do $$
declare v_n integer; i integer;
begin
  insert into public.auth_codes (phone, code, expires_at, asked_from) values ('9000041201', 'h', now() + interval '5 minutes', 'me');
  for i in 1..7 loop perform public.take_code_guess('9000041201', 'someone', 5); end loop;
  select count(*) into v_n from public.take_code_guess('9000041201', 'someone', 5);
  if v_n <> 0 then raise exception 'FAIL 2a: tries from elsewhere are not limited'; end if;
  for i in 1..5 loop
    select count(*) into v_n from public.take_code_guess('9000041201', 'me', 5);
    if v_n <> 1 then raise exception 'FAIL 2b: the asker lost try % to someone else', i; end if;
  end loop;
  select count(*) into v_n from public.take_code_guess('9000041201', 'me', 5);
  if v_n <> 0 then raise exception 'FAIL 2c: the asker has no limit'; end if;

  -- A code from before 412 has one count, as it had.
  insert into public.auth_codes (phone, code, expires_at, attempts) values ('9000041202', 'h', now() + interval '5 minutes', 4);
  select count(*) into v_n from public.take_code_guess('9000041202', 'anyone', 5);
  if v_n <> 1 then raise exception 'FAIL 2d'; end if;
  select count(*) into v_n from public.take_code_guess('9000041202', 'me', 5);
  if v_n <> 0 then raise exception 'FAIL 2e'; end if;
end $$;

-- 3. Ended sign-ins -----------------------------------------------------------------------------------------------
do $$
declare
  v_me   uuid := pg_temp.person('p413@example.test');
  v_here uuid := pg_temp.session(v_me, 'otp', '1 day');
  v_else uuid := pg_temp.session(v_me, 'otp', '1 day');
  v_left text[];
begin
  perform pg_temp.act_as(v_me, v_else);
  perform public.register_push_token('ExponentPushToken[413-else]', 'android');
  perform pg_temp.act_as(v_me, v_here);
  perform public.register_push_token('ExponentPushToken[413-here]', 'android');
  insert into public.push_tokens (token, user_id) values ('ExponentPushToken[413-old]', v_me);

  if not private.session_is_open() then raise exception 'FAIL 3a: an open sign-in reads as ended'; end if;
  perform public.end_my_sessions(false);
  select array_agg(token) into v_left from public.push_tokens where user_id = v_me;
  if v_left is distinct from array['ExponentPushToken[413-here]'] then raise exception 'FAIL 3b: left %', v_left; end if;
  if not private.session_is_open() then raise exception 'FAIL 3c: the kept sign-in was ended'; end if;
  perform pg_temp.act_as(v_me, v_else);
  if private.session_is_open() then raise exception 'FAIL 3d: an ended sign-in reads as open'; end if;
  -- Somebody else's session id does not help.
  perform pg_temp.act_as(pg_temp.person('q413@example.test'), v_here);
  if private.session_is_open() then raise exception 'FAIL 3e'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_me, 'role', 'authenticated')::text, true);
  if not private.session_is_open() then raise exception 'FAIL 3f: a token with no session was refused'; end if;
  perform set_config('request.jwt.claims', '', true);
end $$;

-- The file rule itself, as the app's role.
do $$
declare
  v_me  uuid := pg_temp.person('f413@example.test');
  v_sid uuid := pg_temp.session(v_me, 'otp', '1 day');
  v_n   integer;
begin
  insert into storage.objects (bucket_id, name, owner) values ('task-media', v_me || '/a.jpg', v_me);
  perform pg_temp.act_as(v_me, v_sid);
  set local role authenticated;
  select count(*) into v_n from storage.objects where name = v_me || '/a.jpg';
  reset role;
  if v_n <> 1 then raise exception 'FAIL 3g: own file not readable on an open sign-in'; end if;
  delete from auth.sessions where id = v_sid;
  set local role authenticated;
  select count(*) into v_n from storage.objects where name = v_me || '/a.jpg';
  reset role;
  if v_n <> 0 then raise exception 'FAIL 3h: file readable on an ended sign-in'; end if;
  perform set_config('request.jwt.claims', '', true);
end $$;

-- 4. Adding a sign-in way -----------------------------------------------------------------------------------------
do $$
declare
  v_old   uuid := pg_temp.person('a413@example.test');
  v_totp  uuid := pg_temp.person('b413@example.test');
  v_fresh uuid := pg_temp.person('c413@example.test');
  v_n integer;
begin
  perform pg_temp.session(v_old, 'otp', '20 minutes');
  perform pg_temp.session(v_totp, 'totp', '1 minute');
  perform pg_temp.session(v_fresh, 'otp', '1 minute');
  if pg_temp.link(v_old, 'google', 'x1@example.test') then raise exception 'FAIL 4a: added on an old sign-in'; end if;
  if pg_temp.link(v_totp, 'google', 'x2@example.test') then raise exception 'FAIL 4b: added on a second factor alone'; end if;
  if not pg_temp.link(v_fresh, 'google', 'x3@example.test') then raise exception 'FAIL 4c: refused on a fresh sign-in'; end if;
  select count(*) into v_n from public.notifications where user_id = v_fresh and title = 'Google sign-in was added to your account';
  if v_n <> 1 then raise exception 'FAIL 4d: not told'; end if;
  -- Supabase's own match: the account's email, or one already on it.
  if not pg_temp.link(v_old, 'google', 'A413@example.test') then raise exception 'FAIL 4e: own email refused'; end if;
  delete from auth.sessions where user_id = v_fresh;
  if not pg_temp.link(v_fresh, 'apple', 'x3@example.test') then raise exception 'FAIL 4f: an email already on it refused'; end if;
end $$;

-- A new account made with Google is not an added one.
do $$
declare v uuid := gen_random_uuid(); v_n integer;
begin
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'new413@example.test', now(), now(), now(),
          '{"provider":"google","providers":["google"]}', '{}');
  if not pg_temp.link(v, 'google', 'new413@example.test') then raise exception 'FAIL 4g: a new Google account refused'; end if;
  select count(*) into v_n from public.notifications where user_id = v and kind = 'security';
  if v_n <> 0 then raise exception 'FAIL 4h: a new account was told about its own sign-in'; end if;
end $$;

-- 5. Proved contacts ----------------------------------------------------------------------------------------------
do $$
declare
  v_me uuid := pg_temp.person('p414@example.test', '{"phone":"9000041401"}');
  v_ph uuid := pg_temp.person(private.phone_sign_in_address('9000041402'));
begin
  if private.age_user_hashes(v_me) && private.age_subject_hashes(null, '9000041401') then
    raise exception 'FAIL 5a: a number from the profile data counts as proved';
  end if;
  if not private.age_user_hashes(v_ph) @> private.age_subject_hashes(null, '9000041402') then
    raise exception 'FAIL 5b: a phone account''s own number does not count';
  end if;
end $$;

-- 6. Own rows -----------------------------------------------------------------------------------------------------
do $$
declare
  v_staff uuid := pg_temp.person('s414@example.test');
  v_boss  uuid := pg_temp.person('t414@example.test');
  v_refused boolean := false;
begin
  insert into public.user_roles (user_id, role) values (v_staff, 'admin'), (v_boss, 'admin') on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role) values (v_staff, 'support'), (v_boss, 'admin')
    on conflict (user_id) do update set staff_role = excluded.staff_role;
  delete from public.user_roles where user_id = v_staff and role <> 'admin';
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_staff, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  begin
    update public.user_roles set user_id = v_staff, role = 'worker' where user_id = v_boss and role = 'admin';
  exception when insufficient_privilege then v_refused := true;
  end;
  if not v_refused then raise exception 'FAIL 6a: a limited role changed another person''s row'; end if;
  insert into public.user_roles (user_id, role) values (v_staff, 'worker'); -- still their own choice
  perform set_config('request.jwt.claims', '', true);
end $$;

-- 7. Doors --------------------------------------------------------------------------------------------------------
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.take_password_attempt(text,text)', 'execute')
       or has_function_privilege(r, 'public.settle_password_attempt(bigint,text)', 'execute')
       or has_function_privilege(r, 'public.take_code_guess(text,text,integer)', 'execute')
       or has_function_privilege(r, 'private.is_added_identity(uuid,text,text)', 'execute') then
      raise exception 'FAIL 7: % can call a server function', r;
    end if;
  end loop;
end $$;

select 'sign_in_limits_412: all passed' as result;
rollback;
