-- Migrations 410 and 411: the sign-in address of a phone account.
--
-- What is asserted:
--   1. The helpers build the current form and read both, and nothing else counts as a placeholder.
--   2. An account is found by number, by phone-auth's lookups and by staff, whichever form it is on.
--   3. The under-18 lock written on one form holds on the other.
--   4. No identity of another provider can carry a placeholder address: not a new one, a link, or a later change.
--   5. A person cannot change their email to one, and a number cannot get a second account on the other form.
--   6. The move keeps id, password and contact number, sends no event, moves the identity too, and is repeatable.
--   7. The app's roles can call none of it.
--
-- Everything runs inside one transaction that is rolled back.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phone_sign_in_address_410.test.sql

begin;

create or replace function pg_temp.person(p_email text, p_meta jsonb default '{}') returns uuid
language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at,
                          updated_at, raw_app_meta_data, raw_user_meta_data)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email, 'kept', now(), now(),
          now(), '{"provider":"email","providers":["email"]}', p_meta);
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v, v::text, 'email', jsonb_build_object('sub', v, 'email', p_email), now(), now(), now());
  return v;
end $$;

create or replace function pg_temp.refused(p_sql text) returns boolean
language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when check_violation or unique_violation then return true;
end $$;

do $$
declare
  c_old constant text := 'p9000041001@phone.taskdrop.app';
  c_new constant text := 'p9000041001@phone.taskdrop.invalid';
  v_old uuid;
  v_gmail uuid;
  v_gone uuid;
  v_row record;
  v_j jsonb;
  v_n int;
  v_events bigint;
  v_addr text;
begin
  -- 1
  assert private.phone_sign_in_address('9000041001') = c_new;
  assert private.sign_in_address_forms(upper(c_old)) = array[c_new, c_old];
  assert private.sign_in_address_forms(' Me@Gmail.com ') = array['me@gmail.com'];
  assert private.phone_of_sign_in_address(c_old) = '9000041001' and private.phone_of_sign_in_address(c_new) = '9000041001';
  assert private.phone_of_sign_in_address('p9000041001@gmail.com') is null;
  assert private.is_placeholder_address(c_old) and private.is_placeholder_address(c_new);
  assert private.is_placeholder_address('x@deleted.taskdrop.invalid');
  assert not private.is_placeholder_address('x@taskdrop.in') and not private.is_placeholder_address('x@nottaskdrop.app');
  assert not private.is_placeholder_address(null);

  -- 2, on the earlier form
  v_old := pg_temp.person(c_old, '{"phone":"9000041001"}');
  select * into v_row from public.phone_account_find('9000041001');
  assert v_row.id = v_old and v_row.email = c_old and v_row.email_confirmed_at is not null and not v_row.is_admin;
  select * into v_row from public.phone_account_lookup(c_new);
  assert v_row.id = v_old, 'lookup by the other form';
  assert not exists (select 1 from public.phone_account_find('9000041002'));
  assert not exists (select 1 from public.phone_account_find('%'));
  assert (select display_name from public.profiles where id = v_old) = 'New user', 'never named from the number';
  insert into public.user_roles (user_id, role) values (v_old, 'admin');
  assert public.phone_account_is_admin(c_new) and public.phone_account_is_admin(c_old);
  delete from public.user_roles where user_id = v_old and role = 'admin';

  -- 3
  assert private.age_subject_hashes(c_old, null) && private.age_subject_hashes(c_new, null);
  assert private.age_subject_hashes(null, '9000041001') @> private.age_subject_hashes(c_old, null);
  assert not private.age_subject_hashes(c_old, null) && private.age_subject_hashes('p9000041002@phone.taskdrop.invalid', null);
  -- A lock written before 410 held only the earlier form.
  assert encode(extensions.hmac(convert_to('email:' || c_old, 'UTF8'), (select key from private.age_refusal_key), 'sha256'), 'hex')
         = any (private.age_subject_hashes(c_new, null));
  assert private.age_proved_hashes(v_old) @> private.age_subject_hashes(null, '9000041001');

  -- 4 (a sign-in a moment ago, so that only the address decides: 413)
  insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), v_old, now(), now());
  insert into auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method)
  select gen_random_uuid(), s.id, now(), now(), 'otp' from auth.sessions s where s.user_id = v_old;
  v_gmail := pg_temp.person('someone.410@gmail.test');
  foreach v_addr in array array[c_old, c_new, upper(c_old), 'x@taskdrop.app'] loop
    assert pg_temp.refused(format($q$insert into auth.identities (id, user_id, provider_id, provider, identity_data)
      values (gen_random_uuid(), %L, 'g-410', 'google', jsonb_build_object('sub', 'g-410', 'email', %L, 'email_verified', true))$q$,
      v_old, v_addr)), 'linked: ' || v_addr;
    v_j := public.hook_before_user_created(jsonb_build_object('user', jsonb_build_object(
      'email', v_addr, 'email_confirmed_at', now(), 'app_metadata', jsonb_build_object('provider', 'google'))));
    assert (v_j -> 'error' ->> 'http_code')::int = 403, 'hook: ' || v_addr;
  end loop;
  -- A person's own Google account still links to a phone account, and stays honest later.
  insert into auth.identities (id, user_id, provider_id, provider, identity_data)
  values (gen_random_uuid(), v_old, 'g-411', 'google', '{"sub":"g-411","email":"me.411@gmail.test"}');
  update auth.identities set last_sign_in_at = now() where provider_id = 'g-411';
  assert pg_temp.refused(format('update auth.identities set identity_data = jsonb_build_object(''email'', %L) where provider_id = ''g-411''', c_new));

  -- 5
  assert pg_temp.refused(format('update auth.users set email = %L where id = %L', 'p9000041009@phone.taskdrop.invalid', v_gmail));
  assert pg_temp.refused(format('update auth.users set email_change = %L where id = %L', 'p9000041009@phone.taskdrop.app', v_gmail));
  update auth.users set email = 'else.410@gmail.test', email_change = 'third.410@gmail.test' where id = v_gmail;
  assert pg_temp.refused(format('select pg_temp.person(%L)', c_new)), 'a second account for one number';

  -- 6
  insert into public.age_checks (user_id, birth_date, passed, min_age) values (v_old, '1990-01-01', true, 18);
  select count(*) into v_events from private.outbox where kind = 'user.updated';
  v_j := private.move_phone_addresses();
  assert (v_j ->> 'users')::int >= 1 and (v_j ->> 'identities')::int >= 1, v_j::text;
  select u.email, u.encrypted_password, i.email as identity_email into v_row
    from auth.users u join auth.identities i on i.user_id = u.id and i.provider = 'email' where u.id = v_old;
  assert v_row.email = c_new and v_row.identity_email = c_new and v_row.encrypted_password = 'kept', v_row::text;
  assert (select email from auth.identities where provider_id = 'g-411') = 'me.411@gmail.test';
  assert (select count(*) from private.outbox where kind = 'user.updated') = v_events, 'no event for the move';
  assert (select email from public.phone_account_find('9000041001')) = c_new;
  assert (select id from public.phone_account_lookup(c_old)) = v_old, 'the earlier phone-auth still finds it';
  assert pg_temp.refused(format('select pg_temp.person(%L)', c_old)), 'and cannot make a second one';
  v_j := private.move_phone_addresses();
  assert v_j = '{"users": 0, "identities": 0, "left": 0}', 'running again changes nothing: ' || v_j;

  -- A deleted account parks on the reserved name.
  v_gone := pg_temp.person('gone.410@gmail.test');
  perform private.delete_account(v_gone);
  assert (select email from auth.users where id = v_gone) = 'deleted-' || v_gone || '@deleted.taskdrop.invalid';

  -- 7
  select count(*) into v_n
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace, unnest(array['anon', 'authenticated']) r
   where (n.nspname, p.proname) in (('public', 'phone_account_find'), ('public', 'phone_account_lookup'),
           ('public', 'phone_account_is_admin'), ('private', 'move_phone_addresses'), ('private', 'phone_sign_in_address'),
           ('private', 'sign_in_address_forms'), ('private', 'phone_of_sign_in_address'), ('private', 'is_placeholder_address'))
     and has_function_privilege(r, p.oid, 'execute');
  assert v_n = 0, 'the app''s roles can call an address function';
end $$;

rollback;
