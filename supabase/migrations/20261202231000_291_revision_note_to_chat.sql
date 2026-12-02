-- 291: "Ask for changes" keeps what the poster asked for (poster flow sweep, 2 Dec 2026).
--
-- request_revision(p_task_id, p_note) has taken a note since 011 but never stored it, so the worker was told
-- "Open it to see what to fix" with nothing to see. The note now goes into the task's chat as the poster's
-- message, where both sides keep it. Everything else is as in 011: only the poster, only on WORK_DONE, the
-- worker gets the review window back. The chat line can never stop the request: if the chat refuses it
-- (a block between the two, say), the changes are still asked.
-- Grants are unchanged (create or replace keeps them: authenticated only, from 020/047).

create or replace function public.request_revision(
  p_task_id uuid,
  p_note    text default null
)
returns public.tasks
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me   uuid := auth.uid();
  v_task public.tasks;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;

  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then
    raise exception 'Task not found';
  end if;
  if v_task.poster_id <> v_me then
    raise exception 'Only the poster can ask for changes';
  end if;
  if v_task.status <> 'WORK_DONE' then
    raise exception 'There is no submitted work to send back';
  end if;

  update public.tasks
     set status = 'REVISION_REQUESTED',
         -- The worker gets the review window back; the clock restarts from now.
         work_done_at = null,
         auto_complete_at = null
   where id = p_task_id
  returning * into v_task;

  if v_note is not null then
    begin
      insert into public.messages (task_id, sender_id, body)
      values (p_task_id, v_me, left('Changes asked: ' || v_note, 4000));
    exception when others then
      null;
    end;
  end if;

  return v_task;
end;
$$;
