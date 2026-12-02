-- 279: the live chat ping carries the message itself (C7, full app review 2026-11-30).
--
-- Before: the ping on user:<id> said only "a message on task X"; the app then asked listMessages for it,
-- one more round trip (through the batcher and the Edge Function) before the bubble could be drawn.
-- Now the ping carries the row the app draws (the same columns listMessages returns, plus client_id),
-- and the app keeps listMessages only to catch up after a gap (a dropped connection).
--
-- Who gets the body: user:<id> is a private channel only <id> may join ("own user channel", 083: select
-- on realtime.messages where topic = 'user:' || auth.uid(); there is no insert policy, so no client can
-- broadcast on it). The row goes only to people the read policy itself lets read it
-- (private.can_read_task_message, 176: the poster, and a worker whose live assignment began before the
-- message). Anyone else the old trigger pinged still gets the old bare ping, so nothing is lost.
--
-- Only replaces a trigger function; the trigger, its name and its grants stay as 083 made them.

/** What one person's ping says about a new message: the row when they may read it, else the bare ping. */
create or replace function private.message_ping(p_msg public.messages, p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when private.can_read_task_message(p_msg.task_id, p_msg.created_at, p_user) then
      jsonb_build_object(
        'kind', 'message',
        'taskId', p_msg.task_id,
        'message', jsonb_build_object(
          'id', p_msg.id,
          'task_id', p_msg.task_id,
          'sender_id', p_msg.sender_id,
          'body', p_msg.body,
          'created_at', p_msg.created_at,
          'client_id', p_msg.client_id
        )
      )
    else jsonb_build_object('kind', 'message', 'taskId', p_msg.task_id)
  end
$$;

revoke all on function private.message_ping(public.messages, uuid) from public, anon, authenticated;

create or replace function private.ping_new_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  -- Everyone in the thread: the poster and any worker holding the task (unchanged from 083).
  for v_user in
    select t.poster_id from public.tasks t where t.id = new.task_id
    union
    select a.worker_id from public.assignments a
     where a.task_id = new.task_id and a.status in ('assigned', 'started', 'released')
  loop
    perform realtime.send(
      private.message_ping(new, v_user),
      'ping',
      'user:' || v_user::text,
      true
    );
  end loop;
  return null;
exception when others then
  -- A ping is a nicety; it must never stop the message being written.
  return null;
end;
$$;

revoke all on function private.ping_new_message() from public, anon, authenticated;
