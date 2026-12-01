-- Undo 279: back to the bare ping of 083. The app falls back to listMessages when a ping has no row.
create or replace function private.ping_new_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  for v_user in
    select t.poster_id from public.tasks t where t.id = new.task_id
    union
    select a.worker_id from public.assignments a
     where a.task_id = new.task_id and a.status in ('assigned', 'started', 'released')
  loop
    perform realtime.send(jsonb_build_object('kind', 'message', 'taskId', new.task_id), 'ping', 'user:' || v_user::text, true);
  end loop;
  return null;
exception when others then
  return null;
end;
$$;
drop function if exists private.message_ping(public.messages, uuid);
