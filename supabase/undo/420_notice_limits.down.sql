-- Undo 420: repeated notices push every time again, and telling one helper has no daily limit (333's function).
-- No data was changed by 420. Run by a person, in one transaction.
begin;

drop trigger if exists notifications_quiet_repeats on public.notifications;
drop function if exists private.notification_quiet_repeats();
drop function if exists private.notice_too_often(uuid, uuid, text);

create or replace function public.notify_helper_about_task(p_task uuid, p_worker uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.tasks;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = 'P0001';
  end if;
  select * into v_task from public.tasks where id = p_task;
  if v_task.id is null or v_task.poster_id is distinct from auth.uid() then
    raise exception 'That task is not yours' using errcode = 'P0001';
  end if;
  if v_task.kind is distinct from 'request' or v_task.status is distinct from 'OPEN' then
    raise exception 'You can share a task only while it is open' using errcode = 'P0001';
  end if;
  if not private.can_notify_helper(auth.uid(), p_worker) or not private.hired_or_listed(auth.uid(), p_worker) then
    raise exception 'You can notify only someone you hired before' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.task_helper_notices n where n.task_id = p_task and n.worker_id = p_worker) then
    return jsonb_build_object('sent', false, 'already', true);
  end if;
  return jsonb_build_object('sent', private.notify_helper_once(p_task, p_worker), 'already', false);
end;
$$;

commit;
