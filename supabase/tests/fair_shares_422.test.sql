-- Migration 422: nobody can use up a budget that everyone shares.
--
-- What is asserted:
--   1. Guests over the hard ceiling: a network that asked for little still gets light reads, up to the reserve; a busy one is refused.
--   2. The place search's backup: one caller has a share of the day; another caller is not affected; a full day is not counted against the caller.
--   3. The AI helper: a failed use is given back at most as many times a day as a person has uses.
--   4. Only the service role can call the new function.
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/fair_shares_422.test.sql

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
  c_all constant uuid := '00000000-0000-0000-0000-000000000000';
  v_got text;
  v_cap integer;
  v_a   uuid := gen_random_uuid();
  v_b   uuid := gen_random_uuid();
  v_net uuid := gen_random_uuid();
  v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / 60) * 60);
begin
  perform pg_temp.as_operator();

  -- 1: limit 100 an address, 80 a network (so a quiet network is one at 10 or less), hard ceiling 40, reserve 20.
  insert into private.api_rate (user_id, bucket, window_start, hits) values (c_all, 'guest_all', v_start, 40)
  on conflict (user_id, bucket, window_start) do update set hits = 40;
  delete from private.api_rate where user_id = c_all and bucket = 'guest_reserve';
  v_got := public.api_guest_spend(v_a, v_net, 10, 100, 80, 20, 40);
  if v_got <> 'heavy_off' then raise exception 'FAIL 1: a quiet network gets light reads, got %', v_got; end if;
  v_got := public.api_guest_spend(v_a, v_net, 1, 100, 80, 20, 40);
  if v_got <> 'busy' then raise exception 'FAIL 1: past its small share a network is refused, got %', v_got; end if;
  v_got := public.api_guest_spend(gen_random_uuid(), gen_random_uuid(), 10, 100, 80, 20, 40);
  if v_got <> 'heavy_off' then raise exception 'FAIL 1: another quiet network gets light reads, got %', v_got; end if;
  v_got := public.api_guest_spend(gen_random_uuid(), gen_random_uuid(), 1, 100, 80, 20, 40);
  if v_got <> 'busy' then raise exception 'FAIL 1: the reserve has an end, got %', v_got; end if;

  -- 2
  delete from private.day_counts where name in ('places_backup', 'places_backup_who', 'places_total');
  update public.settings set value = '3'::jsonb where key = 'places_backup_caller_cap';
  for i in 1..3 loop
    if public.take_places_backup(v_a) <> 'ok' then raise exception 'FAIL 2: search % of 3 must go', i; end if;
  end loop;
  v_got := public.take_places_backup(v_a);
  if v_got <> 'caller_cap' then raise exception 'FAIL 2: the fourth must be refused, got %', v_got; end if;
  if private.day_count('places_backup', private.sms_today()) <> 3 then raise exception 'FAIL 2: a refused search must not use the day''s total'; end if;
  if public.take_places_backup(v_b) <> 'ok' then raise exception 'FAIL 2: another caller must not be affected'; end if;
  insert into public.settings (key, value) values ('places_backup_daily_cap', '4'::jsonb) on conflict (key) do update set value = '4'::jsonb;
  v_got := public.take_places_backup(v_b);
  if v_got <> 'backup_cap' then raise exception 'FAIL 2: the day''s total still holds, got %', v_got; end if;
  if private.day_count('places_backup_who', private.sms_today(), v_b::text) <> 1 then
    raise exception 'FAIL 2: a search the total refused must not count against the caller';
  end if;

  -- 3
  v_cap := private.ai_user_cap();
  for i in 1..(v_cap + 3) loop
    perform private.day_count_add('ai_user', private.sms_today(), v_a::text);
    perform public.give_back_ai_use(v_a);
  end loop;
  if private.day_count('ai_user', private.sms_today(), v_a::text) <> 3 then
    raise exception 'FAIL 3: only % uses may be given back, % left', v_cap, private.day_count('ai_user', private.sms_today(), v_a::text);
  end if;

  -- 4
  if has_function_privilege('anon', 'public.take_places_backup(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.take_places_backup(uuid)', 'execute')
     or not has_function_privilege('service_role', 'public.take_places_backup(uuid)', 'execute') then
    raise exception 'FAIL 4: only the service role may take a backup search';
  end if;
  raise notice 'fair shares (422) ok';
end;
$$;

rollback;
