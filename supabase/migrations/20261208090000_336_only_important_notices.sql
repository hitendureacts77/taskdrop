-- 336 -- Only the important notices (plan 1.38 E, owner 7 Dec 2026: "You are showing too many notifications").
--
-- 1. private.notification_important(kind) is the one list. A kind it leaves out is still written (history, and
--    other SQL reads those rows) but its owner can no longer read it, so it is in no bell list and in no count, on
--    old installed apps too, and it is never pushed. A kind nobody listed counts as important: a new money or
--    safety notice can not vanish because someone forgot this list.
-- 2. One task, one live notice: a newer notice about a task marks the older unread ones of that person and task
--    read (private.notice_closes says which). They stay under All. Never closed this way: reports of a problem,
--    money problems, support, warnings. New-work alerts: one unread at a time, emergencies apart.
-- 3. Two notices from one event keep one, and the receipt for something the person did themselves (cancelled
--    their own task, wrote to support) arrives already read. A notice that is already read is not pushed.
-- 4. In the bell but not on the phone: an offer declined, not picked or open again, and the second "money sent"
--    line after "approved your work".
-- 5. The same rules run once over the unread rows of today. Nothing is deleted.
--
-- Chat messages stay readable: the Messages icon counts those rows. The app leaves them out of the bell.
-- Safe to run twice. Replaces notification_push_group (331), push_allowed, push_notification and push_job_load
-- (322) and tell_offers_task_closed (327): the same bodies plus the lines marked 336.

-- ------------------------------------------------------------------ the list --

/** Is this kind of notice worth a person's attention? The only list; unknown kinds are. */
create or replace function private.notification_important(p_kind text)
returns boolean
language sql
immutable
set search_path to 'pg_temp'
as $fn$
  select coalesce(p_kind, '') not in (
    'review',                                                      -- "rated you"
    'feedback', 'referral',                                        -- ideas board, "joined with your code"
    'repeat_posted', 'offered_first',
    'promotion_live', 'promotion_paused', 'promotion_ended',       -- promotion money problems stay
    'invite_declined', 'invite_ended', 'invite_lost',              -- nothing to do; "no invites left" stays
    'hunt_closed', 'hunt_declined');
$fn$;
revoke all on function private.notification_important(text) from public;
-- The row rule below runs as the person asking. It only looks at a word.
grant execute on function private.notification_important(text) to anon, authenticated, service_role;

alter policy notifications_select_own on public.notifications
  using (user_id = (select auth.uid()) and private.notification_important(kind));

/** Does a new notice make an older unread one about the same task, to the same person, old news? */
create or replace function private.notice_closes(p_new text, p_old text)
returns boolean
language sql
immutable
set search_path to 'pg_temp'
as $fn$
  select case
    -- Hidden kinds close only the ask they end.
    when p_new in ('invite_ended', 'invite_lost') then p_old = 'task_invite'
    when p_new = 'hunt_closed' then p_old = 'hunt_ask'
    when p_new in ('message', 'question') then p_old = p_new
    -- Several offers or finds on one task count as one.
    when p_new in ('quote', 'hunt_find') then
      p_old in ('quote', 'hunt_find', 'reopened', 'date_passed', 'hire_expired', 'invites_ended', 'invites_expired')
    -- A refund can land days later, when the task is taking offers again.
    when p_new in ('money_refunded', 'wallet_refund') then p_old in ('cancelled', 'invites_ended', 'invites_expired')
    -- A new date does not add the missing UPI.
    when p_old = 'payee_needed' and p_new in ('picked', 'date_changed', 'more_time') then false
    when p_new in ('dispute', 'admin_cancelled', 'cancel_fine', 'invite_failed',
                   'hunt_ask', 'hunt_accepted', 'task_invite', 'picked', 'payee_needed', 'payee_ready', 'payee_waiting',
                   'auto_locked', 'funded', 'task_funded', 'payment_held', 'invite_accepted', 'invites_ended',
                   'invites_expired', 'hire_expired', 'hire_dropped', 'started', 'not_started', 'submitted', 'revision',
                   'review_reminder', 'due_reminder', 'task_overdue', 'date_passed', 'date_changed', 'more_time',
                   'released', 'money_released', 'auto_completed', 'cancelled', 'reopened',
                   'offer_declined', 'offer_not_picked', 'offer_open_again') then
      p_old in ('quote', 'hunt_find', 'task_alert', 'flash_drop', 'promoted_task', 'task_shared',
                'hunt_ask', 'hunt_accepted', 'task_invite', 'picked', 'payee_needed', 'payee_ready', 'payee_waiting',
                'auto_locked', 'funded', 'task_funded', 'payment_held', 'invite_accepted', 'invites_ended',
                'invites_expired', 'hire_expired', 'hire_dropped', 'started', 'not_started', 'submitted', 'revision',
                'review_reminder', 'due_reminder', 'task_overdue', 'date_passed', 'date_changed', 'more_time',
                'released', 'money_released', 'auto_completed', 'cancelled', 'reopened',
                'offer_declined', 'offer_not_picked', 'offer_open_again')
    else false
  end;
$fn$;
revoke all on function private.notice_closes(text, text) from public, anon, authenticated;

/** A "new work near you" alert that is not an emergency: one unread at a time. */
create or replace function private.notice_is_work_alert(p_kind text, p_title text)
returns boolean
language sql
immutable
set search_path to 'pg_temp'
as $fn$
  select p_kind in ('flash_drop', 'promoted_task') or (p_kind = 'task_alert' and p_title not like 'Emergency%');
$fn$;
revoke all on function private.notice_is_work_alert(text, text) from public, anon, authenticated;

-- ------------------------------------------------------------- what reaches the phone --

-- 331's groups, plus two (336): 'bell' is never pushed; 'near_you' stops when the person switched new-task alerts
-- off or paused them.
create or replace function private.notification_push_group(p_kind text)
returns text
language sql
immutable
set search_path to 'pg_temp'
as $fn$
  select case
    when p_kind in ('offer_declined', 'offer_not_picked', 'offer_open_again', 'money_released') then 'bell'
    when p_kind in ('flash_drop', 'promoted_task') then 'near_you'
    when p_kind in ('quote', 'invite_accepted', 'invite_declined', 'invite_ended', 'invites_ended', 'invites_expired',
                    'invite_lost', 'hunt_find', 'hunt_ask', 'hunt_accepted', 'hunt_declined', 'hunt_closed') then 'offers'
    when p_kind in ('message', 'question') then 'messages'
    when p_kind in ('started', 'submitted', 'revision', 'cancelled', 'reopened', 'auto_completed', 'hire_dropped',
                    'repeat_posted', 'task_shared', 'promotion_started', 'promotion_live', 'promotion_paused',
                    'promotion_ended', 'admin_promo_stopped', 'due_reminder', 'review_reminder', 'task_overdue',
                    'more_time', 'not_started', 'date_changed') then 'updates'
    when p_kind in ('feedback', 'referral') then 'tips'
    when p_kind = 'task_alert' then 'task_alerts'
    else null
  end;
$fn$;
revoke all on function private.notification_push_group(text) from public, anon, authenticated;

/** May a notification of this kind be pushed to this person's phone? It must be important AND allowed by them. */
create or replace function private.push_allowed(p_user uuid, p_kind text)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  v_group text := private.notification_push_group(p_kind);
  s public.notification_settings;
begin
  if not private.notification_important(p_kind) or v_group = 'bell' then return false; end if;  -- 336
  if v_group is null then return true; end if;
  if v_group = 'task_alerts' then return private.task_alerts_on_for(p_user); end if;
  select * into s from public.notification_settings where user_id = p_user;
  if not found then return v_group <> 'tips'; end if;
  return case v_group
    when 'offers'   then s.push_offers
    when 'messages' then s.push_messages
    when 'updates'  then s.push_updates
    when 'tips'     then s.push_tips
    when 'near_you' then s.alerts_on is distinct from false
                         and (s.alerts_paused_until is null or s.alerts_paused_until <= now())  -- 336
    else true
  end;
end;
$fn$;
revoke all on function private.push_allowed(uuid, text) from public, anon, authenticated;

create or replace function private.push_notification()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'extensions', 'private', 'pg_temp'
as $$
declare
  v_messages jsonb;
  v_plain text[];
begin
  if new.read_at is not null or not private.push_allowed(new.user_id, new.kind) then  -- 336: read already
    return new;
  end if;

  if private.push_via_inngest() then
    if new.kind = 'task_alert' then
      return new;
    end if;
    if exists (select 1 from public.push_tokens pt where pt.user_id = new.user_id) then
      perform private.emit_event('notification.created', jsonb_build_object(
        'notification_id', new.id,
        'user_id', new.user_id,
        'kind', new.kind));
    end if;
    return new;
  end if;

  v_plain := private.push_plain_line(new.kind);

  select jsonb_agg(jsonb_build_object(
           'to', pt.token,
           'title', coalesce(v_plain[1], new.title),
           'body', coalesce(v_plain[2], coalesce(new.body, '')),
           'sound', 'default',
           'priority', 'high',
           'channelId', 'default',
           'data', jsonb_build_object('notificationId', new.id, 'kind', new.kind, 'taskId', new.task_id)
         ))
    into v_messages
    from public.push_tokens pt
   where pt.user_id = new.user_id;

  if v_messages is null then
    return new;
  end if;

  perform net.http_post(
    url := 'https://exp.host/--/api/v2/push/send',
    body := v_messages,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Accept', 'application/json')
  );
  return new;
exception when others then
  return new;
end;
$$;
revoke all on function private.push_notification() from public;

create or replace function public.push_job_load(p_notification uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
begin
  perform private.assert_service_caller();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'to', pt.token,
             'title', n.title,
             'body', coalesce(n.body, ''),
             'sound', 'default',
             'priority', 'high',
             'channelId', 'default',
             'data', jsonb_build_object('notificationId', n.id, 'kind', n.kind, 'taskId', n.task_id)
           ) order by pt.token)
      from public.notifications n
      join public.push_tokens pt on pt.user_id = n.user_id
     where n.id = p_notification
       and private.push_allowed(n.user_id, n.kind)
       -- 336: read by now, or closed by a newer notice (which has its own push). Work alerts keep every push, and
       -- "approved your work" is closed by "money sent", which is bell only.
       and (n.read_at is null or n.kind in ('task_alert', 'flash_drop', 'promoted_task', 'released'))
       and not exists (select 1 from private.push_tickets k
                        where k.notification_id = n.id and k.token = pt.token)
  ), '[]'::jsonb);
end;
$fn$;

-- A worker whose offer was still waiting: the same as a declined offer (336: was kind "cancelled", pushed).
create or replace function private.tell_offers_task_closed()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_task text := private.label(new.title);
  v_cust text := private.who(new.poster_id, 'The customer');
  v_bid  record;
begin
  for v_bid in
    select distinct b.worker_id from public.bids b
     where b.task_id = new.id and not b.is_locked and b.worker_id <> new.poster_id
       -- Anyone once hired on it (walked off, or an unpaid hire the customer dropped) is not "waiting on an
       -- offer": the walk-off rules (W2) keep them out of this task's notices, and they had their own notice.
       and not exists (select 1 from public.assignments a where a.task_id = new.id and a.worker_id = b.worker_id)
  loop
    perform private.notify(v_bid.worker_id, 'offer_declined', v_cust || ' closed a task you offered on',
      v_task || ' was closed before anyone was picked. You can offer on other tasks.', new.id);
  end loop;
  return new;
exception when others then
  -- Wording must never block a task from closing.
  return new;
end;
$$;

-- ------------------------------------------------------------- one task, one live notice --

create or replace function private.notification_one_live()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
begin
  -- A receipt for what the person just did themselves.
  if new.kind in ('cancelled', 'support') and new.user_id = auth.uid() then
    new.read_at := coalesce(new.read_at, now());
  end if;

  if private.notice_is_work_alert(new.kind, new.title) then
    if new.kind <> 'task_alert' and not private.push_allowed(new.user_id, new.kind) then
      new.read_at := coalesce(new.read_at, now());
      return new;
    end if;
    -- skip locked, here and below: marking old news read never waits for another transaction.
    update public.notifications set read_at = now()
     where id in (select o.id from public.notifications o
                   where o.user_id = new.user_id and o.read_at is null and o.created_at <= new.created_at
                     and private.notice_is_work_alert(o.kind, o.title)
                   for update skip locked);
  elsif new.task_id is not null then
    -- The same event already wrote the fuller notice ("cancelled after you started, you get ...").
    if exists (select 1 from public.notifications o
                where o.user_id = new.user_id and o.task_id = new.task_id and o.created_at = new.created_at
                  and private.notice_closes(o.kind, new.kind) and not private.notice_closes(new.kind, o.kind)) then
      new.read_at := coalesce(new.read_at, now());
    end if;
    update public.notifications set read_at = now()
     where id in (select o.id from public.notifications o
                   where o.user_id = new.user_id and o.task_id = new.task_id and o.read_at is null
                     and o.created_at <= new.created_at
                     and (private.notice_closes(new.kind, o.kind)
                          or (o.kind = new.kind and o.created_at = new.created_at))
                   for update skip locked);
  end if;
  return new;
exception when others then
  return new;  -- tidying the bell must never lose the notice
end;
$$;
revoke all on function private.notification_one_live() from public, anon, authenticated;

drop trigger if exists notifications_one_live on public.notifications;
create trigger notifications_one_live
  before insert on public.notifications
  for each row execute function private.notification_one_live();

-- ------------------------------------------------------------- today's unread rows, once --

update public.notifications o
   set read_at = now()
 where o.read_at is null
   and (not private.notification_important(o.kind)
        or (o.kind = 'support' and o.title like 'We got your message%')
        or (o.kind = 'cancelled'
            and exists (select 1 from public.tasks t where t.id = o.task_id and t.poster_id = o.user_id))
        or (private.notice_is_work_alert(o.kind, o.title)
            and exists (select 1 from public.notifications n
                         where n.user_id = o.user_id and (n.created_at, n.id) > (o.created_at, o.id)
                           and private.notice_is_work_alert(n.kind, n.title)))
        or exists (select 1 from public.notifications n
                    where n.task_id = o.task_id and n.user_id = o.user_id and n.id <> o.id
                      and private.notice_closes(n.kind, o.kind)
                      and (n.created_at > o.created_at
                           or (n.created_at = o.created_at
                               and (n.id > o.id or not private.notice_closes(o.kind, n.kind))))));
