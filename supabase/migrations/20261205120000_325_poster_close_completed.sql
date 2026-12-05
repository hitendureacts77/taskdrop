-- 325 -- owner video notes 5 Dec, piece C: a customer can move their own COMPLETED task from the Completed tab of
-- My tasks to the Closed tab ("after everything is done I can just push it to Closed"), and move it back.
--
--   tasks.poster_closed_at      when the customer moved this finished task to Closed; null = it shows under
--                               Completed. Only a filing flag for the customer's own list: the task's status
--                               (COMPLETED / AUTO_COMPLETED, a money and review state) is NOT changed, so money,
--                               reviews, the worker's side and every other read are untouched.
--   set_task_poster_closed(task, closed)
--                               sets (closed = true) or clears (false) the flag. Only the task's poster, only
--                               while the status is COMPLETED or AUTO_COMPLETED. A crew's finished slots move
--                               together (one card in the app). Returns the new value.
--
-- Nobody can write the column directly: migration 073 left `authenticated` with column-level UPDATE grants only,
-- and this column is not granted, so the function is the only way in. The flag shows on the poster's own rows
-- (columns.ts TASK_PARTIES_ONLY, column_decisions test).
--
-- Adds only. Undo: supabase/undo/325_poster_close_completed.down.sql.

alter table public.tasks add column if not exists poster_closed_at timestamptz;

comment on column public.tasks.poster_closed_at is
  'When the customer moved this finished task to the Closed tab of My tasks (migration 325); null = under Completed. Status is not changed.';

create or replace function public.set_task_poster_closed(p_task_id uuid, p_closed boolean)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me   uuid := auth.uid();
  v_crew uuid;
  v_at   timestamptz := case when p_closed then now() else null end;
begin
  if v_me is null then
    raise exception 'Not signed in' using errcode = 'P0001';
  end if;
  if p_closed is null then
    raise exception 'Say whether to close it' using errcode = 'P0001';
  end if;

  select t.crew_id into v_crew
    from public.tasks t
   where t.id = p_task_id
     and t.poster_id = v_me
     and t.status in ('COMPLETED'::public.task_status, 'AUTO_COMPLETED'::public.task_status);
  if not found then
    raise exception 'Only a completed task of yours can be moved to Closed' using errcode = 'P0001';
  end if;

  update public.tasks
     set poster_closed_at = v_at
   where poster_id = v_me
     and status in ('COMPLETED'::public.task_status, 'AUTO_COMPLETED'::public.task_status)
     and (id = p_task_id or (v_crew is not null and crew_id = v_crew))
     and poster_closed_at is distinct from v_at;

  return v_at;
end;
$$;
revoke all on function public.set_task_poster_closed(uuid, boolean) from public, anon;
grant execute on function public.set_task_poster_closed(uuid, boolean) to authenticated;
