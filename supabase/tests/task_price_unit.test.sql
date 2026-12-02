-- Migration 285: a request priced per hour, day or month. Rolls back; leaves nothing.
--
-- What is asserted:
--   1. An old-style insert (no unit) is a whole-task price with no count.
--   2. Per hour / day / month with a count in range and a whole-rupee rate is accepted.
--   3. A unit outside the four, a count out of range, a count on a whole-task price, a missing count, a rate
--      that is not whole rupees, and a service priced per unit are all refused.
--   4. A signed-in poster may insert the two columns (column grant); a crew slot is exempt from the rate rule.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/task_price_unit.test.sql

begin;

create or replace function pg_temp.refused(p_sql text) returns boolean
language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when check_violation then
  return true;
end;
$$;

do $$
declare
  v_user uuid := gen_random_uuid();
  v_task uuid;
  v_unit text;
  v_qty int;
  v_base text;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'unit+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, 'Unit Tester') on conflict (id) do nothing;

  v_base := format(
    'insert into public.tasks (poster_id, pillar, title, description, benchmark_minor, time_limit_minutes%%s) values (%L, ''services'', ''Maths tutor for class 6'', ''Two sessions a week'', %%s, 600%%s)',
    v_user);

  -- 1. No unit: a whole-task price.
  execute format(v_base, '', 60000, '') ;
  select price_unit, price_qty into v_unit, v_qty from public.tasks where poster_id = v_user order by created_at desc limit 1;
  if v_unit <> 'task' or v_qty is not null then
    raise exception 'FAIL 1: an old-style task is not a whole-task price (%, %)', v_unit, v_qty;
  end if;

  -- 2. Per unit, in range.
  execute format(v_base, ', price_unit, price_qty', 60000, ', ''hour'', 3');
  execute format(v_base, ', price_unit, price_qty', 90000, ', ''day'', 90');
  execute format(v_base, ', price_unit, price_qty', 3000000, ', ''month'', 2');
  if (select count(*) from public.tasks where poster_id = v_user and price_unit <> 'task') <> 3 then
    raise exception 'FAIL 2: a per-unit price was not kept';
  end if;

  -- 3. Refused.
  if not pg_temp.refused(format(v_base, ', price_unit, price_qty', 60000, ', ''week'', 3')) then raise exception 'FAIL 3a: unit week accepted'; end if;
  if not pg_temp.refused(format(v_base, ', price_unit, price_qty', 60000, ', ''hour'', 0')) then raise exception 'FAIL 3b: 0 hours accepted'; end if;
  if not pg_temp.refused(format(v_base, ', price_unit, price_qty', 2010000, ', ''hour'', 201')) then raise exception 'FAIL 3c: 201 hours accepted'; end if;
  if not pg_temp.refused(format(v_base, ', price_unit, price_qty', 91000, ', ''day'', 91')) then raise exception 'FAIL 3d: 91 days accepted'; end if;
  if not pg_temp.refused(format(v_base, ', price_unit, price_qty', 1300000, ', ''month'', 13')) then raise exception 'FAIL 3e: 13 months accepted'; end if;
  if not pg_temp.refused(format(v_base, ', price_unit, price_qty', 60000, ', ''task'', 3')) then raise exception 'FAIL 3f: a count on a whole-task price accepted'; end if;
  if not pg_temp.refused(format(v_base, ', price_unit', 60000, ', ''hour''')) then raise exception 'FAIL 3g: per hour with no count accepted'; end if;
  if not pg_temp.refused(format(v_base, ', price_unit, price_qty', 100000, ', ''hour'', 3')) then raise exception 'FAIL 3h: Rs 333.33 an hour accepted'; end if;
  if not pg_temp.refused(format(v_base, ', price_unit, price_qty, kind', 60000, ', ''hour'', 3, ''service''')) then raise exception 'FAIL 3i: a service priced per hour accepted'; end if;

  -- 4. The column grant, and a crew slot exempt from the whole-rupee rule.
  if not has_column_privilege('authenticated', 'public.tasks', 'price_unit', 'insert')
     or not has_column_privilege('authenticated', 'public.tasks', 'price_qty', 'insert') then
    raise exception 'FAIL 4a: a poster cannot set the price unit';
  end if;
  execute format(v_base, ', price_unit, price_qty, crew_id, crew_size, crew_slot', 33400, ', ''hour'', 3, gen_random_uuid(), 3, 1');
end $$;

rollback;
