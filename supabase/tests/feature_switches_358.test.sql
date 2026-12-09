-- Migration 358: the six feature switches (on by default, per platform, only a full admin changes them, every change
-- audited, a paused repeat is not posted again) and the people/leads export check (admin, support, sales only).
--
-- Everything runs inside one transaction that is rolled back, so the test leaves no rows behind.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/feature_switches_358.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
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

create or replace function pg_temp.try(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end;
$$;

-- Finishing a task is a server step; it runs as the table's owner while the session is the signed-in person.
create or replace function pg_temp.finish_task(p_task uuid) returns void
language plpgsql security definer as $$
begin
  update public.tasks set status = 'COMPLETED' where id = p_task;
end;
$$;

create temporary table ids (k text primary key, id uuid) on commit drop;
grant all on ids to authenticated;

do $$
declare
  v_full    uuid := gen_random_uuid();
  v_support uuid := gen_random_uuid();
  v_sales   uuid := gen_random_uuid();
  v_finance uuid := gen_random_uuid();
  v_viewer  uuid := gen_random_uuid();
  v_poster  uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'sw358+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_full), (v_support), (v_sales), (v_finance), (v_viewer), (v_poster)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_full, 'S Full'), (v_support, 'S Support'), (v_sales, 'S Sales'), (v_finance, 'S Finance'),
         (v_viewer, 'S Viewer'), (v_poster, 'S Poster')
  on conflict (id) do nothing;
  insert into public.user_roles (user_id, role)
  select u, 'admin' from unnest(array[v_full, v_support, v_sales, v_finance, v_viewer]) u on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role)
  values (v_support, 'support'), (v_sales, 'sales'), (v_finance, 'finance'), (v_viewer, 'viewer')
  on conflict (user_id) do update set staff_role = excluded.staff_role;
  insert into ids values ('full', v_full), ('support', v_support), ('sales', v_sales), ('finance', v_finance),
                         ('viewer', v_viewer), ('poster', v_poster);
  -- Start from today's state: every new switch on.
  update public.app_controls set hunt = true, big_days = true, crew = true, repeat_tasks = true, emergency = true, reviews = true;
end;
$$;

-- ---- 1. on by default, and in the public answer ---------------------------------------------------------------------
do $$
declare
  v jsonb := public.get_app_controls('web', '1.0.0');
  k text;
begin
  foreach k in array array['hunt', 'big_days', 'crew', 'repeat_tasks', 'emergency', 'reviews'] loop
    assert (v ->> k)::boolean is true, format('FAIL: %s is not on by default: %s', k, v ->> k);
  end loop;
end;
$$;

-- ---- 2. only a full admin changes them; per platform; audited ------------------------------------------------------
do $$
declare
  v_err   text;
  v_audit int;
begin
  perform pg_temp.become((select id from ids where k = 'support'));
  v_err := pg_temp.try($q$select public.admin_set_app_control('web', '{"hunt": false}'::jsonb, 'test')$q$);
  assert v_err like '%can''t do this%', format('FAIL: support switched Hunt off: %s', coalesce(v_err, 'accepted'));
  perform pg_temp.become((select id from ids where k = 'finance'));
  v_err := pg_temp.try($q$select public.admin_set_app_control('web', '{"reviews": false}'::jsonb, 'test')$q$);
  assert v_err like '%can''t do this%', format('FAIL: finance switched reviews off: %s', coalesce(v_err, 'accepted'));
  v_err := pg_temp.try($q$select public.admin_set_app_control('web', '{"emergency": "no"}'::jsonb, 'test')$q$);
  assert v_err like '%emergency must be true or false%', format('FAIL: emergency is not a yes/no control: %s', v_err);

  perform pg_temp.become((select id from ids where k = 'full'));
  select count(*) into v_audit from public.admin_audit_log where action = 'app_control_changed' and target_id = 'app_controls:web';
  perform public.admin_set_app_control('web', '{"hunt": false}'::jsonb, 'test 358');
  perform pg_temp.as_owner();
  assert (public.get_app_controls('web', null) ->> 'hunt')::boolean is false, 'FAIL: Hunt off on Web did not reach web';
  assert (public.get_app_controls('android', null) ->> 'hunt')::boolean is true, 'FAIL: Hunt off on Web reached Android';
  assert (select count(*) from public.admin_audit_log where action = 'app_control_changed' and target_id = 'app_controls:web'
            and detail like '%hunt: true -> false%') >= 1,
    'FAIL: the Hunt change was not written to the audit log';

  -- Off on the Everywhere row is off on every platform.
  update public.app_controls set emergency = false where platform = 'all';
  assert (public.get_app_controls('ios', null) ->> 'emergency')::boolean is false, 'FAIL: Everywhere off did not reach iOS';
  update public.app_controls set emergency = true, hunt = true;
end;
$$;

-- ---- 3. a repeating task is not posted again while repeats are off -------------------------------------------------
do $$
declare
  v_poster uuid := (select id from ids where k = 'poster');
  v_a uuid;
  v_b uuid;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, due_at, repeat_every, status)
  values (v_poster, 'services', 'Weekly water cans 358', 20000, 60, now() + interval '1 day', 'week', 'OPEN')
  returning id into v_a;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, due_at, repeat_every, status)
  values (v_poster, 'services', 'Monthly deep clean 358', 20000, 60, now() + interval '1 day', 'month', 'OPEN')
  returning id into v_b;

  update public.app_controls set repeat_tasks = false where platform = 'all';
  perform pg_temp.become(v_poster);
  perform pg_temp.finish_task(v_a);
  perform pg_temp.as_owner();
  assert not exists (select 1 from public.tasks where repeated_from = v_a), 'FAIL: a repeat was posted while repeats are off';
  assert exists (select 1 from public.notifications where user_id = v_poster and task_id = v_a and title like 'Not posted again%'),
    'FAIL: the customer was not told the repeat was paused';

  update public.app_controls set repeat_tasks = true where platform = 'all';
  perform pg_temp.become(v_poster);
  perform pg_temp.finish_task(v_b);
  perform pg_temp.as_owner();
  assert exists (select 1 from public.tasks where repeated_from = v_b), 'FAIL: with repeats on again, the next copy was not posted';
end;
$$;

-- ---- 4. people and leads spreadsheets: admin, support and sales only -----------------------------------------------
do $$
declare
  v_err text;
  r     record;
begin
  for r in select k, id from ids where k in ('viewer', 'finance') loop
    perform pg_temp.become(r.id);
    v_err := pg_temp.try($q$select public.admin_record_people_export('people:all', 'test 358')$q$);
    assert v_err like '%can''t download people%', format('FAIL: %s could download people: %s', r.k, coalesce(v_err, 'accepted'));
  end loop;
  for r in select k, id from ids where k in ('full', 'support', 'sales') loop
    perform pg_temp.become(r.id);
    perform public.admin_record_people_export('leads', 'test 358 ' || r.k);
    perform pg_temp.as_owner();
    assert exists (select 1 from public.admin_audit_log where actor = r.id and action = 'crm.export' and detail = 'test 358 ' || r.k),
      format('FAIL: the export by %s was not recorded', r.k);
  end loop;
  perform pg_temp.as_owner();
  -- Signed out: never.
  assert not has_function_privilege('anon', 'public.admin_record_people_export(text, text)', 'execute'),
    'FAIL: a signed-out caller can call admin_record_people_export';
end;
$$;

rollback;
