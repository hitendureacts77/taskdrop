-- A customer files their own completed task under Closed, and moves it back (migration 325, owner video notes
-- 5 Dec). The status stays COMPLETED; only tasks.poster_closed_at changes. Only the poster, only a finished task,
-- and nobody can write the column directly.
--
-- One transaction, rolled back, so no rows are left behind.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/poster_close_completed.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_admin() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_other  uuid := gen_random_uuid();
  v_done   uuid;
  v_auto   uuid;
  v_open   uuid;
  v_crew   uuid := gen_random_uuid();
  v_c1     uuid;
  v_c2     uuid;
  v_err    text;
  v_at     timestamptz;
  v_completed integer;
  v_closed    integer;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'test+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_other)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_poster, 'Close Poster'), (v_other, 'Close Other')
  on conflict (id) do nothing;

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Close test done', 20000, 60) returning id into v_done;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Close test auto', 20000, 60) returning id into v_auto;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Close test open', 20000, 60) returning id into v_open;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, crew_id)
  values (v_poster, 'services', 'Close crew a', 20000, 60, v_crew) returning id into v_c1;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, crew_id)
  values (v_poster, 'services', 'Close crew b', 20000, 60, v_crew) returning id into v_c2;
  update public.tasks set status = 'COMPLETED', completed_at = now() where id in (v_done, v_c1, v_c2);
  update public.tasks set status = 'AUTO_COMPLETED', completed_at = now() where id = v_auto;

  -- ---- the poster moves their own completed task to Closed; the status is not touched ----------------------
  perform pg_temp.become(v_poster);
  v_at := public.set_task_poster_closed(v_done, true);
  perform pg_temp.as_admin();
  if v_at is null or (select poster_closed_at from public.tasks where id = v_done) is null then
    raise exception 'FAIL: the poster should be able to move their completed task to Closed';
  end if;
  if (select status::text from public.tasks where id = v_done) <> 'COMPLETED' then
    raise exception 'FAIL: moving to Closed must not change the status';
  end if;

  -- An auto-completed task is finished too.
  perform pg_temp.become(v_poster);
  perform public.set_task_poster_closed(v_auto, true);
  perform pg_temp.as_admin();
  if (select poster_closed_at from public.tasks where id = v_auto) is null then
    raise exception 'FAIL: an auto-completed task should move to Closed too';
  end if;

  -- ---- the counts move with the flag (the api's myPastCounts reads the same split) -----------------------------
  select count(*) filter (where status in ('COMPLETED', 'AUTO_COMPLETED') and poster_closed_at is null),
         count(*) filter (where status = 'CANCELLED' or poster_closed_at is not null)
    into v_completed, v_closed
    from public.tasks where poster_id = v_poster and crew_id is null;
  if v_completed <> 0 or v_closed <> 2 then
    raise exception 'FAIL: after moving both, Completed should be 0 and Closed 2 (got % and %)', v_completed, v_closed;
  end if;

  -- And back: "Move back to Completed".
  perform pg_temp.become(v_poster);
  v_at := public.set_task_poster_closed(v_done, false);
  perform pg_temp.as_admin();
  if v_at is not null or (select poster_closed_at from public.tasks where id = v_done) is not null then
    raise exception 'FAIL: the poster should be able to move it back to Completed';
  end if;
  select count(*) filter (where status in ('COMPLETED', 'AUTO_COMPLETED') and poster_closed_at is null),
         count(*) filter (where status = 'CANCELLED' or poster_closed_at is not null)
    into v_completed, v_closed
    from public.tasks where poster_id = v_poster and crew_id is null;
  if v_completed <> 1 or v_closed <> 1 then
    raise exception 'FAIL: after moving one back, Completed should be 1 and Closed 1 (got % and %)', v_completed, v_closed;
  end if;

  -- ---- a crew's finished slots move together ------------------------------------------------------------------
  perform pg_temp.become(v_poster);
  perform public.set_task_poster_closed(v_c1, true);
  perform pg_temp.as_admin();
  if (select count(*) from public.tasks where crew_id = v_crew and poster_closed_at is not null) <> 2 then
    raise exception 'FAIL: a crew''s finished slots should move to Closed together';
  end if;

  -- ---- an OPEN task cannot be moved ---------------------------------------------------------------------------
  perform pg_temp.become(v_poster);
  begin
    perform public.set_task_poster_closed(v_open, true);
    v_err := null;
  exception when raise_exception then v_err := sqlerrm;
  end;
  perform pg_temp.as_admin();
  if v_err is null or (select poster_closed_at from public.tasks where id = v_open) is not null then
    raise exception 'FAIL: an OPEN task must not be moved to Closed';
  end if;

  -- ---- someone else cannot move it, either way ----------------------------------------------------------------
  perform pg_temp.become(v_other);
  begin
    perform public.set_task_poster_closed(v_done, true);
    v_err := null;
  exception when raise_exception then v_err := sqlerrm;
  end;
  perform pg_temp.as_admin();
  if v_err is null or (select poster_closed_at from public.tasks where id = v_done) is not null then
    raise exception 'FAIL: another user must not move someone else''s task to Closed';
  end if;
  perform pg_temp.become(v_other);
  begin
    perform public.set_task_poster_closed(v_auto, false);
    v_err := null;
  exception when raise_exception then v_err := sqlerrm;
  end;
  perform pg_temp.as_admin();
  if v_err is null or (select poster_closed_at from public.tasks where id = v_auto) is null then
    raise exception 'FAIL: another user must not move someone else''s task back';
  end if;

  -- ---- nobody writes the column directly: not the poster, not anyone else ------------------------------------
  perform pg_temp.become(v_poster);
  begin
    update public.tasks set poster_closed_at = now() where id = v_done;
    v_err := null;
  exception when insufficient_privilege then v_err := sqlerrm;
  end;
  perform pg_temp.as_admin();
  if v_err is null then
    raise exception 'FAIL: a direct update of tasks.poster_closed_at should be refused';
  end if;

  -- ---- signed out: refused; the public key cannot call it ----------------------------------------------------
  if has_function_privilege('anon', 'public.set_task_poster_closed(uuid, boolean)', 'EXECUTE') then
    raise exception 'FAIL: set_task_poster_closed must not be callable with the public key';
  end if;
  if not has_function_privilege('authenticated', 'public.set_task_poster_closed(uuid, boolean)', 'EXECUTE') then
    raise exception 'FAIL: a signed-in person must be able to call set_task_poster_closed';
  end if;

  raise notice 'ok - poster_close_completed';
end;
$$;

rollback;
