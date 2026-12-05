-- Plan 1.32 row D (debug round, 5 Dec 2026): a started task whose date passed turned OVERDUE with no notice to
-- anyone (run_overdue_tasks only flipped the status). Now the customer and the worker are each told once, in the
-- same run that flips it. Kind 'task_overdue' goes in the 'updates' push group. Forward-only: same signature.

create or replace function public.run_overdue_tasks()
returns integer
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $function$
declare
  v_n integer := 0;
  v_row record;
begin
  perform private.assert_service_caller();
  for v_row in
    update public.tasks
       set status = 'OVERDUE'
     where status = 'TASK_STARTED'
       and due_at is not null
       and due_at < now()
    returning id, poster_id, title
  loop
    v_n := v_n + 1;
    begin
      perform private.notify(v_row.poster_id, 'task_overdue',
        'Date passed: "' || left(v_row.title, 60) || '"',
        'The agreed date has passed and the work is not sent yet. Message the worker, give more time, or cancel.',
        v_row.id);
      perform private.notify(a.worker_id, 'task_overdue',
        'You are late: "' || left(v_row.title, 60) || '"',
        'The agreed date has passed. Send the work, or message the customer about more time.',
        v_row.id)
        from public.assignments a
       where a.task_id = v_row.id and a.status in ('assigned', 'started');
    exception when others then
      raise warning 'run_overdue_tasks: could not notify for task %: %', v_row.id, sqlerrm;
    end;
  end loop;
  return v_n;
end;
$function$;

create or replace function private.notification_push_group(p_kind text)
returns text
language sql
immutable
set search_path to 'pg_temp'
as $fn$
  select case
    when p_kind in ('quote', 'invite_accepted', 'invite_declined', 'invite_ended', 'invites_ended', 'invites_expired',
                    'invite_lost', 'hunt_find', 'hunt_ask', 'hunt_accepted', 'hunt_declined', 'hunt_closed',
                    'offer_declined', 'offer_not_picked') then 'offers'
    when p_kind in ('message', 'question') then 'messages'
    when p_kind in ('started', 'submitted', 'revision', 'cancelled', 'reopened', 'auto_completed', 'hire_dropped',
                    'repeat_posted', 'task_shared', 'promotion_started', 'promotion_live', 'promotion_paused',
                    'promotion_ended', 'admin_promo_stopped', 'due_reminder', 'review_reminder', 'task_overdue') then 'updates'
    when p_kind in ('feedback', 'referral') then 'tips'
    when p_kind = 'task_alert' then 'task_alerts'
    else null
  end;
$fn$;
revoke all on function private.notification_push_group(text) from public, anon, authenticated;
