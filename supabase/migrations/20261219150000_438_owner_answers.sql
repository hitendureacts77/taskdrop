-- 438: the owner's answers of 19 Dec 2026.
--   1. The exact address (task_private) is open to the worker from the start of the work until the job is finished and
--      paid. After that it closes; before, it stayed open for good unless one side blocked the other (431). The customer
--      and staff still read it. A job with a problem being looked at keeps it: the money has not moved yet.
--   2. No "verified" mark. public_profile_stats no longer says it, so an older app stops showing the badge too.
--   3. People choose by experience: workers_jobs_done gives the finished, paid jobs of the workers who sent an offer, the
--      same number their public profile shows.
-- Undo: supabase/undo/438_owner_answers.down.sql

create or replace function private.user_working_task(p_task uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_uid is not null and exists (
    select 1 from public.assignments a
      join public.tasks t on t.id = a.task_id
     where a.task_id = p_task
       and a.worker_id = p_uid
       and t.hunt_window is null   -- 337: a finder sends what they found; they never go to the customer
       and a.status in ('assigned', 'started', 'released')
       -- 438: not COMPLETED or AUTO_COMPLETED. Finished and paid means there is no reason left to know the door.
       and t.status in ('TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED', 'DISPUTED')
  );
$$;
revoke all on function private.user_working_task(uuid, uuid) from public, anon;
grant execute on function private.user_working_task(uuid, uuid) to authenticated;

create or replace function public.public_profile_stats(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  -- 409: no numbers about a suspended person, as for someone with no history.
  -- 431: a guest (the api's own key, nobody signed in) shares work with nobody, so for them it is everyone suspended.
  select case when p_user = any ((select case when auth.uid() is null then private.suspended_person_ids()
                                              else private.hidden_person_ids() end)::uuid[]) then
    jsonb_build_object('jobsDone', 0, 'tasksPosted', 0, 'tasksCompletedAsPoster', 0, 'leftAfterStart', 0)
  else jsonb_build_object(
    'jobsDone', (select count(*) from public.assignments a
                   join public.tasks t on t.id = a.task_id
                  where a.worker_id = p_user and a.status = 'released'
                    and t.status in ('COMPLETED', 'AUTO_COMPLETED')),
    'tasksPosted', (select count(*) from public.tasks t where t.poster_id = p_user),
    'tasksCompletedAsPoster', (select count(*) from public.tasks t
                                where t.poster_id = p_user
                                  and t.status in ('COMPLETED', 'AUTO_COMPLETED')),
    'leftAfterStart', (select count(*) from public.cancellations_log l
                        where l.left_by = p_user and l.cancelled_by = 'worker'
                          and l.phase in ('TASK_STARTED', 'OVERDUE'))
  ) end
$$;
revoke all on function public.public_profile_stats(uuid) from public, anon;
grant execute on function public.public_profile_stats(uuid) to authenticated, service_role;

-- One row per worker with at least one finished, paid job; at most 100 people asked at once. Suspended people are left
-- out, as in public_profile_stats.
create function public.workers_jobs_done(p_ids uuid[])
returns table (worker_id uuid, jobs_done bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select a.worker_id, count(*)
    from public.assignments a
    join public.tasks t on t.id = a.task_id
   where (select auth.uid()) is not null
     and a.worker_id = any (p_ids[1:100])
     and a.status = 'released'
     and t.status in ('COMPLETED', 'AUTO_COMPLETED')
     and a.worker_id <> all ((select private.hidden_person_ids())::uuid[])
   group by a.worker_id
$$;
revoke all on function public.workers_jobs_done(uuid[]) from public, anon;
grant execute on function public.workers_jobs_done(uuid[]) to authenticated;
