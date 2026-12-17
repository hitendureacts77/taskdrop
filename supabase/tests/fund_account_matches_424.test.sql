-- Migration 424: a fund account is kept only for the payout details it was made for.
--
-- What is asserted:
--   1. The same details: the contact and the fund account are saved.
--   2. The details changed meanwhile: the contact is saved, the fund account is not.
--   3. Only the service role can call it.
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/fund_account_matches_424.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_operator() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'postgres', true);
end;
$$;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'test+' || v || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v, p_name) on conflict (id) do nothing;
  return v;
end;
$$;

do $$
declare
  v_user uuid := pg_temp.make_user('Fa Worker');
  r      record;
begin
  perform pg_temp.as_operator();
  perform public.plan_b_save_destination(v_user, 'upi', 'first@okaxis', null, null, 'Fa Worker');
  perform public.plan_b_save_razorpayx_ids(v_user, 'cont_1', 'fa_1', 'upi', 'first@okaxis', null, null);
  select d.razorpayx_contact_id as contact, d.razorpayx_fund_account_id as fund into r from private.payout_destinations d where d.user_id = v_user;
  if r.contact is distinct from 'cont_1' or r.fund is distinct from 'fa_1' then raise exception 'FAIL 1: got %', r; end if;

  -- New details clear the old id; an answer for the old details that arrives afterwards does not bring it back.
  perform public.plan_b_save_destination(v_user, 'upi', 'second@okaxis', null, null, 'Fa Worker');
  perform public.plan_b_save_razorpayx_ids(v_user, 'cont_2', 'fa_1', 'upi', 'first@okaxis', null, null);
  select d.razorpayx_contact_id as contact, d.razorpayx_fund_account_id as fund into r from private.payout_destinations d where d.user_id = v_user;
  if r.fund is not null then raise exception 'FAIL 2: a fund account of other details must not be kept, got %', r; end if;
  if r.contact is distinct from 'cont_2' then raise exception 'FAIL 2: the contact is the person and is kept, got %', r; end if;

  perform public.plan_b_save_razorpayx_ids(v_user, 'cont_2', 'fa_2', 'upi', 'second@okaxis', null, null);
  select d.razorpayx_contact_id as contact, d.razorpayx_fund_account_id as fund into r from private.payout_destinations d where d.user_id = v_user;
  if r.fund is distinct from 'fa_2' then raise exception 'FAIL 1: the new details get their own, got %', r; end if;

  if has_function_privilege('authenticated', 'public.plan_b_save_razorpayx_ids(uuid,text,text,text,text,text,text)', 'execute')
     or has_function_privilege('anon', 'public.plan_b_save_razorpayx_ids(uuid,text,text,text,text,text,text)', 'execute') then
    raise exception 'FAIL 3: only the service role may save these';
  end if;
  raise notice 'fund account matches (424) ok';
end;
$$;

rollback;
