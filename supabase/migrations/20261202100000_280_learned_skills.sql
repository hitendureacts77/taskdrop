-- 280: skills a worker learned from the jobs they finished (owner video notes 1 Dec, row K).
--
-- Owner: "Capture the previous tasks done by this worker ... if he has done a similar task in the past he can do it
-- again ... automatically maintain a skill set for him based on the tasks he completed ... you shouldn't need him to
-- say every time what he provides."
--
-- What this adds:
--   * public.worker_learned_skills  one row per worker and task category they finished a paid job in: how many
--                                   jobs, when the last one was, the category as posted, and a skill tag from it
--                                   ("Repairs & Maintenance" -> "Repairs"). Kept apart from profiles.skills, so
--                                   nothing the worker picked or typed is ever changed by it.
--   * A refresh that recounts one worker's rows from their finished jobs (never adds 1 to a stored number), so it
--     can run any number of times and always lands on the same answer. It runs after a task becomes or stops being
--     COMPLETED / AUTO_COMPLETED, and after an assignment is released or stops being released (the completion
--     paths release the assignment first, then complete the task; both orders are covered).
--   * A `hidden` flag the worker sets when a learned skill is wrong. A recount keeps it.
--   * A one-off backfill from the jobs already finished.
--
-- A finished job counts the same way as "Jobs done" on the profile (public_profile_stats, migration 175): the
-- worker's assignment is released and the task is COMPLETED or AUTO_COMPLETED. Tasks with no category or the
-- category "Other" teach nothing.
--
-- Never touches money: the triggers only read tasks and assignments and write this table, and any error inside the
-- refresh is swallowed (with a warning) so a completion or a release can never fail because of it. No lock is
-- taken in the money transaction; if two completions for one worker race, the next completion recounts it all.
--
-- New-table rule (docs/DB_TIDY_PLAN.md): a new kind of thing, not a switch, a counter for a cap, a staff hide or a
-- log, so it gets its own small table. Reads: the worker reads their own rows (RLS). Writes: only the functions
-- below.

-- ---------------------------------------------------------------- table ----

create table if not exists public.worker_learned_skills (
  worker_id    uuid not null references auth.users (id) on delete cascade,
  -- private.catalog_norm(category): capitals, "&", "and" and plurals never make a second row.
  category_key text not null check (category_key <> ''),
  category     text not null check (char_length(category) between 1 and 60),
  skill        text check (skill is null or char_length(skill) between 1 and 40),
  jobs_done    integer not null check (jobs_done > 0),
  last_done_at timestamptz not null,
  hidden       boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  primary key (worker_id, category_key)
);

comment on table public.worker_learned_skills is
  'Skills learned from finished jobs (migration 280). Recounted from assignments + tasks; never edited by hand.';

alter table public.worker_learned_skills enable row level security;

revoke all on public.worker_learned_skills from public, anon, authenticated;
grant select on public.worker_learned_skills to authenticated;

drop policy if exists worker_learned_skills_own on public.worker_learned_skills;
create policy worker_learned_skills_own on public.worker_learned_skills
  for select to authenticated
  using (worker_id = (select auth.uid()));

-- ------------------------------------------------------------- helpers ----

-- The skill tag a built-in category teaches (the app's SKILL_OPTIONS), or null when no single skill fits.
-- Keyed by private.catalog_norm of the app's CATEGORIES (apps/mobile/src/lib/taskBrief.ts).
create or replace function private.learned_skill_for(p_category_key text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $fn$
  select case p_category_key
    when 'repair maintenance' then 'Repairs'
    when 'errand delivery'    then 'Errands'
    when 'shopping sourcing'  then 'Sourcing'
    when 'local check info'   then 'Local intel'
    when 'tech website'       then 'Web development'
    when 'design creative'    then 'Graphic design'
    when 'writing content'    then 'Content writing'
    when 'photo video'        then 'Photography'
    when 'tutoring education' then 'Tutoring'
    when 'career resume'      then 'Career coaching'
    when 'event planning'     then 'Event planning'
    when 'admin data entry'   then 'Data entry'
    else null
  end;
$fn$;

-- Recount one worker's learned skills from their finished jobs. Same answer however often it runs.
create or replace function private.refresh_learned_skills(p_worker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if p_worker is null then
    return;
  end if;

  with done as (
    select private.catalog_norm(t.category) as category_key,
           left(btrim(regexp_replace(t.category, '\s+', ' ', 'g')), 60) as category,
           t.id as task_id,
           coalesce(t.completed_at, a.updated_at, t.updated_at) as done_at
      from public.assignments a
      join public.tasks t on t.id = a.task_id
     where a.worker_id = p_worker
       and a.status = 'released'
       and t.status in ('COMPLETED', 'AUTO_COMPLETED')
       and t.category is not null
  ),
  grouped as (
    select category_key,
           (array_agg(category order by done_at desc))[1] as category,
           count(distinct task_id)::int as jobs_done,
           max(done_at) as last_done_at
      from done
     where category_key <> '' and category_key <> 'other' and category <> ''
     group by category_key
  )
  insert into public.worker_learned_skills as w
         (worker_id, category_key, category, skill, jobs_done, last_done_at)
  select p_worker, g.category_key, g.category, private.learned_skill_for(g.category_key), g.jobs_done, g.last_done_at
    from grouped g
   order by g.category_key
  on conflict (worker_id, category_key) do update
     set category     = excluded.category,
         skill        = excluded.skill,
         jobs_done    = excluded.jobs_done,
         last_done_at = excluded.last_done_at,
         updated_at   = now()
   where (w.category, w.skill, w.jobs_done, w.last_done_at)
         is distinct from (excluded.category, excluded.skill, excluded.jobs_done, excluded.last_done_at);

  -- A category with no finished job left (a completion undone by staff) goes.
  delete from public.worker_learned_skills w
   where w.worker_id = p_worker
     and not exists (
       select 1
         from public.assignments a
         join public.tasks t on t.id = a.task_id
        where a.worker_id = p_worker
          and a.status = 'released'
          and t.status in ('COMPLETED', 'AUTO_COMPLETED')
          and t.category is not null
          and private.catalog_norm(t.category) = w.category_key
     );
end;
$fn$;

revoke all on function private.learned_skill_for(text) from public, anon, authenticated;
revoke all on function private.refresh_learned_skills(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------ triggers ----

-- After a task becomes or stops being finished, or its category changes: recount everyone who worked on it.
create or replace function private.learned_skills_after_task()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_worker uuid;
begin
  if (new.status in ('COMPLETED', 'AUTO_COMPLETED')) is not distinct from (old.status in ('COMPLETED', 'AUTO_COMPLETED'))
     and (new.status not in ('COMPLETED', 'AUTO_COMPLETED') or new.category is not distinct from old.category) then
    return null;
  end if;
  begin
    for v_worker in select distinct a.worker_id from public.assignments a where a.task_id = new.id loop
      perform private.refresh_learned_skills(v_worker);
    end loop;
  exception when others then
    raise warning 'learned skills refresh skipped for task %: %', new.id, sqlerrm;
  end;
  return null;
end;
$fn$;

-- After an assignment is released or stops being released: recount that worker.
create or replace function private.learned_skills_after_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if (new.status = 'released') is not distinct from (old.status = 'released') then
    return null;
  end if;
  begin
    perform private.refresh_learned_skills(new.worker_id);
  exception when others then
    raise warning 'learned skills refresh skipped for assignment %: %', new.id, sqlerrm;
  end;
  return null;
end;
$fn$;

revoke all on function private.learned_skills_after_task() from public, anon, authenticated;
revoke all on function private.learned_skills_after_assignment() from public, anon, authenticated;

drop trigger if exists learned_skills_task on public.tasks;
create trigger learned_skills_task
  after update of status, category on public.tasks
  for each row execute function private.learned_skills_after_task();

drop trigger if exists learned_skills_assignment on public.assignments;
create trigger learned_skills_assignment
  after update of status on public.assignments
  for each row execute function private.learned_skills_after_assignment();

-- ------------------------------------------------------- worker's door ----

-- Hide (or show again) one learned skill on the caller's own profile. True when the row was found.
create or replace function public.set_learned_skill_hidden(p_category_key text, p_hidden boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_me uuid := auth.uid();
  v_found boolean;
begin
  if v_me is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if p_category_key is null or p_hidden is null or char_length(p_category_key) > 80 then
    raise exception 'Pick a skill.' using errcode = '22023';
  end if;
  update public.worker_learned_skills
     set hidden = p_hidden, updated_at = now()
   where worker_id = v_me and category_key = p_category_key;
  v_found := found;
  return v_found;
end;
$fn$;

revoke all on function public.set_learned_skill_hidden(text, boolean) from public, anon;
grant execute on function public.set_learned_skill_hidden(text, boolean) to authenticated;

-- ------------------------------------------------------------ backfill ----

-- Every worker with a finished job already. Runs once here; the triggers keep it up to date from now on.
do $$
declare
  v_worker uuid;
begin
  for v_worker in
    select distinct a.worker_id
      from public.assignments a
      join public.tasks t on t.id = a.task_id
     where a.status = 'released' and t.status in ('COMPLETED', 'AUTO_COMPLETED') and t.category is not null
  loop
    perform private.refresh_learned_skills(v_worker);
  end loop;
end;
$$;
