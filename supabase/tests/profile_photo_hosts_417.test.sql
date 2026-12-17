-- Where a profile photo may come from (migration 417). Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/profile_photo_hosts_417.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

-- Signed in as p_user for auth.uid(), without row rules in the way.
create or replace function pg_temp.claims(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
end;
$$;

create or replace function pg_temp.as_operator() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end;
$$;

-- Runs a statement; returns the error message, or null when it worked.
create or replace function pg_temp.try(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end;
$$;

do $$
declare
  v_me  uuid := gen_random_uuid();
  v_url text;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'ph417+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_me)) as u(id);
  insert into public.profiles (id, display_name) values (v_me, 'PH417 Me')
  on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_me) on conflict (user_id) do nothing;
  perform pg_temp.claims(v_me);
  foreach v_url in array array[
    'https://lh3.googleusercontent.com/a/photo=s96-c',
    v_me || '/avatar.jpg'
  ] loop
    assert pg_temp.try(format('update public.profiles set avatar_url = %L where id = %L', v_url, v_me)) is null, v_url;
  end loop;
  foreach v_url in array array[
    'https://example.com/a.jpg',
    'http://lh3.googleusercontent.com/a/photo',
    'https://lh3.googleusercontent.com.example.com/a',
    'https://example.com/https://lh3.googleusercontent.com/a',
    '//example.com/a.jpg'
  ] loop
    assert pg_temp.try(format('update public.profiles set avatar_url = %L where id = %L', v_url, v_me)) is not null, v_url;
  end loop;
  perform pg_temp.as_operator();
  assert not exists (select 1 from public.profiles
                      where avatar_url ~* '^https?://' and avatar_url !~ '^https://lh[0-9]\.googleusercontent\.com/'),
    'no stored photo points anywhere else';
  raise notice 'PASS: profile_photo_hosts_417';
end;
$$;

rollback;
