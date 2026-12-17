-- People map aliases (migration 427): a stranger's id is a keyed alias and their times are rounded; people you
-- finished a task with are unchanged (people_map_everyone.test.sql covers the rest of the map).
--
-- One transaction, rolled back: the test leaves no rows behind.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/people_map_aliases_427.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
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

do $$
declare
  v_a    uuid := gen_random_uuid(); -- the viewer
  v_b    uuid := gen_random_uuid(); -- a stranger who shares with everyone
  v_c    uuid := gen_random_uuid(); -- another viewer
  v_seen timestamptz := now() - interval '20 minutes' - interval '7.5 seconds';
  v_id   uuid;
  r      record;
  v_u    uuid;
begin
  foreach v_u in array array[v_a, v_b, v_c] loop
    insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_user_meta_data, created_at, updated_at)
    values (v_u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'm427-' || v_u || '@example.test', '',
            jsonb_build_object('display_name', case when v_u = v_b then 'Mapfour Bee' else 'Mapfour Viewer' end), now(), now());
    insert into public.age_checks (user_id, birth_date, passed, min_age) values (v_u, date '1990-01-01', true, 18)
      on conflict (user_id) do nothing;
    update public.profiles set onboarded_at = now() where id = v_u;
  end loop;

  perform pg_temp.become(v_b);
  perform public.map_sharing_set(true, 'v1');
  perform public.map_audience_set('everyone', 'v2');
  perform public.map_spot_beat(12.97, 77.59);
  perform pg_temp.as_owner();
  update public.profiles set last_seen_at = v_seen where id = v_b;

  -- the alias: the same every time for one viewer, another one for the next viewer, and made with the key
  perform pg_temp.become(v_a);
  select * into r from public.map_people_around(12.97, 77.59, 10) m where m.display_name = 'Mapfour' and m.kind = 'nearby';
  if not found then raise exception 'FAIL: a stranger who shares with everyone is not on the map'; end if;
  v_id := r.id;
  if v_id = v_b then raise exception 'FAIL: the real id was given out'; end if;
  if v_id = md5(v_a::text || ':' || v_b::text)::uuid then raise exception 'FAIL: the alias is made without the key'; end if;
  if not exists (select 1 from public.map_people_around(12.97, 77.59, 10) m where m.id = v_id) then
    raise exception 'FAIL: the alias changed between two reads';
  end if;
  if exists (select 1 from public.profiles p where p.id = v_id) then raise exception 'FAIL: the alias is a profile id'; end if;

  -- the times: rounded, never newer than the real ones
  if r.last_seen_at = v_seen or r.last_seen_at > v_seen or r.last_seen_at < v_seen - interval '15 minutes' then
    raise exception 'FAIL: last seen is not the quarter of an hour it fell in: %', r.last_seen_at;
  end if;
  if extract(second from r.last_seen_at) <> 0 or extract(second from r.spot_at) <> 0 then
    raise exception 'FAIL: an exact time was given out';
  end if;

  perform pg_temp.become(v_c);
  if exists (select 1 from public.map_people_around(12.97, 77.59, 10) m where m.id = v_id) then
    raise exception 'FAIL: two viewers share one alias';
  end if;

  -- the key and its functions stay inside the database
  perform pg_temp.as_owner();
  if has_table_privilege('authenticated', 'private.map_alias_key', 'select')
     or has_table_privilege('anon', 'private.map_alias_key', 'select')
     or has_function_privilege('authenticated', 'private.map_alias_id(uuid, uuid)', 'execute')
     or has_function_privilege('anon', 'private.map_alias_id(uuid, uuid)', 'execute') then
    raise exception 'FAIL: the alias key or its function is open';
  end if;
  if (select count(*) from private.map_alias_key) <> 1 or (select length(key) from private.map_alias_key) <> 32 then
    raise exception 'FAIL: there must be one 32-byte key';
  end if;

  -- rounding, by itself
  if private.coarse_seen(null) is not null then raise exception 'FAIL: no time became a time'; end if;
  if private.coarse_seen(now() - interval '10 seconds') <> private.coarse_seen(now() - interval '170 seconds') then
    raise exception 'FAIL: two active people differ';
  end if;
  if private.coarse_seen(now() - interval '4 minutes') > now() - interval '4 minutes' then
    raise exception 'FAIL: rounding made someone look more recent';
  end if;
  if private.coarse_seen(timestamptz '2026-01-02 10:47:31+00') <> date_trunc('hour', timestamptz '2026-01-02 10:47:31+00') then
    raise exception 'FAIL: an old time is not rounded to the hour';
  end if;

  raise notice 'people_map_aliases_427: all assertions passed';
end;
$$;

rollback;
