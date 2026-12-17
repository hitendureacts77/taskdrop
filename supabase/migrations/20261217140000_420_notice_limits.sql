-- 420: how often one task may buzz one person's phone.
--
-- Nothing is dropped and no stored row changes. Two things:
--
--   1. A notice about the same task, of the same kind, to the same person, past a generous number in a short time, is
--      written already read: it is in the bell's list, but it does not count as new and is not pushed
--      (push_notification skips a read row, migration 336). Only the kinds one person can cause again and again:
--        * message: 30 in an hour, or 150 in a day;
--        * date_changed, more_time, picked, hire_dropped: 5 in a day each.
--      Every other notice, and every other task, is untouched.
--   2. Telling one helper about a task counts in the same 200 helper notices a day per poster as telling all regulars
--      (migration 294 promised both together).
--
-- Undo: supabase/undo/420_notice_limits.down.sql.

create or replace function private.notice_too_often(p_user uuid, p_task uuid, p_kind text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_task is null or p_user is null then false
    when p_kind = 'message' then
      (select count(*) >= 150 or count(*) filter (where n.created_at > now() - interval '1 hour') >= 30
         from public.notifications n
        where n.task_id = p_task and n.user_id = p_user and n.kind = p_kind
          and n.created_at > now() - interval '24 hours')
    when p_kind in ('date_changed', 'more_time', 'picked', 'hire_dropped') then
      (select count(*) >= 5
         from public.notifications n
        where n.task_id = p_task and n.user_id = p_user and n.kind = p_kind
          and n.created_at > now() - interval '24 hours')
    else false
  end;
$$;
revoke all on function private.notice_too_often(uuid, uuid, text) from public, anon, authenticated;
comment on function private.notice_too_often(uuid, uuid, text) is
  '420: has this person had so many notices of this kind about this task lately that the next one should stay quiet?';

create or replace function private.notification_quiet_repeats()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.read_at is null and private.notice_too_often(new.user_id, new.task_id, new.kind) then
    new.read_at := now();
  end if;
  return new;
exception when others then
  return new;  -- a limit must never lose the notice
end;
$$;
revoke all on function private.notification_quiet_repeats() from public, anon, authenticated;

drop trigger if exists notifications_quiet_repeats on public.notifications;
create trigger notifications_quiet_repeats
  before insert on public.notifications
  for each row execute function private.notification_quiet_repeats();

-- From 333, with the daily limit.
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
  -- 420: the same 200 a day as notify_regulars_about_task, counted together with it, under the same lock.
  perform pg_advisory_xact_lock(hashtextextended('notify_regulars:' || auth.uid()::text, 0));
  if (select count(*) from public.task_helper_notices n
       where n.poster_id = auth.uid() and n.created_at > now() - interval '24 hours') >= 200 then
    raise exception 'You have notified a lot of people today. Try again tomorrow' using errcode = 'P0001';
  end if;
  return jsonb_build_object('sent', private.notify_helper_once(p_task, p_worker), 'already', false);
end;
$$;
