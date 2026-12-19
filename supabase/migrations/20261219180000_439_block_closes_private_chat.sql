-- 439: a block closes the private chat (owner, 19 Dec 2026).
--   Sending was already refused (117), but the chat still said it was open and stayed in Messages. Now task_chat_states
--   says 'closed' / 'blocked' to both people, and the api leaves such a chat out of the Messages list.
--   A crew's group chat is not touched: both people stay in it, because everyone needs the same messages (T46).
-- Undo: supabase/undo/439_block_closes_private_chat.down.sql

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
  v_other  uuid;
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

  -- 439: the other person of this private chat, found as refuse_message_when_blocked finds them (117). A block by either
  -- side closes it. The messages stay for staff, and come back to both if the block is undone.
  if v_poster = p_user then
    select a.worker_id into v_other from public.assignments a
     where a.task_id = p_task and a.status in ('assigned', 'started', 'released')
     order by a.created_at desc limit 1;
    v_other := coalesce(v_other, private.cancelled_task_worker(p_task));
  else
    v_other := v_poster;
  end if;
  if private.blocked_between(p_user, v_other) then
    v_end := case when v_status in ('COMPLETED', 'AUTO_COMPLETED', 'CANCELLED') then private.task_chat_ended_at(p_task) end;
    return query select p_task, 'closed'::text, false, 'blocked'::text, null::timestamptz, v_end + private.chat_grace();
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
