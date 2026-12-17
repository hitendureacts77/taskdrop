-- Under-18 lock (migration 308).
--
-- A phone number turned away by the age check stays turned away: a new account for the same number
-- is refused even with an adult date, and so is one for the same email. Only people-area staff can
-- clear it, and afterwards an adult date passes. Clients cannot read or write the refusals. Nothing
-- readable (number, email, birth date) is stored in them.
--
-- Everything runs inside one transaction that is rolled back, so the test leaves no rows behind.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/under18_lock.test.sql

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

-- A fresh account that signs in the way phone-auth makes them: p<number>@phone.taskdrop.invalid.
create or replace function pg_temp.phone_user(p_digits text) returns uuid
language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
                          created_at, updated_at, raw_user_meta_data)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'p' || p_digits || '@phone.taskdrop.invalid', '', now(), now(), now(), jsonb_build_object('phone', p_digits));
  insert into public.profiles (id, display_name) values (v_id, 'Lock test') on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_id) on conflict (user_id) do nothing;
  return v_id;
end;
$$;

create temp table fx (k text primary key, v text);
grant all on fx to public;

-- ---- 1. a turned-away number is refused again with an adult date ------------
do $$
declare
  v_kid   uuid := pg_temp.phone_user('9888800308');
  v_again uuid;
  v_out   text;
begin
  perform pg_temp.become(v_kid);
  v_out := public.record_birth_date(((now() at time zone 'Asia/Kolkata')::date - interval '15 years')::date);
  perform pg_temp.as_owner();
  if v_out <> 'blocked' then raise exception 'FAIL: a fifteen-year-old got %', v_out; end if;
  if exists (select 1 from auth.users where id = v_kid) then
    raise exception 'FAIL: the empty under-age account still exists';
  end if;
  if (select count(*) from private.age_refusals r
       where r.subject_hash = any (private.age_subject_hashes(null, '9888800308')) and r.cleared_at is null) = 0 then
    raise exception 'FAIL: the refusal was not remembered for the number';
  end if;

  -- Same number, new account (another phone, or after the old one was deleted), adult date.
  v_again := pg_temp.phone_user('9888800308');
  perform pg_temp.become(v_again);
  v_out := public.record_birth_date('1990-01-01');
  perform pg_temp.as_owner();
  if v_out <> 'blocked' then raise exception 'FAIL: the same number came back with an older date and got %', v_out; end if;
  if exists (select 1 from public.age_checks where user_id = v_again and passed) then
    raise exception 'FAIL: the retry was recorded as a pass';
  end if;
end;
$$;

-- ---- 2. nothing readable is stored, and clients cannot reach the table -------
do $$
declare v_adult uuid := pg_temp.phone_user('9888800309');
begin
  if exists (select 1 from private.age_refusals
              where subject_hash like '%9888800308%' or subject_hash like '%@%' or subject_hash !~ '^[0-9a-f]{64}$') then
    raise exception 'FAIL: a refusal holds something other than a keyed hash';
  end if;
  perform pg_temp.become(v_adult);
  begin
    perform 1 from private.age_refusals limit 1;
    raise exception 'FAIL: a client read the refusals';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  begin
    insert into private.age_refusals (subject_hash) values ('x');
    raise exception 'FAIL: a client wrote a refusal';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  begin
    perform private.age_subject_hashes(null, '9888800308');
    raise exception 'FAIL: a client could hash numbers';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  perform pg_temp.as_owner();
  insert into fx values ('adult', v_adult::text);
end;
$$;

-- ---- 3. only people-area staff can clear it; then an adult date passes ------
do $$
declare
  v_adult   uuid := (select v::uuid from fx where k = 'adult');
  v_full    uuid := pg_temp.phone_user('9888800310');
  v_finance uuid := pg_temp.phone_user('9888800311');
  v_back    uuid;
  v_n       int;
  v_out     text;
begin
  insert into public.user_roles (user_id, role) values (v_full, 'admin'), (v_finance, 'admin') on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role) values (v_finance, 'finance');

  foreach v_back in array array[v_adult, v_finance] loop
    perform pg_temp.become(v_back);
    begin
      perform public.admin_clear_age_refusal(null, '9888800308', null);
      raise exception 'FAIL: a non-people login cleared a refusal';
    exception when others then
      if sqlerrm like 'FAIL:%' then raise; end if;
    end;
    perform pg_temp.as_owner();
  end loop;

  perform pg_temp.become(v_full);
  v_n := public.admin_clear_age_refusal(null, '+91 98888 00308', null);
  perform pg_temp.as_owner();
  if v_n < 1 then raise exception 'FAIL: the admin cleared nothing (%)', v_n; end if;

  v_back := pg_temp.phone_user('9888800308');
  perform pg_temp.become(v_back);
  v_out := public.record_birth_date('1990-01-01');
  perform pg_temp.as_owner();
  if v_out <> 'ok' then raise exception 'FAIL: after the appeal an adult date got %', v_out; end if;
end;
$$;

-- ---- 4. a refused email is refused too (Google sign-ups) -----------------------
do $$
declare
  v_a   uuid := gen_random_uuid();
  v_b   uuid := gen_random_uuid();
  v_out text;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'Lock308@Example.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_a, 'Lock email') on conflict (id) do nothing;
  perform pg_temp.become(v_a);
  v_out := public.record_birth_date(((now() at time zone 'Asia/Kolkata')::date - interval '16 years')::date);
  perform pg_temp.as_owner();
  if v_out <> 'blocked' then raise exception 'FAIL: a sixteen-year-old got %', v_out; end if;

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'lock308@example.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_b, 'Lock email again') on conflict (id) do nothing;
  perform pg_temp.become(v_b);
  v_out := public.record_birth_date('1985-06-01');
  perform pg_temp.as_owner();
  if v_out <> 'blocked' then raise exception 'FAIL: the same email came back with an older date and got %', v_out; end if;
end;
$$;

-- ---- 5. grants -----------------------------------------------------------------
do $$
begin
  if not has_function_privilege('authenticated', 'public.record_birth_date(date)', 'EXECUTE') then
    raise exception 'FAIL: the app cannot record a birth date';
  end if;
  if has_function_privilege('anon', 'public.admin_clear_age_refusal(uuid, text, text)', 'EXECUTE') then
    raise exception 'FAIL: anon can call admin_clear_age_refusal';
  end if;
  if has_function_privilege('authenticated', 'private.age_user_hashes(uuid)', 'EXECUTE') then
    raise exception 'FAIL: authenticated can call private.age_user_hashes';
  end if;
end;
$$;

rollback;
