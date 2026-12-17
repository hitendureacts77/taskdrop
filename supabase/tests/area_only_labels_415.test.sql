-- Migration 415: the public place label is the area only.
--
--   1. private.public_area gives what publicArea gives (supabase/functions/_shared/place.test.ts has the same lines).
--   2. The repair: a task's label becomes the area, the whole line is kept for its customer, a label that is already
--      an area and a typed line already kept are left alone, profiles get the area, and a second run finds nothing.
--   3. Nobody but the database itself can call any of it.
--
-- One transaction, rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/area_only_labels_415.test.sql

begin;

do $$
declare
  v_case text[];
  v_got  text;
begin
  foreach v_case slice 1 in array array[
    ['Flat 402, Test Towers, Madhapur, Hyderabad', 'Hyderabad'],
    ['Flat 402, Test Towers, Hyderabad, Telangana', 'Hyderabad, Telangana'],
    ['B-402, Casa Rouge, opposite the Reliance Fresh, Hyderabad, Telangana 500081, India', 'Hyderabad, Telangana 500081'],
    ['A-402, Casa Rouge, Kondapur', 'Kondapur'],
    ['A-402, Casa Rouge, opposite the Reliance Fresh', null],
    ['A-402, Casa Rouge', null],
    ['4th floor, Casa Rouge', null],
    ['2222, Ward 104 Kondapur', 'Kondapur'],
    ['Flat 402, Test Towers, Madhapur, Ward 104 Kondapur, Greater Hyderabad Municipal Corporation West Zone',
     'Kondapur, Greater Hyderabad Municipal Corporation West Zone'],
    ['Madhapur, Hyderabad', 'Madhapur, Hyderabad'],
    ['Sector 62, Noida', 'Sector 62, Noida'],
    ['Kondapur', 'Kondapur'],
    ['B-402', null],
    ['Remote', 'Remote'],
    ['17.4483, 78.3915', null]
  ] loop
    v_got := private.public_area(v_case[1]);
    if v_got is distinct from v_case[2] then
      raise exception 'FAIL: "%" should be "%", got "%"', v_case[1], v_case[2], v_got;
    end if;
    -- A label that is already an area stays itself, so a second repair changes nothing.
    if private.public_area(v_got) is distinct from v_got then
      raise exception 'FAIL: "%" is not stable, got "%"', v_got, private.public_area(v_got);
    end if;
  end loop;
end;
$$;

do $$
declare
  v_me    uuid := gen_random_uuid();
  v_line  uuid;
  v_kept  uuid;
  v_area  uuid;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_me, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'area+' || v_me || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_me, 'Area Poster') on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_me) on conflict (user_id) do nothing;
  update public.profiles set loc_label = 'Flat 9, Casa Rouge, Kondapur' where id = v_me;

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, category, loc_label, loc_lat, loc_lng)
  values (v_me, 'services', 'old line', 100000, 240, 'Plumbing', 'A-402, Casa Rouge, Kondapur', 17.4385, 78.4482)
  returning id into v_line;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, category, loc_label)
  values (v_me, 'services', 'line kept', 100000, 240, 'Plumbing', 'Casa Rouge, Kondapur') returning id into v_kept;
  insert into public.task_private (task_id, address) values (v_kept, 'A-402, Casa Rouge, Kondapur')
  on conflict (task_id) do update set address = excluded.address;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, category, loc_label)
  values (v_me, 'services', 'area already', 100000, 240, 'Plumbing', 'Madhapur, Hyderabad') returning id into v_area;

  perform private.backfill_area_labels();

  if (select loc_label from public.tasks where id = v_line) is distinct from 'Kondapur' then
    raise exception 'FAIL: the label should be the area, got %', (select loc_label from public.tasks where id = v_line);
  end if;
  if (select address from public.task_private where task_id = v_line) is distinct from 'A-402, Casa Rouge, Kondapur' then
    raise exception 'FAIL: the whole line should be kept privately';
  end if;
  if (select loc_lat from public.task_private where task_id = v_line) is distinct from 17.4385 then
    raise exception 'FAIL: the exact pin should be untouched';
  end if;
  if (select loc_label from public.tasks where id = v_kept) is distinct from 'Kondapur'
     or (select address from public.task_private where task_id = v_kept) is distinct from 'A-402, Casa Rouge, Kondapur' then
    raise exception 'FAIL: a line already kept should give the label and stay as it is';
  end if;
  if (select loc_label from public.tasks where id = v_area) is distinct from 'Madhapur, Hyderabad'
     or exists (select 1 from public.task_private where task_id = v_area and address is not null) then
    raise exception 'FAIL: an area label should be left alone';
  end if;
  if (select loc_label from public.profiles where id = v_me) is distinct from 'Kondapur' then
    raise exception 'FAIL: the profile should show the area, got %', (select loc_label from public.profiles where id = v_me);
  end if;
  if private.backfill_area_labels() <> 0 then raise exception 'FAIL: a second run should find nothing'; end if;
end;
$$;

do $$
declare
  v_fn text;
begin
  foreach v_fn in array array['private.rough_place(text)', 'private.public_area(text)', 'private.backfill_area_labels()'] loop
    if has_function_privilege('anon', v_fn, 'execute') or has_function_privilege('authenticated', v_fn, 'execute') then
      raise exception 'FAIL: % should be closed', v_fn;
    end if;
  end loop;
end;
$$;

rollback;
