-- Migration 437: the "custom access token" auth hook (hole H107, one-tap login plan step S1).
--
-- What is asserted:
--   1. An account that holds a Google (or other outside) identity on a phone placeholder address gets no token,
--      at sign-in and at refresh, on both forms of the address (.app, .invalid) and in any letter case.
--   2. A normal phone/WhatsApp account, a normal Gmail account, and a phone account linked on purpose to a real
--      Gmail (decision D2) get their token, with the claims unchanged.
--   3. Only the auth server may call it: the app's roles cannot.
--
-- The 411 trigger already refuses such an identity, so the linked rows are written with triggers off
-- (session_replication_role = replica) to stand for a row the first layer missed.
--
-- Everything runs inside one transaction that is rolled back.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/token_guard_437.test.sql

begin;

create or replace function pg_temp.person(p_email text, p_provider text default 'email') returns uuid
language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at,
                          updated_at, raw_app_meta_data, raw_user_meta_data)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email, 'kept', now(), now(),
          now(), jsonb_build_object('provider', p_provider, 'providers', jsonb_build_array(p_provider)), '{}');
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v, case when p_provider = 'email' then v::text else 'g-' || v::text end, p_provider,
          jsonb_build_object('sub', v, 'email', p_email), now(), now(), now());
  return v;
end $$;

create or replace function pg_temp.link(p_user uuid, p_provider text, p_email text) returns void
language plpgsql as $$
begin
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), p_user, p_provider || '-' || gen_random_uuid()::text, p_provider,
          jsonb_build_object('sub', p_user, 'email', p_email), now(), now(), now());
end $$;

create or replace function pg_temp.event(p_user uuid, p_method text) returns jsonb
language sql as $$
  select jsonb_build_object(
    'user_id', p_user,
    'authentication_method', p_method,
    'claims', jsonb_build_object('sub', p_user, 'aud', 'authenticated', 'role', 'authenticated', 'aal', 'aal1',
                                 'email', '', 'phone', '', 'is_anonymous', false, 'app_metadata', '{}'::jsonb,
                                 'user_metadata', '{}'::jsonb, 'session_id', gen_random_uuid()))
$$;

do $$
declare
  v_phone   uuid := pg_temp.person('p9000043701@phone.taskdrop.invalid');
  v_old     uuid := pg_temp.person('p9000043702@phone.taskdrop.app');
  v_gmail   uuid := pg_temp.person('someone.437@gmail.com', 'google');
  v_linked  uuid := pg_temp.person('p9000043703@phone.taskdrop.invalid');
  v_taken   uuid := pg_temp.person('p9000043704@phone.taskdrop.app');
  v_taken2  uuid := pg_temp.person('p9000043705@phone.taskdrop.invalid');
  v_apple   uuid := pg_temp.person('p9000043706@phone.taskdrop.invalid');
  v_method  text;
  e jsonb;
  r jsonb;
begin
  set local session_replication_role = replica;
  -- D2: a phone account linked on purpose to a real Gmail (written with triggers off only to skip 413's
  -- "signed in within 15 minutes" rule for adding a sign-in, which needs a live session).
  perform pg_temp.link(v_linked, 'google', 'real.person.437@gmail.com');
  -- The holes: an outside identity on a placeholder address, as if the first layer had missed it.
  perform pg_temp.link(v_taken, 'google', 'p9000043704@phone.taskdrop.app');
  perform pg_temp.link(v_taken2, 'google', 'P9000043705@Phone.TaskDrop.Invalid');
  perform pg_temp.link(v_apple, 'apple', 'p9000043706@phone.taskdrop.app');
  set local session_replication_role = origin;

  foreach v_method in array array['oauth', 'magiclink', 'password', 'token_refresh'] loop
    -- 2. These get their token, unchanged.
    e := pg_temp.event(v_phone, v_method);
    r := public.hook_custom_access_token(e);
    if r is distinct from e then raise exception 'H107: a phone/WhatsApp account lost its token (%): %', v_method, r; end if;

    e := pg_temp.event(v_old, v_method);
    r := public.hook_custom_access_token(e);
    if r is distinct from e then raise exception 'H107: a phone account on the earlier form lost its token (%): %', v_method, r; end if;

    e := pg_temp.event(v_gmail, v_method);
    r := public.hook_custom_access_token(e);
    if r is distinct from e then raise exception 'H107: a Gmail account lost its token (%): %', v_method, r; end if;

    e := pg_temp.event(v_linked, v_method);
    r := public.hook_custom_access_token(e);
    if r is distinct from e then raise exception 'H107: a phone account linked to a real Gmail lost its token (%): %', v_method, r; end if;

    e := pg_temp.event(gen_random_uuid(), v_method);
    r := public.hook_custom_access_token(e);
    if r is distinct from e then raise exception 'H107: an account with no identities was refused (%): %', v_method, r; end if;

    -- 1. These get no token.
    r := public.hook_custom_access_token(pg_temp.event(v_taken, v_method));
    if (r -> 'error' ->> 'http_code')::int is distinct from 403 or r ? 'claims' then
      raise exception 'H107: a Google identity on @phone.taskdrop.app got a token (%): %', v_method, r;
    end if;

    r := public.hook_custom_access_token(pg_temp.event(v_taken2, v_method));
    if (r -> 'error' ->> 'http_code')::int is distinct from 403 then
      raise exception 'H107: a Google identity on the .invalid form in capitals got a token (%): %', v_method, r;
    end if;

    r := public.hook_custom_access_token(pg_temp.event(v_apple, v_method));
    if (r -> 'error' ->> 'http_code')::int is distinct from 403 then
      raise exception 'H107: another outside provider on a placeholder address got a token (%): %', v_method, r;
    end if;
  end loop;

  -- 3. Only the auth server may call it.
  if has_function_privilege('anon', 'public.hook_custom_access_token(jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.hook_custom_access_token(jsonb)', 'execute') then
    raise exception 'H107: the app''s roles can call the token hook';
  end if;
  if not has_function_privilege('supabase_auth_admin', 'public.hook_custom_access_token(jsonb)', 'execute') then
    raise exception 'H107: the auth server cannot call the token hook';
  end if;
end $$;

rollback;
