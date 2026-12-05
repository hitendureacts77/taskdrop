-- One crore is the most a task or an offer can be, in the tables themselves (migration 326, task 1.31 E).
--
--   * a task at exactly ₹1,00,00,000 is stored; one rupee more is refused, whoever writes it (even the owner);
--   * an offer at exactly one crore is stored; one rupee more is refused;
--   * an accepted price (locked_minor) above one crore is refused.
--
-- Fresh made-up people (Asha poster, Ravi worker). One transaction, rolled back, so no rows are left behind.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/one_crore_limit.test.sql

begin;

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
  v_asha uuid := gen_random_uuid();
  v_ravi uuid := gen_random_uuid();
  v_task uuid;
  v_err  text;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'onecrore326+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_asha), (v_ravi)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_asha, 'Asha'), (v_ravi, 'Ravi')
  on conflict (id) do update set display_name = excluded.display_name;

  -- Exactly one crore: stored.
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_asha, 'services', 'one crore job', 1000000000, 240) returning id into v_task;

  -- One rupee over: refused, even for the owner.
  v_err := pg_temp.try(format(
    'insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes) values (%L, %L, %L, 1000000100, 240)',
    v_asha, 'services', 'over one crore'));
  if v_err is null then raise exception 'FAIL: a task over ₹1,00,00,000 was stored'; end if;
  v_err := pg_temp.try(format('update public.tasks set benchmark_minor = 1000000100 where id = %L', v_task));
  if v_err is null then raise exception 'FAIL: a task was raised over ₹1,00,00,000'; end if;
  v_err := pg_temp.try(format('update public.tasks set locked_minor = 1000000100 where id = %L', v_task));
  if v_err is null then raise exception 'FAIL: an accepted price over ₹1,00,00,000 was stored'; end if;

  -- Offers: one crore is fine, one rupee more is not.
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task, v_ravi, 1000000000, 60);
  v_err := pg_temp.try(format(
    'update public.bids set price_minor = 1000000100 where task_id = %L and worker_id = %L', v_task, v_ravi));
  if v_err is null then raise exception 'FAIL: an offer over ₹1,00,00,000 was stored'; end if;
end;
$$;

rollback;

select 'one_crore_limit: ok' as result;
