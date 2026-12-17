-- Undo 433 (contact checks): the board and question checks and flag_chat_message as 136, 140 and 314 left them.
-- Run by a person, in one transaction, only in an emergency. No data was changed by 433; reports that got a
-- "· Later: ..." note keep it.
begin;

create or replace function private.feedback_has_contact(p_text text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_text ~* '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}'
      or regexp_replace(p_text, '[ ().-]', '', 'g') ~ '(^|[^0-9])(\+?91|0)?[6-9][0-9]{9}([^0-9]|$)'
      or p_text ~ '[0-9]{10,}';
$$;
revoke all on function private.feedback_has_contact(text) from public, anon, authenticated;

create or replace function private.question_has_contact(p_text text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_text ~* '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}'
      or regexp_replace(p_text, '[ ().-]', '', 'g') ~ '(^|[^0-9])(\+?91|0)?[6-9][0-9]{9}([^0-9]|$)'
      or p_text ~ '[0-9]{10,}'
      or p_text ~* '(https?://|www\.|\m[a-z0-9-]+\.(com|in|net|org|io|me|co|app|link|ly)\M)';
$$;
revoke all on function private.question_has_contact(text) from public, anon, authenticated;

create or replace function public.flag_chat_message(p_message uuid, p_source text, p_reason text)
returns uuid
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_task   uuid;
  v_sender uuid;
  v_id     uuid;
  v_reason text := left(btrim(coalesce(p_reason, '')), 400);
begin
  perform private.assert_service_caller();
  if p_source not in ('rules', 'ai') or v_reason = '' then
    raise exception 'flag_chat_message: bad arguments' using errcode = '22023';
  end if;
  select m.task_id, m.sender_id into v_task, v_sender from public.messages m where m.id = p_message;
  if v_task is null then
    return null;
  end if;

  -- The AI's word on a message the rules filed goes on that report.
  if p_source = 'ai' then
    update public.reports r
       set reason = left(r.reason || ' · ' || v_reason, 500)
     where r.target_type = 'message' and r.target_id = p_message and r.source = 'rules' and r.status = 'open'
       and r.reason not like '%· AI%'
    returning r.id into v_id;
    if v_id is not null then
      return v_id;
    end if;
  end if;

  perform private.day_count_add('chat_flags', private.sms_today(), '');

  -- One open report per sender per task per day.
  if exists (
    select 1 from public.reports r join public.messages m on m.id = r.target_id
     where r.target_type = 'message' and r.source <> 'person' and r.status = 'open'
       and m.task_id = v_task and m.sender_id = v_sender and r.created_at > now() - interval '24 hours'
  ) then
    return null;
  end if;

  insert into public.reports (reporter_id, target_type, target_id, reason, status, source)
  values (null, 'message', p_message, v_reason, 'open', p_source)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.flag_chat_message(uuid, text, text) from public, anon, authenticated;
grant execute on function public.flag_chat_message(uuid, text, text) to service_role;

drop function if exists private.contact_flat(text);

commit;
