-- 406: a task is saved even when the alert matching runs into the database's time limit.
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/post_survives_slow_alerts_406.test.sql

begin;

create temp table t406 (poster uuid, task uuid) on commit drop;

do $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'slow406+' || v || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v, 'Slow alerts test') on conflict (id) do nothing;
  insert into t406 (poster) values (v);
end;
$$;

-- The matching, made far slower than the time limit (rolled back with the rest).
create or replace function private.task_alerts_run(p_task uuid) returns uuid[]
language plpgsql security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  perform pg_sleep(30);
  return '{}';
end;
$$;

set local statement_timeout = '3s';
with ins as (
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, loc_lat, loc_lng, loc_label, kind, category)
  select poster, 'services', 'Fix a kitchen tap today', 45000, 240, 12.97, 77.64, 'Indiranagar', 'request', 'plumbing' from t406
  returning id
)
update t406 set task = ins.id from ins;
set local statement_timeout = 0;

do $$
begin
  if not exists (select 1 from public.tasks t join t406 on t406.task = t.id where t.status::text = 'OPEN') then
    raise exception 'FAIL: the task was not saved when the alert matching timed out';
  end if;
  raise notice 'PASS: the task is saved although the alert matching timed out';
end;
$$;

rollback;
