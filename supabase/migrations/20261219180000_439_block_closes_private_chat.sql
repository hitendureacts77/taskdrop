-- 439: a block closes the private chat (owner, 19 Dec 2026).
--   Sending was already refused (117), but the chat still said it was open and stayed in Messages. Now task_chat_states
--   says 'closed' / 'blocked' to both people, and the api leaves such a chat out of the Messages list.
--   A crew's group chat is not touched: both people stay in it, because everyone needs the same messages (T46).
--   The task itself goes on after a block, so a customer's note asking for changes still reaches the worker. Before, the
--   block refused that message and request_revision dropped it without a word.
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
    -- A worker who left, with nobody hired since: the old chat in the poster's Messages is still theirs.
    if v_other is null then
      select a.worker_id into v_other from public.assignments a
       where a.task_id = p_task order by a.created_at desc limit 1;
    end if;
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

create or replace function private.refuse_message_when_blocked()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_poster uuid;
  v_worker uuid;
  v_other  uuid;
begin
  -- 439: a note that asks for changes is part of the task, not a chat: request_revision says so for its own insert.
  if coalesce(current_setting('taskdrop.change_note', true), '') = new.task_id::text then
    return new;
  end if;
  select poster_id into v_poster from public.tasks where id = new.task_id;
  select a.worker_id into v_worker from public.assignments a
   where a.task_id = new.task_id and a.status in ('assigned', 'started', 'released')
   order by a.created_at desc limit 1;
  v_other := case when new.sender_id = v_poster then v_worker else v_poster end;
  if private.blocked_between(new.sender_id, v_other) then
    raise exception 'You cannot message this person.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.refuse_message_when_blocked() from public, anon, authenticated;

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
  if v_task.hunt_window is not null then  -- 337: the find is all there is to send
    raise exception 'A find cannot be sent back. Approve it, or report a problem.';
  end if;
  if v_task.status <> 'WORK_DONE' then
    raise exception 'There is no submitted work to send back';
  end if;

  update public.tasks
     set status = 'REVISION_REQUESTED',
         -- The worker gets the review window back; the clock restarts from now.
         work_done_at = null,
         auto_complete_at = null,
         -- Mark done now needs proof written after this moment (310).
         revision_requested_at = now()
   where id = p_task_id
  returning * into v_task;

  if v_note is not null then
    begin
      perform set_config('taskdrop.change_note', p_task_id::text, true);  -- 439: a block does not lose the note
      insert into public.messages (task_id, sender_id, body)
      values (p_task_id, v_me, left('Changes asked: ' || v_note, 4000));
      perform set_config('taskdrop.change_note', '', true);
    exception when others then
      null;
    end;
  end if;

  return v_task;
end;
$$;
revoke all on function public.request_revision(uuid, text) from public, anon;
grant execute on function public.request_revision(uuid, text) to authenticated, service_role;
