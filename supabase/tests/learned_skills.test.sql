-- Skills learned from finished jobs (migration 280, owner video notes 1 Dec row K).
--
--   * A finished job (assignment released + task COMPLETED / AUTO_COMPLETED) adds its category to the worker's
--     learned skills, with a count, the last date and a skill tag; either order of the two updates works.
--   * Spellings that mean the same category share one row; "Other" and no category teach nothing.
--   * Recounting is idempotent: running it again, or a no-change update, never adds to the count.
--   * The worker's hide flag survives a recount; nobody else can hide their rows; a completion that is undone
--     takes its row away; the backfill rebuilds the same rows.
--   * RLS: the worker reads only their own rows and can never write them directly.
--   * A broken refresh never stops a completion (the money path).
--
-- One transaction, rolled back, so no rows are left behind.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/learned_skills.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_operator() returns void
language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- A task posted by p_poster in p_category with p_worker's accepted offer and an assignment. Returns the task id.
create or replace function pg_temp.job(p_poster uuid, p_worker uuid, p_category text) returns uuid
language plpgsql as $$
declare
  v_task uuid;
  v_bid  uuid;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, category, status)
  values (p_poster, 'services', 'Learned skills test', 50000, 60, p_category, 'TASK_STARTED')
  returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, p_worker, 50000, 60) returning id into v_bid;
  update public.tasks set locked_bid_id = v_bid, locked_minor = 50000 where id = v_task;
  insert into public.assignments (task_id, bid_id, worker_id, status, escrow_minor)
  values (v_task, v_bid, p_worker, 'started', 50000);
  return v_task;
end;
$$;

-- Finish a job the way the completion functions do: release the assignment, then complete the task.
create or replace function pg_temp.finish(p_task uuid, p_status text default 'COMPLETED') returns void
language plpgsql as $$
begin
  update public.assignments set status = 'released' where task_id = p_task;
  update public.tasks set status = p_status::public.task_status, completed_at = now() where id = p_task;
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_worker uuid := gen_random_uuid();
  v_t1 uuid; v_t2 uuid; v_t3 uuid; v_t4 uuid; v_t5 uuid; v_t6 uuid;
  v_row public.worker_learned_skills;
  v_n int;
  v_ok boolean;
  v_err text;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'learned+' || u.id || '@taskdrop.test', '', now(), now(), now()
    from (values (v_poster), (v_worker)) as u(id);
  insert into public.profiles (id, display_name, skills)
  values (v_poster, 'Learned Poster', '{}'), (v_worker, 'Learned Worker', array['Painting'])
  on conflict (id) do nothing;
  -- A sign-up trigger may have made the profile already.
  update public.profiles set skills = array['Painting'] where id = v_worker;

  -- 1. One finished Repairs job: one row, skill tag "Repairs", jobs 1. Picked skills untouched.
  v_t1 := pg_temp.job(v_poster, v_worker, 'Repairs & Maintenance');
  if exists (select 1 from public.worker_learned_skills where worker_id = v_worker) then
    raise exception 'a job that is not finished must teach nothing';
  end if;
  perform pg_temp.finish(v_t1);
  select * into v_row from public.worker_learned_skills where worker_id = v_worker and category_key = 'repair maintenance';
  if v_row.worker_id is null then raise exception 'a finished job should add its category'; end if;
  if v_row.jobs_done <> 1 or v_row.skill is distinct from 'Repairs' or v_row.category <> 'Repairs & Maintenance' or v_row.hidden then
    raise exception 'unexpected first row: % % % %', v_row.jobs_done, v_row.skill, v_row.category, v_row.hidden;
  end if;
  if (select skills from public.profiles where id = v_worker) <> array['Painting'] then
    raise exception 'learned skills must never change the skills the worker picked';
  end if;

  -- 2. Idempotent: recounting again, a same-status update and a no-change category update add nothing.
  perform private.refresh_learned_skills(v_worker);
  perform private.refresh_learned_skills(v_worker);
  update public.tasks set status = 'COMPLETED' where id = v_t1;
  update public.tasks set category = 'Repairs & Maintenance' where id = v_t1;
  update public.assignments set status = 'released' where task_id = v_t1;
  select jobs_done into v_n from public.worker_learned_skills where worker_id = v_worker and category_key = 'repair maintenance';
  if v_n <> 1 then raise exception 'recounting must not add to the count, got %', v_n; end if;

  -- 3. Another spelling of the same category, completed in the other order (task first, then release): one row, 2.
  v_t2 := pg_temp.job(v_poster, v_worker, 'repairs and maintenance');
  update public.tasks set status = 'AUTO_COMPLETED', completed_at = now() where id = v_t2;
  select jobs_done into v_n from public.worker_learned_skills where worker_id = v_worker and category_key = 'repair maintenance';
  if v_n <> 1 then raise exception 'a job whose assignment is not released yet must not count, got %', v_n; end if;
  update public.assignments set status = 'released' where task_id = v_t2;
  if (select count(*) from public.worker_learned_skills where worker_id = v_worker) <> 1
     or (select jobs_done from public.worker_learned_skills where worker_id = v_worker and category_key = 'repair maintenance') <> 2 then
    raise exception 'two spellings of one category should share one row with 2 jobs';
  end if;

  -- 4. "Other" and no category teach nothing.
  v_t3 := pg_temp.job(v_poster, v_worker, 'Other');
  v_t4 := pg_temp.job(v_poster, v_worker, null);
  perform pg_temp.finish(v_t3);
  perform pg_temp.finish(v_t4);
  if (select count(*) from public.worker_learned_skills where worker_id = v_worker) <> 1 then
    raise exception '"Other" and no category must not become learned skills';
  end if;

  -- 5. The worker hides Repairs; a later recount keeps it hidden. Someone else cannot hide it.
  perform pg_temp.become(v_poster);
  select public.set_learned_skill_hidden('repair maintenance', true) into v_ok;
  if v_ok then raise exception 'someone else must not be able to hide a worker''s learned skill'; end if;
  perform pg_temp.become(v_worker);
  select public.set_learned_skill_hidden('repair maintenance', true) into v_ok;
  if not v_ok then raise exception 'the worker should be able to hide their own learned skill'; end if;
  perform pg_temp.as_operator();
  v_t5 := pg_temp.job(v_poster, v_worker, 'Tutoring & Education');
  perform pg_temp.finish(v_t5);
  if not (select hidden from public.worker_learned_skills where worker_id = v_worker and category_key = 'repair maintenance') then
    raise exception 'a recount must keep the hide flag';
  end if;
  if (select skill from public.worker_learned_skills where worker_id = v_worker and category_key = 'tutoring education') is distinct from 'Tutoring' then
    raise exception 'Tutoring & Education should teach the skill Tutoring';
  end if;

  -- 6. RLS: the worker reads their own two rows; the poster reads none; nobody writes directly.
  perform pg_temp.become(v_worker);
  select count(*) into v_n from public.worker_learned_skills;
  if v_n <> 2 then raise exception 'the worker should read their own 2 rows, got %', v_n; end if;
  begin
    update public.worker_learned_skills set jobs_done = 99 where worker_id = v_worker;
    v_err := null;
  exception when insufficient_privilege then v_err := sqlerrm;
  end;
  if v_err is null then raise exception 'a worker must not be able to edit their learned skills directly'; end if;
  begin
    insert into public.worker_learned_skills (worker_id, category_key, category, jobs_done, last_done_at)
    values (v_worker, 'fake', 'Fake', 50, now());
    v_err := null;
  exception when insufficient_privilege then v_err := sqlerrm;
  end;
  if v_err is null then raise exception 'a worker must not be able to add learned skills directly'; end if;
  perform pg_temp.become(v_poster);
  select count(*) into v_n from public.worker_learned_skills;
  if v_n <> 0 then raise exception 'someone else must not read a worker''s learned skills, got %', v_n; end if;
  perform pg_temp.as_operator();

  -- 7. A completion undone (moved back to WORK_DONE) takes the row away.
  update public.tasks set status = 'WORK_DONE' where id = v_t5;
  if exists (select 1 from public.worker_learned_skills where worker_id = v_worker and category_key = 'tutoring education') then
    raise exception 'a category with no finished job left should go';
  end if;

  -- 8. The backfill rebuilds the same rows from finished jobs.
  delete from public.worker_learned_skills where worker_id = v_worker;
  perform private.refresh_learned_skills(v_worker);
  if (select jobs_done from public.worker_learned_skills where worker_id = v_worker and category_key = 'repair maintenance') <> 2
     or (select count(*) from public.worker_learned_skills where worker_id = v_worker) <> 1 then
    raise exception 'the backfill should rebuild Repairs x2 only';
  end if;

  -- 9. A broken refresh never stops a completion.
  create or replace function private.refresh_learned_skills(p_worker uuid) returns void
  language plpgsql set search_path = '' as $f$ begin raise exception 'boom'; end; $f$;
  v_t6 := pg_temp.job(v_poster, v_worker, 'Photo & Video');
  perform pg_temp.finish(v_t6);
  if (select status from public.tasks where id = v_t6) <> 'COMPLETED'
     or (select status from public.assignments where task_id = v_t6) <> 'released' then
    raise exception 'a failing learned-skills refresh must not stop the completion';
  end if;

  raise notice 'learned_skills: ok';
end;
$$;

rollback;
