-- 314: payment-dodge check in chat (plan F.19) and the morning brief (plan F.20), owner 3 Dec 2026:
-- "handle it in code first, then also implement this AI detection as an extra layer".
--
-- A. Chat check. The code rules (supabase/functions/_shared/offPlatform.ts, the same rules in the app) catch a message
--    that asks to pay or deal outside TaskDrop; the api files it here as a report for staff, with no person as the
--    reporter (source 'rules'). The AI then gives a second opinion: it agrees or doubts on what the rules caught
--    (written on the same report), and it may catch one the rules missed (source 'ai'). Nobody is blocked; the app
--    warns the sender and shows a note to the other person.
-- B. Morning brief. The daily digest (pg_cron 'daily-digest', 09:00 India time) gains the numbers that need a look
--    (paid tasks not started, overdue tasks, chat flags, failed jobs, a signup jump) and a "Needs a look" list made by
--    rules. An Inngest job then asks the AI for a short note on those numbers, stored on the same alert.
-- C. One counter for both AI checks, take_ai_check(kind): the F.18 rules (free allowance only, the admin switch, the
--    shared day total ai_total) plus each kind's own daily cap, so the checks can never use up the posting helper's
--    allowance.
--
-- No new table (docs/DB_TIDY_PLAN.md): reports, settings, private.day_counts and admin_alerts are reused. Additive,
-- except that reports.reporter_id may now be empty, only for the rows the checks file (a constraint keeps it so).

-- ============================================================================================
-- A1. Reports that the checks file
-- ============================================================================================

alter table public.reports add column if not exists source text not null default 'person';
alter table public.reports drop constraint if exists reports_source_check;
alter table public.reports add constraint reports_source_check check (source in ('person', 'rules', 'ai'));
alter table public.reports alter column reporter_id drop not null;
alter table public.reports drop constraint if exists reports_reporter_matches_source;
alter table public.reports add constraint reports_reporter_matches_source
  check ((source = 'person') = (reporter_id is not null));
create index if not exists reports_auto_open_idx on public.reports (target_id) where source <> 'person' and status = 'open';

comment on column public.reports.source is
  'Who filed it: person (reporter_id), rules (the chat payment-dodge rules) or ai (the AI check). Migration 314.';

-- ============================================================================================
-- C. Switches, caps and counters
-- ============================================================================================

insert into public.settings (key, value) values
  ('ai_chat_check_on',  'true'::jsonb),
  ('ai_chat_daily_cap', '200'::jsonb),
  ('ai_brief_on',       'true'::jsonb)
on conflict (key) do nothing;

alter table private.day_counts drop constraint if exists day_counts_name_check;
alter table private.day_counts add constraint day_counts_name_check
  check (name in ('sms_sent', 'sms_verified', 'sms_refused', 'sms_phone',
                  'places_total', 'places_user', 'places_backup',
                  'ai_total', 'ai_user', 'ai_refused', 'ai_blocked',
                  'ai_chat', 'ai_brief', 'chat_flags'));

-- Counting one AI check. Answers { result }: 'ok', 'off' (the main switch or this kind's switch), 'kind_cap' (this
-- kind has had today's share) or 'total_cap' (today's free allowance is used up). Only 'ok' may be followed by a call.
create or replace function public.take_ai_check(p_kind text, p_user uuid default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_today   date := private.sms_today();
  v_cap     integer := private.ai_total_cap();
  v_switch  text;
  v_counter text;
  v_kind_cap integer;
  v_on      boolean;
  v_kind_on boolean;
  v_kind_n  integer;
  v_total_n integer;
begin
  perform private.assert_service_caller();
  if p_kind = 'chat' then
    v_switch := 'ai_chat_check_on'; v_counter := 'ai_chat';
    v_kind_cap := least(greatest(floor(private.cap_setting('ai_chat_daily_cap', 200))::integer, 0), 100000);
  elsif p_kind = 'brief' then
    v_switch := 'ai_brief_on'; v_counter := 'ai_brief'; v_kind_cap := 3;
  else
    raise exception 'take_ai_check: unknown kind' using errcode = '22023';
  end if;

  -- On only when both rows say exactly true: an unknown state must not spend.
  select s.value = 'true'::jsonb into v_on from public.settings s where s.key = 'ai_helper_on';
  select s.value = 'true'::jsonb into v_kind_on from public.settings s where s.key = v_switch;
  if not coalesce(v_on, false) or not coalesce(v_kind_on, false) then
    return jsonb_build_object('result', 'off');
  end if;

  -- One person's messages get at most 20 AI looks a day, so a spammer cannot blind the check for everyone.
  -- (The rules still look at every message.) Their row is the same counter keyed by their id.
  if p_user is not null and private.day_count_take(v_counter, v_today, p_user::text, 20) is null then
    return jsonb_build_object('result', 'kind_cap');
  end if;

  v_kind_n := private.day_count_take(v_counter, v_today, '', v_kind_cap);
  if v_kind_n is null then
    if p_user is not null then perform private.day_count_give_back(v_counter, v_today, p_user::text); end if;
    return jsonb_build_object('result', 'kind_cap');
  end if;

  v_total_n := private.day_count_take('ai_total', v_today, '', v_cap);
  if v_total_n is null then
    if p_user is not null then perform private.day_count_give_back(v_counter, v_today, p_user::text); end if;
    perform private.day_count_give_back(v_counter, v_today, '');
    perform private.day_count_add('ai_refused', v_today, '');
    return jsonb_build_object('result', 'total_cap');
  end if;

  if v_total_n >= v_cap then
    perform private.ai_alert_once(
      'ai_cap_reached',
      'Today''s free AI limit is used up',
      'AI help is off until midnight (India time) and the app is working with its own rules. Nothing was charged. '
        || 'The limit is ' || v_cap || ' calls a day. To allow more, buy credits from your AI provider, then raise '
        || '"Free calls a day" in Settings, App switches.',
      jsonb_build_object('cap', v_cap));
  elsif v_total_n >= ceil(v_cap * 0.8)::integer then
    perform private.ai_alert_once(
      'ai_cap_80',
      'AI helper: 80% of today''s free limit used',
      v_total_n || ' of ' || v_cap || ' free AI calls are used today. At ' || v_cap || ' the AI stops by itself '
        || 'until midnight and the app keeps working with its own rules. Nothing is charged.',
      jsonb_build_object('cap', v_cap, 'used', v_total_n));
  end if;

  return jsonb_build_object('result', 'ok');
end;
$$;

-- ============================================================================================
-- A2. Filing a flagged chat message
-- ============================================================================================

-- p_source 'rules': the code rules caught it. Filed once per sender per task a day, so one chatty person does not
-- fill the list (the later messages are still counted and still warned about in the app).
-- p_source 'ai': the AI's verdict. On a message the rules already filed it is written onto that report (p_note,
-- "agrees" or "doubts"); otherwise, when it says "outside", it files a new report.
-- Answers the report id, or null when nothing was filed.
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

revoke all on function public.take_ai_check(text, uuid), public.flag_chat_message(uuid, text, text) from public, anon, authenticated;
grant execute on function public.take_ai_check(text, uuid), public.flag_chat_message(uuid, text, text) to service_role;

-- ============================================================================================
-- B. The morning brief
-- ============================================================================================

-- Yesterday's numbers (the last 24 hours), with the new "needs a look" counts. The old keys are kept.
create or replace function public.daily_digest()
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_since timestamptz := now() - interval '24 hours';
begin
  perform private.assert_service_caller();
  return jsonb_build_object(
    'date', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD'),
    'people_total', (select count(*) from public.profiles),
    'new_people', (select count(*) from public.profiles where created_at >= v_since),
    'new_people_week_avg', round((select count(*) from public.profiles
                                   where created_at >= v_since - interval '7 days' and created_at < v_since) / 7.0, 1),
    'jobs_posted', (select count(*) from public.tasks where created_at >= v_since),
    'jobs_finished', (select count(*) from public.tasks where completed_at >= v_since and status::text in ('COMPLETED', 'AUTO_COMPLETED')),
    'earned_rupees', round(coalesce((select sum(amount_minor) from public.platform_ledger where created_at >= v_since), 0) / 100.0, 2),
    'withdrawals_waiting', (select count(*) from public.payouts where status::text in ('requested', 'processing')),
    'withdrawals_waiting_rupees', round(coalesce((select sum(amount_minor) from public.payouts where status::text in ('requested', 'processing')), 0) / 100.0, 2),
    'open_disputes', (select count(*) from public.tasks where status::text = 'DISPUTED'),
    'open_help_requests', (select count(*) from public.support_tickets where coalesce(status, '') <> 'resolved'),
    'paid_not_started', (select count(*) from public.tasks
                          where status::text = 'LOCKED' and funded_at is not null and funded_at < now() - interval '48 hours'),
    'overdue', (select count(*) from public.tasks where status::text = 'OVERDUE'),
    'chat_flags', (select count(*) from public.reports where source <> 'person' and created_at >= v_since),
    'reports_open', (select count(*) from public.reports where status = 'open'),
    'jobs_failed', (select count(*) from private.job_runs
                     where started_at >= v_since and status not in ('ok', 'skipped', 'running')),
    'ai_calls', private.day_count('ai_total', private.sms_today() - 1, ''));
end;
$$;

-- The "needs a look" lines, made by rules from the numbers. Empty when nothing needs a look.
create or replace function private.digest_attention(p jsonb)
returns text[]
language plpgsql
immutable
set search_path to 'private', 'pg_temp'
as $$
declare
  v text[] := '{}';
  n numeric;
  avg_new numeric := coalesce((p ->> 'new_people_week_avg')::numeric, 0);
begin
  n := coalesce((p ->> 'paid_not_started')::numeric, 0);
  if n > 0 then v := v || (n || ' paid task' || case when n = 1 then '' else 's' end || ' not started after 2 days'); end if;
  n := coalesce((p ->> 'overdue')::numeric, 0);
  if n > 0 then v := v || (n || ' task' || case when n = 1 then ' is' else 's are' end || ' past the due time'); end if;
  n := coalesce((p ->> 'open_disputes')::numeric, 0);
  if n > 0 then v := v || (n || ' open dispute' || case when n = 1 then '' else 's' end); end if;
  n := coalesce((p ->> 'chat_flags')::numeric, 0);
  if n > 0 then v := v || (n || ' chat message' || case when n = 1 then '' else 's' end || ' flagged for paying outside TaskDrop (Reports)'); end if;
  n := coalesce((p ->> 'reports_open')::numeric, 0);
  if n >= 5 then v := v || (n || ' reports waiting'); end if;
  n := coalesce((p ->> 'jobs_failed')::numeric, 0);
  if n > 0 then v := v || (n || ' background job run' || case when n = 1 then '' else 's' end || ' failed'); end if;
  n := coalesce((p ->> 'new_people')::numeric, 0);
  if n >= 10 and n >= 3 * avg_new then v := v || ('Signups jumped to ' || n || ' (usually ' || avg_new || ' a day): check for fake accounts'); end if;
  return v;
end;
$$;
revoke all on function private.digest_attention(jsonb) from public, anon, authenticated;

create or replace function private.digest_alert(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path to 'private', 'pg_temp'
as $$
declare
  v_date text := nullif(btrim(coalesce(p ->> 'date', '')), '');
  v_look text[] := private.digest_attention(p);
begin
  return jsonb_build_object(
    'kind',  'digest',
    'title', 'Morning brief, ' || coalesce(v_date, 'today'),
    'body',  concat_ws(E'\n',
      coalesce((p ->> 'new_people')::numeric, 0) || ' new people (' || coalesce((p ->> 'people_total')::numeric, 0) || ' in all)',
      coalesce((p ->> 'jobs_posted')::numeric, 0) || ' jobs posted, ' || coalesce((p ->> 'jobs_finished')::numeric, 0) || ' finished',
      'TaskDrop earned ' || private.inr((p ->> 'earned_rupees')::numeric),
      coalesce((p ->> 'withdrawals_waiting')::numeric, 0) || ' withdrawals waiting (' || private.inr((p ->> 'withdrawals_waiting_rupees')::numeric) || ')',
      coalesce((p ->> 'open_disputes')::numeric, 0) || ' open disputes, ' || coalesce((p ->> 'open_help_requests')::numeric, 0) || ' open help requests',
      case when cardinality(v_look) = 0 then 'Nothing needs a look today.'
           else 'Needs a look:' || E'\n' || array_to_string(array(select '• ' || x from unnest(v_look) x), E'\n') end));
end;
$$;

create or replace function private.run_daily_digest()
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_totals jsonb := public.daily_digest();
  v_alert  jsonb := private.digest_alert(v_totals);
  v_id     uuid;
begin
  v_id := public.record_admin_alert(v_alert ->> 'kind', v_alert ->> 'title', v_alert ->> 'body',
                                    v_totals || jsonb_build_object('attention', to_jsonb(private.digest_attention(v_totals))));
  return jsonb_build_object('alert', v_id);
end;
$$;

-- Today's brief that has no AI note yet, for the Inngest job: { id, numbers, attention } or null.
create or replace function public.brief_for_ai()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v jsonb;
begin
  perform private.assert_service_caller();
  select jsonb_build_object('id', a.id, 'numbers', a.data - 'attention' - 'ai_note' - 'ai_at', 'attention', coalesce(a.data -> 'attention', '[]'::jsonb))
    into v
    from public.admin_alerts a
   where a.kind = 'digest'
     and a.created_at >= private.sms_today()::timestamp at time zone 'Asia/Kolkata'
     and not (a.data ? 'ai_note')
   order by a.created_at desc
   limit 1;
  return v;
end;
$$;

-- The AI's note on one brief. Written once.
create or replace function public.set_brief_ai_note(p_alert uuid, p_note text)
returns void
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
begin
  perform private.assert_service_caller();
  update public.admin_alerts
     set data = data || jsonb_build_object('ai_note', left(btrim(p_note), 600), 'ai_at', now())
   where id = p_alert and kind = 'digest' and not (data ? 'ai_note');
end;
$$;

revoke all on function public.brief_for_ai(), public.set_brief_ai_note(uuid, text) from public, anon, authenticated;
grant execute on function public.brief_for_ai(), public.set_brief_ai_note(uuid, text) to service_role;
