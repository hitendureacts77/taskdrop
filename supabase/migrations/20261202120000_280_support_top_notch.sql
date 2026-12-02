-- 280: top-notch customer support, server side (build prompt 2 Dec 2026, Piece S; owner: "My customer support should
-- be top notch").
--
-- Help requests (048) gain what a real support desk needs:
--   * support_tickets: a short number people can quote ("#1042"), the task the request is about, a priority set from
--     the topic (safety -> urgent, payment -> high), the staff member it is assigned to, when staff first answered,
--     when it was resolved, how often it was reopened, and the person's rating (1-5 stars and a short note).
--   * support_messages: staff-only internal notes (internal = true) and up to 3 photos per message.
--   * The row rule on support_messages now hides internal notes from everyone but staff. The api filters them too.
--   * open_support_ticket / reply_support_ticket take optional extras (task, photos). The older argument lists stay
--     as small wrappers, so apps and the admin panel that do not send them keep working unchanged.
--   * New for the person: reopen_support_ticket (14 days after it was resolved) and rate_support_ticket (once).
--   * New for staff (Admin, Support, Sales, the same people area as the reply path): assign_support_ticket,
--     set_support_priority, add_support_note. Like reply/resolve, the admin panel's server action writes the audit
--     event (no double rows). Saved replies already exist (270) and are left as they are.
--   * A photo on a non-internal message of a request can be opened by the person who owns the request
--     (can_read_task_media gains one branch per kind of reference); staff already open every file.
--
-- No new tables, no schedules. Only adds: columns, a trigger, functions; the select policy on support_messages is
-- dropped and made again with the internal-note rule. Forward-only (scripts/deploy-migrations.mjs).

-- ------------------------------------------------------------ columns ------

alter table public.support_tickets
  add column if not exists number bigint generated always as identity (start with 1001),
  add column if not exists task_id uuid references public.tasks (id) on delete set null,
  add column if not exists priority text not null default 'normal',
  add column if not exists assignee_id uuid references auth.users (id) on delete set null,
  add column if not exists first_response_at timestamptz,
  add column if not exists resolved_at timestamptz,
  add column if not exists reopened_count integer not null default 0,
  add column if not exists rating smallint,
  add column if not exists rating_note text,
  add column if not exists rated_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'support_tickets_number_key') then
    alter table public.support_tickets add constraint support_tickets_number_key unique (number);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'support_tickets_priority_check') then
    alter table public.support_tickets add constraint support_tickets_priority_check
      check (priority in ('normal', 'high', 'urgent'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'support_tickets_rating_check') then
    alter table public.support_tickets add constraint support_tickets_rating_check
      check (rating is null or rating between 1 and 5);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'support_tickets_rating_note_length') then
    alter table public.support_tickets add constraint support_tickets_rating_note_length
      check (rating_note is null or char_length(rating_note) <= 500);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'support_tickets_reopened_count_check') then
    alter table public.support_tickets add constraint support_tickets_reopened_count_check check (reopened_count >= 0);
  end if;
end
$$;

alter table public.support_messages
  add column if not exists internal boolean not null default false,
  add column if not exists attachments text[] not null default '{}';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'support_messages_attachments_max') then
    alter table public.support_messages add constraint support_messages_attachments_max
      check (cardinality(attachments) <= 3);
  end if;
  -- A note is staff writing to staff; a person's own message is never one.
  if not exists (select 1 from pg_constraint where conname = 'support_messages_internal_is_staff') then
    alter table public.support_messages add constraint support_messages_internal_is_staff
      check (not internal or from_staff);
  end if;
end
$$;

create index if not exists support_tickets_task_idx on public.support_tickets (task_id) where task_id is not null;
create index if not exists support_tickets_assignee_idx on public.support_tickets (assignee_id) where assignee_id is not null;
create index if not exists support_tickets_queue_idx on public.support_tickets (status, priority, updated_at);
-- can_read_task_media asks "is this file on a message of a request this person owns?"
create index if not exists support_messages_attachments_idx
  on public.support_messages using gin (attachments) where cardinality(attachments) > 0;

comment on column public.support_tickets.number is 'Short number people quote, shown as "#1042" (280).';
comment on column public.support_tickets.task_id is 'The task the request is about; only its poster or hired worker can link it (280).';
comment on column public.support_tickets.priority is 'normal | high | urgent. Set from the topic when opened (safety urgent, payment high); staff can change it (280).';
comment on column public.support_tickets.assignee_id is 'The staff member handling it (280). Set by assign_support_ticket.';
comment on column public.support_tickets.first_response_at is 'When staff first replied (280). Internal notes do not count.';
comment on column public.support_tickets.resolved_at is 'When it was last marked resolved (280). Reopen is allowed for 14 days after.';
comment on column public.support_tickets.rating is '1-5 stars from the person, once, after it is resolved (280).';
comment on column public.support_messages.internal is 'Staff-only note (280). Never shown to the person: row rule + api filter.';
comment on column public.support_messages.attachments is 'Up to 3 photos: "media:<id>" refs or files in the sender''s own task-media folder (280).';

-- Backfill, so the queue, the numbers and the reopen window make sense for requests that already exist.
update public.support_tickets
   set priority = case category when 'safety' then 'urgent' when 'payment' then 'high' else 'normal' end
 where status <> 'resolved' and priority = 'normal' and category in ('safety', 'payment');
update public.support_tickets
   set resolved_at = updated_at
 where status = 'resolved' and resolved_at is null;
update public.support_tickets t
   set first_response_at = f.first_at
  from (select m.ticket_id, min(m.created_at) as first_at
          from public.support_messages m
         where m.from_staff
         group by m.ticket_id) f
 where f.ticket_id = t.id and t.first_response_at is null;

-- ------------------------------------------------------ resolved stamp ------

-- Every way a request becomes resolved (the person, staff, a bulk action) stamps resolved_at.
create or replace function private.support_ticket_stamp_resolved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'resolved' and old.status is distinct from 'resolved' then
    new.resolved_at := now();
  end if;
  return new;
end;
$$;
revoke all on function private.support_ticket_stamp_resolved() from public, anon, authenticated;

drop trigger if exists support_tickets_stamp_resolved on public.support_tickets;
create trigger support_tickets_stamp_resolved
  before update of status on public.support_tickets
  for each row execute function private.support_ticket_stamp_resolved();

-- --------------------------------------------------------- row rules ------

-- Staff read every message; the person who owns the request reads its messages EXCEPT internal notes.
drop policy if exists support_messages_select on public.support_messages;
create policy support_messages_select on public.support_messages
  for select using (
    (select private.is_admin())
    or (
      not internal
      and exists (
        select 1 from public.support_tickets t
         where t.id = ticket_id and t.user_id = (select auth.uid()))));

-- ------------------------------------------------------------ photos ------

-- The photos a person may put on a support message, as they will be stored. Raises a plain-language error otherwise.
-- Only the caller's own files: a finished "media:<id>" picture, or an image in their own folder of the task-media
-- bucket (staging stores pictures there).
create or replace function private.support_clean_attachments(p_refs text[], p_owner uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_max_photo constant bigint := 2 * 1048576;  -- 2 MB; the app makes every photo smaller first
  v_out   text[] := '{}';
  v_ref   text;
  v_bytes bigint;
  v_mime  text;
begin
  if p_refs is null or cardinality(p_refs) = 0 then return '{}'; end if;
  if cardinality(p_refs) > 3 then
    raise exception 'You can add up to 3 photos' using errcode = 'P0001';
  end if;
  if p_owner is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;

  foreach v_ref in array p_refs loop
    if v_ref is null or char_length(v_ref) > 300 then
      raise exception 'Those photos could not be read' using errcode = '22023';
    end if;
    if v_ref ~* '^media:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_ref := lower(v_ref);
      perform 1
         from public.media m
        where m.id = substring(v_ref from 7)::uuid
          and m.owner = p_owner
          and m.kind = 'image'
          and m.status = 'attached';
      if not found then
        raise exception 'One of the photos is still uploading or was removed. Please add it again' using errcode = 'P0001';
      end if;
    else
      if v_ref not like p_owner::text || '/%' or position('..' in v_ref) > 0 then
        raise exception 'Those photos could not be read' using errcode = '22023';
      end if;
      select (o.metadata ->> 'size')::bigint, lower(o.metadata ->> 'mimetype')
        into v_bytes, v_mime
        from storage.objects o
       where o.bucket_id = 'task-media' and o.name = v_ref;
      if not found or v_bytes is null then
        raise exception 'One of the photos is still uploading or was removed. Please add it again' using errcode = 'P0001';
      end if;
      if v_mime is null or v_mime not in ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif') then
        raise exception 'Only photos can be added here' using errcode = 'P0001';
      end if;
      if v_bytes > v_max_photo then
        raise exception 'Each photo can be up to 2 MB' using errcode = 'P0001';
      end if;
    end if;
    if v_ref = any (v_out) then
      raise exception 'That photo is added twice' using errcode = 'P0001';
    end if;
    v_out := v_out || v_ref;
  end loop;
  return v_out;
end;
$$;
revoke all on function private.support_clean_attachments(text[], uuid) from public, anon, authenticated;

-- 206's rule, plus: a photo on a support message that is not an internal note, sent by the file's owner, on a request
-- the reader owns (staff already read every file: the is_admin branch, or the service key in the admin site).
create or replace function private.can_read_task_media(p_name text, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_name like 'media:%' then
      exists (
        select 1 from public.media m
         where 'media:' || m.id::text = p_name
           and (
             (m.owner = p_uid and m.status in ('pending', 'attached'))
             or (m.status <> 'deleted' and private.is_admin())
             or (
               m.status = 'attached'
               and (
                 exists (select 1 from public.profiles p where p.avatar_url = p_name and p.id = m.owner)
                 or exists (
                   select 1 from public.tasks t
                    where t.media_path = p_name
                      and t.poster_id = m.owner
                      and ( t.status = 'OPEN'
                            or t.poster_id = p_uid
                            or private.user_bid_on_task(t.id, p_uid)
                            or private.user_assigned_task(t.id, p_uid) )
                 )
                 or exists (
                   select 1 from public.task_proofs tp
                     join public.tasks t on t.id = tp.task_id
                    where tp.files @> jsonb_build_array(jsonb_build_object('path', p_name))
                      and tp.worker_id = m.owner
                      and ( tp.worker_id = p_uid or t.poster_id = p_uid )
                 )
                 or exists (
                   select 1 from public.task_proofs tp
                     join public.tasks t on t.id = tp.task_id
                     join public.profiles w on w.id = tp.worker_id and w.deleted_at is null
                    where t.photos_public and t.status in ('COMPLETED', 'AUTO_COMPLETED')
                      and tp.worker_id = m.owner
                      and not private.task_is_hidden(t.id)
                      and ( tp.files @> jsonb_build_array(jsonb_build_object('path', p_name, 'label', 'before'))
                            or tp.files @> jsonb_build_array(jsonb_build_object('path', p_name, 'label', 'after')) )
                 )
                 or exists (
                   select 1 from public.messages ms
                    where left(ms.body, 60) = left('::media::' || p_name, 60)
                      and ms.body = '::media::' || p_name
                      and ms.sender_id = m.owner
                      and private.can_use_task_thread(ms.task_id, p_uid)
                 )
                 or (
                   p_uid is not null
                   and exists (
                     select 1 from public.feedback_posts fp
                      where fp.attachments @> jsonb_build_array(jsonb_build_object('path', p_name))
                        and fp.author_id = m.owner
                        and fp.hidden_at is null
                   )
                 )
                 or (
                   p_uid is not null
                   and exists (
                     select 1 from public.support_messages sm
                       join public.support_tickets st on st.id = sm.ticket_id
                      where sm.attachments @> array[p_name]
                        and cardinality(sm.attachments) > 0
                        and sm.sender_id = m.owner
                        and not sm.internal
                        and st.user_id = p_uid
                   )
                 )
               )
             )
           )
      )
    else
      -- A plain path is only ever shared from its owner's own folder.
      position('..' in p_name) = 0
      and (
        exists (select 1 from public.profiles p
                 where p.avatar_url = p_name and p_name like p.id::text || '/%')
        or exists (
          select 1 from public.tasks t
           where t.media_path = p_name
             and p_name like t.poster_id::text || '/%'
             and ( t.status = 'OPEN'
                   or t.poster_id = p_uid
                   or private.is_admin()
                   or private.user_bid_on_task(t.id, p_uid)
                   or private.user_assigned_task(t.id, p_uid) )
        )
        or exists (
          select 1 from public.task_proofs tp
            join public.tasks t on t.id = tp.task_id
           where tp.files @> jsonb_build_array(jsonb_build_object('path', p_name))
             and p_name like tp.worker_id::text || '/%'
             and ( tp.worker_id = p_uid or t.poster_id = p_uid or private.is_admin() )
        )
        or exists (
          select 1 from public.task_proofs tp
            join public.tasks t on t.id = tp.task_id
            join public.profiles w on w.id = tp.worker_id and w.deleted_at is null
           where t.photos_public and t.status in ('COMPLETED', 'AUTO_COMPLETED')
             and p_name like tp.worker_id::text || '/%'
             and not private.task_is_hidden(t.id)
             and ( tp.files @> jsonb_build_array(jsonb_build_object('path', p_name, 'label', 'before'))
                   or tp.files @> jsonb_build_array(jsonb_build_object('path', p_name, 'label', 'after')) )
        )
        or exists (
          select 1 from public.messages ms
           where left(ms.body, 60) = left('::media::' || p_name, 60)
             and ms.body = '::media::' || p_name
             and p_name like ms.sender_id::text || '/%'
             and private.can_use_task_thread(ms.task_id, p_uid)
        )
        or (
          p_uid is not null
          and exists (
            select 1 from public.feedback_posts fp
             where fp.attachments @> jsonb_build_array(jsonb_build_object('path', p_name))
               and p_name like fp.author_id::text || '/%'
               and fp.hidden_at is null
          )
        )
        or (
          p_uid is not null
          and exists (
            select 1 from public.support_messages sm
              join public.support_tickets st on st.id = sm.ticket_id
             where sm.attachments @> array[p_name]
               and cardinality(sm.attachments) > 0
               and p_name like sm.sender_id::text || '/%'
               and ( (not sm.internal and st.user_id = p_uid) or private.is_admin() )
          )
        )
      )
  end;
$$;
revoke all on function private.can_read_task_media(text, uuid) from public, anon;
grant execute on function private.can_read_task_media(text, uuid) to authenticated;

-- ------------------------------------------------- opening a request ------

-- The older three-argument form (apps before 280): the five-argument form with no task and no photos. Written first,
-- as a security-invoker wrapper, so the newest definition in the migrations is the one that holds every refusal
-- (scripts/check-lost-refusals.mjs), as 206 did for feedback_board_post.
create or replace function public.open_support_ticket(p_category text, p_body text, p_page text default null)
returns public.support_tickets
language plpgsql
security invoker
set search_path = 'public', 'pg_temp'
as $fn$
begin
  return public.open_support_ticket(p_category, p_body, p_page, null::uuid, '{}'::text[]);
end;
$fn$;
revoke all on function public.open_support_ticket(text, text, text) from public, anon;
grant execute on function public.open_support_ticket(text, text, text) to authenticated;

-- No defaults on purpose: a call naming only the first three arguments must match the wrapper above, never both.
create or replace function public.open_support_ticket(
  p_category text, p_body text, p_page text, p_task_id uuid, p_attachments text[]
) returns public.support_tickets
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_me     uuid := auth.uid();
  v_body   text := btrim(coalesce(p_body, ''));
  v_files  text[];
  v_ticket public.support_tickets;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;
  if char_length(v_body) < 5 then
    raise exception 'Tell us a little more about what happened';
  end if;
  -- A flood guard, not a quota: nobody needs more than five new threads an hour.
  if (select count(*) from public.support_tickets
       where user_id = v_me and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'You have opened several requests just now. We will reply to those first.';
  end if;
  -- Only a task the caller posted or was hired on. The same words whether it exists or not.
  if p_task_id is not null and not exists (
       select 1 from public.tasks t
        where t.id = p_task_id
          and (t.poster_id = v_me or private.user_assigned_task(t.id, v_me))) then
    raise exception 'You can only ask about a task you posted or were hired for';
  end if;
  v_files := private.support_clean_attachments(p_attachments, v_me);

  insert into public.support_tickets (user_id, category, subject, page, task_id, priority)
  values (v_me, p_category, left(regexp_replace(v_body, '\s+', ' ', 'g'), 80), left(p_page, 80), p_task_id,
          case p_category when 'safety' then 'urgent' when 'payment' then 'high' else 'normal' end)
  returning * into v_ticket;

  insert into public.support_messages (ticket_id, sender_id, from_staff, body, attachments)
  values (v_ticket.id, v_me, false, left(v_body, 4000), v_files);

  -- The receipt: they know it arrived, its number, and when to expect an answer.
  perform private.notify(v_me, 'support', format('We got your message (#%s)', v_ticket.number),
    'We reply within 24 hours.', null, v_ticket.id);

  return v_ticket;
end;
$fn$;
revoke all on function public.open_support_ticket(text, text, text, uuid, text[]) from public, anon;
grant execute on function public.open_support_ticket(text, text, text, uuid, text[]) to authenticated;

-- ---------------------------------------------------------- replying ------

-- The older two-argument form (apps and the admin panel before 280): no photos.
create or replace function public.reply_support_ticket(p_ticket_id uuid, p_body text)
returns public.support_messages
language plpgsql
security invoker
set search_path = 'public', 'pg_temp'
as $fn$
begin
  return public.reply_support_ticket(p_ticket_id, p_body, '{}'::text[]);
end;
$fn$;
revoke all on function public.reply_support_ticket(uuid, text) from public, anon;
grant execute on function public.reply_support_ticket(uuid, text) to authenticated;

create or replace function public.reply_support_ticket(p_ticket_id uuid, p_body text, p_attachments text[])
returns public.support_messages
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_me     uuid := auth.uid();
  v_ticket public.support_tickets;
  v_staff  boolean := private.is_admin();
  v_msg    public.support_messages;
  v_body   text := btrim(coalesce(p_body, ''));
  v_files  text[];
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;
  if v_body = '' then
    raise exception 'Write a reply first';
  end if;
  select * into v_ticket from public.support_tickets where id = p_ticket_id for update;
  if not found or (v_ticket.user_id <> v_me and not v_staff) then
    raise exception 'That conversation does not exist';
  end if;

  -- An admin writing on their own ticket is a customer there, not staff.
  v_staff := v_staff and v_ticket.user_id <> v_me;

  -- A closed request is reopened on purpose (reopen_support_ticket: 14 days, counted), not by writing on it.
  if not v_staff and v_ticket.status = 'resolved' then
    raise exception 'This request is closed. Reopen it to write again.';
  end if;
  v_files := private.support_clean_attachments(p_attachments, v_me);

  insert into public.support_messages (ticket_id, sender_id, from_staff, body, attachments)
  values (v_ticket.id, v_me, v_staff, left(v_body, 4000), v_files)
  returning * into v_msg;

  update public.support_tickets
     set status = case when v_staff then 'answered' else 'waiting' end,
         updated_at = now(),
         first_response_at = case when v_staff then coalesce(first_response_at, now()) else first_response_at end
   where id = v_ticket.id;

  if v_staff then
    perform private.notify(v_ticket.user_id, 'support', 'Support replied',
      left(v_body, 120), null, v_ticket.id);
  end if;
  return v_msg;
end;
$fn$;
revoke all on function public.reply_support_ticket(uuid, text, text[]) from public, anon;
grant execute on function public.reply_support_ticket(uuid, text, text[]) to authenticated;

-- ---------------------------------------------- closed: ask for a rating ------

-- 128's wording, now asking how we did (the app shows the rating card on a resolved request).
create or replace function private.notify_ticket_resolved()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'resolved' and old.status is distinct from 'resolved'
     and auth.uid() is distinct from new.user_id then   -- not when they closed it themselves
    perform private.notify(new.user_id, 'support', 'Your help request is closed',
      'Tell us how we did: open it to rate our help. Still stuck? You can reopen it for 14 days.', null, new.id);
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------- the person's side ------

-- Reopen a resolved request within 14 days of it being resolved. Staff are alerted as for a new request.
create or replace function public.reopen_support_ticket(p_ticket uuid)
returns public.support_tickets
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_me     uuid := auth.uid();
  v_ticket public.support_tickets;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;
  select * into v_ticket from public.support_tickets where id = p_ticket and user_id = v_me for update;
  if not found then
    raise exception 'That conversation does not exist';
  end if;
  if v_ticket.status <> 'resolved' then
    raise exception 'That request is still open';
  end if;
  if v_ticket.resolved_at is null or v_ticket.resolved_at < now() - interval '14 days' then
    raise exception 'This request was closed more than 14 days ago. Please send us a new message.';
  end if;
  -- Reopen and close (the person may close their own) cannot be used to ring the team's alerts over and over.
  if v_ticket.reopened_count >= 5 then
    raise exception 'You have reopened this request several times. Please send us a new message.';
  end if;

  update public.support_tickets
     set status = 'waiting', reopened_count = reopened_count + 1, updated_at = now()
   where id = v_ticket.id
   returning * into v_ticket;

  -- The same alerts a new request raises (089 staff_alert_support, 192 evt_support), marked as a reopen.
  begin
    perform private.notify_staff('people', 'Help request reopened',
      format('#%s %s. Open the admin panel to reply.', v_ticket.number,
             left(coalesce(nullif(v_ticket.subject, ''), 'Someone needs help'), 80)),
      v_me);
    perform private.emit_event('support.opened', jsonb_build_object(
      'ticket_id', v_ticket.id,
      'user_id', v_ticket.user_id,
      'category', v_ticket.category,
      'reopened', true));
  exception when others then
    null;  -- an alert that fails never undoes the reopen
  end;
  return v_ticket;
end;
$fn$;
revoke all on function public.reopen_support_ticket(uuid) from public, anon;
grant execute on function public.reopen_support_ticket(uuid) to authenticated;

-- Rate a resolved request, once: 1-5 stars and an optional short note.
create or replace function public.rate_support_ticket(p_ticket uuid, p_rating integer, p_note text default null)
returns public.support_tickets
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_me     uuid := auth.uid();
  v_note   text := nullif(btrim(coalesce(p_note, '')), '');
  v_ticket public.support_tickets;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;
  if p_rating is null or p_rating not between 1 and 5 then
    raise exception 'Pick 1 to 5 stars';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'Keep the note under 500 characters';
  end if;
  select * into v_ticket from public.support_tickets where id = p_ticket and user_id = v_me for update;
  if not found then
    raise exception 'That conversation does not exist';
  end if;
  if v_ticket.status <> 'resolved' then
    raise exception 'You can rate a request once it is resolved';
  end if;
  if v_ticket.rated_at is not null then
    raise exception 'You already rated this request';
  end if;

  update public.support_tickets
     set rating = p_rating, rating_note = v_note, rated_at = now()
   where id = v_ticket.id
   returning * into v_ticket;
  return v_ticket;
end;
$fn$;
revoke all on function public.rate_support_ticket(uuid, integer, text) from public, anon;
grant execute on function public.rate_support_ticket(uuid, integer, text) to authenticated;

-- ---------------------------------------------------------- staff side ------
-- People area only (Admin, Support, Sales): private.require_people_staff() (093), as 270 and 272. Like the reply and
-- resolve path, these write no audit row themselves: the admin panel's server action records the audit event.

-- Assign a request to a staff member; no one named means "me".
create or replace function public.assign_support_ticket(p_ticket uuid, p_assignee uuid default null)
returns public.support_tickets
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_who    uuid := coalesce(p_assignee, auth.uid());
  v_ticket public.support_tickets;
begin
  perform private.require_people_staff();
  if not coalesce(private.staff_can(v_who, 'people'), false) then
    raise exception 'That person is not on the support team';
  end if;
  update public.support_tickets set assignee_id = v_who where id = p_ticket returning * into v_ticket;
  if not found then
    raise exception 'That help request does not exist';
  end if;
  return v_ticket;
end;
$fn$;
revoke all on function public.assign_support_ticket(uuid, uuid) from public, anon;
grant execute on function public.assign_support_ticket(uuid, uuid) to authenticated;

create or replace function public.set_support_priority(p_ticket uuid, p_priority text)
returns public.support_tickets
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare v_ticket public.support_tickets;
begin
  perform private.require_people_staff();
  if p_priority is null or p_priority not in ('normal', 'high', 'urgent') then
    raise exception 'Choose normal, high or urgent';
  end if;
  update public.support_tickets set priority = p_priority where id = p_ticket returning * into v_ticket;
  if not found then
    raise exception 'That help request does not exist';
  end if;
  return v_ticket;
end;
$fn$;
revoke all on function public.set_support_priority(uuid, text) from public, anon;
grant execute on function public.set_support_priority(uuid, text) to authenticated;

-- A note only staff see. The person is not notified and the request keeps its status and place in the queue.
create or replace function public.add_support_note(p_ticket uuid, p_body text)
returns public.support_messages
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_body text := btrim(coalesce(p_body, ''));
  v_msg  public.support_messages;
begin
  perform private.require_people_staff();
  if v_body = '' then
    raise exception 'Write the note first';
  end if;
  if char_length(v_body) > 4000 then
    raise exception 'Keep the note under 4,000 characters';
  end if;
  if not exists (select 1 from public.support_tickets where id = p_ticket) then
    raise exception 'That help request does not exist';
  end if;
  insert into public.support_messages (ticket_id, sender_id, from_staff, internal, body)
  values (p_ticket, auth.uid(), true, true, v_body)
  returning * into v_msg;
  return v_msg;
end;
$fn$;
revoke all on function public.add_support_note(uuid, text) from public, anon;
grant execute on function public.add_support_note(uuid, text) to authenticated;

-- 272's undo, now ignoring internal notes when it decides whether staff wrote last.
create or replace function public.admin_reopen_support_ticket(p_ticket uuid)
returns void
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_status text;
  v_staff  boolean;
  v_at     timestamptz;
begin
  perform private.require_people_staff();
  select t.status into v_status from public.support_tickets t where t.id = p_ticket for update;
  if v_status is distinct from 'resolved' then raise exception 'That help request is not resolved'; end if;
  select m.from_staff, m.created_at into v_staff, v_at
    from public.support_messages m
   where m.ticket_id = p_ticket and not m.internal
   order by m.created_at desc, m.id desc
   limit 1;
  update public.support_tickets
     set status = case when coalesce(v_staff, false) then 'answered' else 'waiting' end,
         updated_at = coalesce(v_at, now())
   where id = p_ticket;
  perform public.admin_log_event('support.reopen', p_ticket::text, 'Put a resolved help request back');
end;
$fn$;
revoke all on function public.admin_reopen_support_ticket(uuid) from public, anon;
grant execute on function public.admin_reopen_support_ticket(uuid) to authenticated;
