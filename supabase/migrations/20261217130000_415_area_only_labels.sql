-- 415: the public place label is the area only, on the rows already stored too.
--
-- Rule (126): tasks.loc_label and profiles.loc_label hold the area; the typed line is in task_private, for the
-- customer, the person hired (once work starts, 173) and staff. The api now labels a new place with the map's own
-- name for the pin (supabase/functions/_shared/place.ts publicArea). This brings older rows to the same rule.
--
--   * private.rough_place / private.public_area: roughPlace and publicArea of that file, for one stored line.
--   * private.backfill_area_labels(): works the label out again from the typed line kept privately, or from the
--     label itself when there is none. What a task loses from its label is kept in task_private.address, so its
--     customer and worker still see the whole line. Profiles only ever show an area, so nothing is kept for them.
--
-- Triggers are off during the repair, as in 074 and 164: nobody edited these rows, so "updated" effects must not
-- fire. Safe to run twice: a second run finds nothing. Nothing to change means no table lock.

create or replace function private.rough_place(p_label text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_parts text[] := '{}';
  v_x     text;
  v_n     integer;
begin
  if p_label is null or btrim(p_label) = '' then return null; end if;
  if btrim(p_label) ~* '^remote$' then return 'Remote'; end if;
  foreach v_x in array string_to_array(p_label, ',') loop
    v_x := btrim(v_x);
    continue when v_x = '' or v_x ~* '^india$' or v_x ~ '^[0-9\s./#-]+$';
    continue when v_x ~* '^(flat|house|h\.?\s?no|door|plot|apt|apartment|block|shop|floor|wing|room|unit)\M|^#|\mfloor\M';
    continue when v_x ~* '^[0-9]+[a-z]?\s*[/-]|^[a-z]{0,3}\s*[-/]?\s*[0-9]+\s*[-/]?\s*[a-z]?$';
    continue when v_x ~* '^(near|opp|opposite|behind|beside|next to|in front of)\M';
    v_x := btrim(regexp_replace(v_x, '^ward\s*[0-9]+\s*', '', 'i'));
    continue when v_x = '' or v_x ~* '^[0-9]+(st|nd|rd|th)?\s+(cross|main|street|lane|road)\M';
    continue when v_x ~* '\m(residency|apartments?|towers?|enclave|society|heights|villa|nivas|complex)\M';
    v_parts := v_parts || v_x;
  end loop;
  v_n := cardinality(v_parts);
  if v_n = 0 then return null; end if;
  return array_to_string(v_parts[greatest(v_n - 1, 1):v_n], ', ');
end;
$$;
revoke all on function private.rough_place(text) from public, anon, authenticated;

create or replace function private.public_area(p_line text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  c_state constant text :=
    '^(andhra pradesh|arunachal pradesh|assam|bihar|chhattisgarh|goa|gujarat|haryana|himachal pradesh|jharkhand|karnataka|kerala|'
    'madhya pradesh|maharashtra|manipur|meghalaya|mizoram|nagaland|odisha|punjab|rajasthan|sikkim|tamil nadu|telangana|tripura|'
    'uttar pradesh|uttarakhand|west bengal|delhi|new delhi|chandigarh|puducherry|jammu and kashmir|ladakh)$';
  v_parts text[];
  v_n     integer;
  v_last  text;
begin
  if p_line is null then return null; end if;
  select coalesce(array_agg(btrim(x) order by i), '{}') into v_parts
    from unnest(string_to_array(p_line, ',')) with ordinality as u(x, i)
   where btrim(x) <> '';
  v_n := cardinality(v_parts);
  while v_n > 1 and v_parts[v_n] ~* '^(india|[0-9\s-]+)$' loop
    v_n := v_n - 1;
  end loop;
  if v_n < 2 or private.rough_place(v_parts[1]) is not null then return private.rough_place(p_line); end if;
  -- The line starts with a door: only its end can be trusted to be an area.
  -- "Ward 104 ..." is written by maps only: from there on it is the area.
  for v_i in 2..v_n loop
    if v_parts[v_i] ~* '^ward\s*[0-9]' then
      return private.rough_place(array_to_string(v_parts[v_i:v_n], ', '));
    end if;
  end loop;
  v_last := v_parts[v_n];
  if regexp_replace(v_last, '[0-9\s]+$', '') ~* c_state then
    return private.rough_place(array_to_string(v_parts[greatest(v_n - 1, 2):v_n], ', '));
  end if;
  if v_n > 2 then return private.rough_place(v_last); end if;
  return null;
end;
$$;
revoke all on function private.public_area(text) from public, anon, authenticated;

create or replace function private.backfill_area_labels()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tasks  uuid[];
  v_people uuid[];
begin
  select coalesce(array_agg(t.id), '{}') into v_tasks
    from public.tasks t
    left join public.task_private tp on tp.task_id = t.id
   where t.loc_label is not null
     and t.loc_label !~* '^\s*remote\s*$'
     and t.loc_label is distinct from private.public_area(coalesce(tp.address, t.loc_label));

  select coalesce(array_agg(p.id), '{}') into v_people
    from public.profiles p
   where p.loc_label is not null
     and p.loc_label is distinct from private.public_area(p.loc_label);

  if cardinality(v_tasks) > 0 then
    insert into public.task_private (task_id, address)
    select t.id, left(t.loc_label, 400) from public.tasks t where t.id = any (v_tasks)
    on conflict (task_id) do update
      set address = coalesce(public.task_private.address, excluded.address);

    alter table public.tasks disable trigger user;
    update public.tasks t
       set loc_label = private.public_area(tp.address)
      from public.task_private tp
     where tp.task_id = t.id and t.id = any (v_tasks);
    alter table public.tasks enable trigger user;
  end if;

  if cardinality(v_people) > 0 then
    alter table public.profiles disable trigger user;
    update public.profiles p set loc_label = private.public_area(p.loc_label) where p.id = any (v_people);
    alter table public.profiles enable trigger user;
  end if;

  return cardinality(v_tasks) + cardinality(v_people);
end;
$$;
revoke all on function private.backfill_area_labels() from public, anon, authenticated;

select private.backfill_area_labels();
