-- 433: two text checks, in the database as in the api (security recheck 17 Dec, T38 and T39).
--
--   T38  feedback_has_contact (the ideas board) and question_has_contact (task questions) knew only spaces, dots, dashes
--        and brackets between digits. "98765_43210", "98/76/54/32/10" and a number with a zero-width space in it passed.
--        Both now read the text through private.contact_flat: invisible characters out, dates out (12/10/2026, 2026/12/10),
--        then "_" and "/" count as separators like the others. The rule itself (a ten-digit mobile number) is unchanged.
--   T39  flag_chat_message dropped every later hit by the same sender in the same task for 24 hours while one report was
--        open. Now a hit on ANOTHER message is added to that open report ("· Later: ..."), so staff see all of it. A hit
--        on the same message, or a second AI note, still adds nothing. 314's function otherwise as it was.
--
-- Forward-only, safe to run twice, no data change. Undo: supabase/undo/433_contact_checks.down.sql.
-- Test: supabase/tests/contact_checks_433.test.sql.

-- The text with invisible characters and dates taken out, and every separator a person might put between digits removed.
create or replace function private.contact_flat(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(
    regexp_replace(
      regexp_replace(coalesce(p_text, ''), '[\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]', '', 'g'),
      '(?<![0-9/_])((0?[1-9]|[12][0-9]|3[01])[/_](0?[1-9]|1[0-2])[/_]((19|20)[0-9]{2}|[0-9]{2})|(19|20)[0-9]{2}[/_](0?[1-9]|1[0-2])[/_](0?[1-9]|[12][0-9]|3[01]))(?![0-9/_])',
      ' ', 'g'),
    '[ ()._/-]', '', 'g');
$$;
revoke all on function private.contact_flat(text) from public, anon, authenticated;

-- 136's board check, with 433's reading of the digits.
create or replace function private.feedback_has_contact(p_text text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_text ~* '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}'
      or private.contact_flat(p_text) ~ '(^|[^0-9])(\+?91|0)?[6-9][0-9]{9}([^0-9]|$)'
      or regexp_replace(coalesce(p_text, ''), '[\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]', '', 'g') ~ '[0-9]{10,}';
$$;
revoke all on function private.feedback_has_contact(text) from public, anon, authenticated;

-- 140's question check, the same.
create or replace function private.question_has_contact(p_text text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_text ~* '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}'
      or private.contact_flat(p_text) ~ '(^|[^0-9])(\+?91|0)?[6-9][0-9]{9}([^0-9]|$)'
      or regexp_replace(coalesce(p_text, ''), '[\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]', '', 'g') ~ '[0-9]{10,}'
      or p_text ~* '(https?://|www\.|\m[a-z0-9-]+\.(com|in|net|org|io|me|co|app|link|ly)\M)';
$$;
revoke all on function private.question_has_contact(text) from public, anon, authenticated;

-- 314's function, with the later hit added to the open report (433).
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

  -- One open report per sender per task per day. 433: a hit on another message of theirs is added to it, not dropped.
  select r.id into v_id
    from public.reports r join public.messages m on m.id = r.target_id
   where r.target_type = 'message' and r.source <> 'person' and r.status = 'open'
     and m.task_id = v_task and m.sender_id = v_sender and r.created_at > now() - interval '24 hours'
   order by r.created_at desc
   limit 1;
  if v_id is not null then
    update public.reports r
       set reason = left(r.reason || ' · Later: ' || v_reason, 500)
     where r.id = v_id and r.target_id <> p_message and position(v_reason in r.reason) = 0
    returning r.id into v_id;
    return v_id;
  end if;

  insert into public.reports (reporter_id, target_type, target_id, reason, status, source)
  values (null, 'message', p_message, v_reason, 'open', p_source)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.flag_chat_message(uuid, text, text) from public, anon, authenticated;
grant execute on function public.flag_chat_message(uuid, text, text) to service_role;
