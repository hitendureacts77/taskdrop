-- Undo 439 (a block closes the private chat): the chat state as 333 left it. Sending to a blocked person is still refused
-- (117). Run by a person, in one transaction, only in an emergency. The api copes: it never sees 'blocked' again.
begin;

create or replace function private.task_chat_state(p_task uuid, p_user uuid)
returns table (task_id uuid, state text, can_send boolean, reason text, closes_at timestamptz, delete_after timestamptz)
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_status text;
  v_poster uuid;
  v_end    timestamptz;
begin
  select t.status::text, t.poster_id into v_status, v_poster from public.tasks t where t.id = p_task;
  if v_status is null or p_user is null
     or not (v_poster = p_user
             or exists (select 1 from public.assignments a
                         where a.task_id = p_task and a.worker_id = p_user
                           and a.status in ('assigned', 'started', 'released'))
             or (v_status = 'CANCELLED' and coalesce(private.cancelled_task_worker(p_task) = p_user, false))) then  -- 333
    return query select p_task, 'closed'::text, false, 'not_participant'::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_status in ('LOCKED', 'TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED', 'DISPUTED') then
    return query select p_task, 'open'::text, true, null::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_status = 'OPEN' then
    return query select p_task, 'closed'::text, false, 'not_locked'::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  v_end := private.task_chat_ended_at(p_task);
  if v_status = 'CANCELLED' then
    return query select p_task, 'closed'::text, false, 'cancelled'::text, v_end, v_end + private.chat_grace();
    return;
  end if;

  -- COMPLETED or AUTO_COMPLETED
  if now() < v_end + private.chat_grace() then
    return query select p_task, 'closing'::text, true, null::text, v_end + private.chat_grace(), v_end + private.chat_grace();
  else
    return query select p_task, 'closed'::text, false, 'window_ended'::text, v_end + private.chat_grace(), v_end + private.chat_grace();
  end if;
end;
$$;
revoke all on function private.task_chat_state(uuid, uuid) from public, anon, authenticated;
grant execute on function private.task_chat_state(uuid, uuid) to service_role;

commit;
