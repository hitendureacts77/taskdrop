-- Migration 314: payment-dodge check in chat (plan F.19) and the morning brief (plan F.20).
--
-- What is asserted:
--   1. take_ai_check('chat'): ok while on; off when ai_helper_on or ai_chat_check_on is false or missing; kind_cap after
--      ai_chat_daily_cap uses; total_cap when the day total is used up (and the kind counter is given back); an unknown
--      kind raises 22023. take_ai_check('brief') stops at 3 a day.
--   2. flag_chat_message: a rules flag files a report (no reporter, source rules, target message, open); a second rules
--      flag by the same sender in the same task within 24 h files no new report (433: it is added to the open one) and counts chat_flags; an ai flag on a
--      rules-flagged message appends " · AI ..." to that report and returns its id, a second AI note is not appended;
--      an ai flag on an unflagged message from another sender files a new report with source ai; a missing message
--      returns null; a bad source raises.
--   3. The constraint: source person needs a reporter; source rules or ai must have none.
--   4. daily_digest() has the old keys plus the new ones; private.digest_attention gives the right lines (signup jump
--      only when new_people >= 10 and >= 3x the average; nothing when all zero); private.digest_alert title and body.
--   5. private.run_daily_digest() writes a digest alert with 'attention'; brief_for_ai() returns it; set_brief_ai_note
--      writes the note once; brief_for_ai() then returns null.
--   1b. With p_user: one person gets 20 chat checks a day, the 21st is kind_cap, another person is not affected, and a
--      refusal gives the person's use back.
--   6. take_ai_check, flag_chat_message, brief_for_ai, set_brief_ai_note are refused for anon and authenticated and
--      allowed for the service role.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/chat_guard_brief.test.sql

begin;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'guardtest+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, p_name)
  on conflict (id) do update set display_name = excluded.display_name;
  return v_user;
end;
$$;

create or replace function pg_temp.as_operator() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'postgres', true);
end;
$$;

create or replace function pg_temp.as_role(p_role text) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', p_role)::text, true);
  perform set_config('role', p_role, true);
end;
$$;

create or replace function pg_temp.fresh() returns void
language plpgsql as $$
begin
  delete from private.day_counts where name in ('ai_total', 'ai_chat', 'ai_brief', 'ai_refused', 'chat_flags');
  delete from public.admin_alerts where kind in ('ai_cap_80', 'ai_cap_reached');
  insert into public.settings (key, value) values
    ('ai_helper_on', 'true'::jsonb), ('ai_chat_check_on', 'true'::jsonb), ('ai_brief_on', 'true'::jsonb),
    ('ai_chat_daily_cap', '2'::jsonb), ('ai_daily_cap', '100'::jsonb)
  on conflict (key) do update set value = excluded.value;
end;
$$;

create or replace function pg_temp.make_task(p_poster uuid) returns uuid
language plpgsql as $$
declare
  v_task uuid;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (p_poster, 'services', 'Guard test', 20000, 60) returning id into v_task;
  return v_task;
end;
$$;

create or replace function pg_temp.say(p_task uuid, p_sender uuid, p_body text) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into public.messages (task_id, sender_id, body) values (p_task, p_sender, p_body) returning id into v_id;
  return v_id;
end;
$$;

-- ---- 1. take_ai_check ----------------------------------------------------------------
do $$
declare
  r jsonb;
  v_failed boolean;
  v_state text;
  i integer;
  pu uuid := pg_temp.make_user('Guard PU');
  pv uuid := pg_temp.make_user('Guard PV');
begin
  perform pg_temp.as_operator();
  perform pg_temp.fresh();
  if public.take_ai_check('chat') ->> 'result' <> 'ok' then raise exception 'FAIL: chat check was not ok while on'; end if;
  if public.take_ai_check('chat') ->> 'result' <> 'ok' then raise exception 'FAIL: 2nd chat check of a cap of 2 was refused'; end if;
  r := public.take_ai_check('chat');
  if r ->> 'result' <> 'kind_cap' then raise exception 'FAIL: 3rd chat check of a cap of 2 was not kind_cap (%)', r; end if;
  if private.day_count('ai_chat', private.sms_today(), '') <> 2 then raise exception 'FAIL: a refused chat check was counted'; end if;
  if private.day_count('ai_total', private.sms_today(), '') <> 2 then raise exception 'FAIL: a refused chat check moved the total'; end if;

  -- The switches.
  perform pg_temp.fresh();
  update public.settings set value = 'false'::jsonb where key = 'ai_helper_on';
  if public.take_ai_check('chat') ->> 'result' <> 'off' then raise exception 'FAIL: ai_helper_on false was not off'; end if;
  perform pg_temp.fresh();
  update public.settings set value = 'false'::jsonb where key = 'ai_chat_check_on';
  if public.take_ai_check('chat') ->> 'result' <> 'off' then raise exception 'FAIL: ai_chat_check_on false was not off'; end if;
  delete from public.settings where key = 'ai_chat_check_on';
  if public.take_ai_check('chat') ->> 'result' <> 'off' then raise exception 'FAIL: a missing ai_chat_check_on row was not off'; end if;
  perform pg_temp.fresh();
  delete from public.settings where key = 'ai_helper_on';
  if public.take_ai_check('chat') ->> 'result' <> 'off' then raise exception 'FAIL: a missing ai_helper_on row was not off'; end if;
  if private.day_count('ai_chat', private.sms_today(), '') <> 0 or private.day_count('ai_total', private.sms_today(), '') <> 0 then
    raise exception 'FAIL: a refused-off call was counted';
  end if;

  -- The day total.
  perform pg_temp.fresh();
  update public.settings set value = '5'::jsonb where key = 'ai_daily_cap';
  update public.settings set value = '50'::jsonb where key = 'ai_chat_daily_cap';
  for i in 1..5 loop perform private.day_count_add('ai_total', private.sms_today(), ''); end loop;
  r := public.take_ai_check('chat');
  if r ->> 'result' <> 'total_cap' then raise exception 'FAIL: total at the cap was not total_cap (%)', r; end if;
  if private.day_count('ai_chat', private.sms_today(), '') <> 0 then raise exception 'FAIL: the kind counter was not given back'; end if;
  if private.day_count('ai_total', private.sms_today(), '') <> 5 then raise exception 'FAIL: the total passed its cap'; end if;

  -- Unknown kind.
  v_failed := false;
  begin
    perform public.take_ai_check('nonsense');
  exception when others then
    v_failed := true; get stacked diagnostics v_state = returned_sqlstate;
  end;
  if not v_failed or v_state <> '22023' then raise exception 'FAIL: an unknown kind did not raise 22023 (%)', v_state; end if;

  -- One person: at most 20 chat checks a day; another person is not affected; use given back on refusal.
  perform pg_temp.fresh();
  update public.settings set value = '50'::jsonb where key = 'ai_chat_daily_cap';
  for i in 1..20 loop
    if public.take_ai_check('chat', pu) ->> 'result' <> 'ok' then raise exception 'FAIL: person check % of 20 was refused', i; end if;
  end loop;
  if public.take_ai_check('chat', pu) ->> 'result' <> 'kind_cap' then raise exception 'FAIL: the 21st check for one person was not kind_cap'; end if;
  if private.day_count('ai_chat', private.sms_today(), pu::text) <> 20 then raise exception 'FAIL: a refused person check was counted'; end if;
  if public.take_ai_check('chat', pv) ->> 'result' <> 'ok' then raise exception 'FAIL: another person was held back by the first person''s limit'; end if;
  -- Person under the limit, but the kind is at its cap: their use is given back.
  perform pg_temp.fresh();
  update public.settings set value = '1'::jsonb where key = 'ai_chat_daily_cap';
  perform public.take_ai_check('chat', pu);
  if public.take_ai_check('chat', pv) ->> 'result' <> 'kind_cap' then raise exception 'FAIL: kind cap not hit with a person'; end if;
  if private.day_count('ai_chat', private.sms_today(), pv::text) <> 0 then raise exception 'FAIL: kind_cap did not give the person''s use back'; end if;
  -- Same for the day total.
  perform pg_temp.fresh();
  update public.settings set value = '1'::jsonb where key = 'ai_daily_cap';
  perform public.take_ai_check('chat', pu);
  if public.take_ai_check('chat', pv) ->> 'result' <> 'total_cap' then raise exception 'FAIL: total cap not hit with a person'; end if;
  if private.day_count('ai_chat', private.sms_today(), pv::text) <> 0 then raise exception 'FAIL: total_cap did not give the person''s use back'; end if;

  -- Brief: 3 a day.
  perform pg_temp.fresh();
  for i in 1..3 loop
    if public.take_ai_check('brief') ->> 'result' <> 'ok' then raise exception 'FAIL: brief check % was refused', i; end if;
  end loop;
  if public.take_ai_check('brief') ->> 'result' <> 'kind_cap' then raise exception 'FAIL: the 4th brief check was not kind_cap'; end if;
end;
$$;

-- ---- 2 and 3. flag_chat_message and the constraint ---------------------------------------
do $$
declare
  v_poster uuid := pg_temp.make_user('Guard Poster');
  v_a uuid := pg_temp.make_user('Guard A');
  v_b uuid := pg_temp.make_user('Guard B');
  v_task uuid;
  m1 uuid; m2 uuid; m3 uuid;
  v_r1 uuid; v_r2 uuid; v_r3 uuid;
  rep public.reports;
  v_reason text;
  v_failed boolean;
begin
  perform pg_temp.as_operator();
  perform pg_temp.fresh();
  v_task := pg_temp.make_task(v_poster);
  m1 := pg_temp.say(v_task, v_a, 'pay me on phonepe');
  m2 := pg_temp.say(v_task, v_a, 'send cash directly');
  m3 := pg_temp.say(v_task, v_b, 'call me, pay outside');

  v_r1 := public.flag_chat_message(m1, 'rules', 'asks to pay outside');
  if v_r1 is null then raise exception 'FAIL: a rules flag filed nothing'; end if;
  select * into rep from public.reports where id = v_r1;
  if rep.reporter_id is not null or rep.source <> 'rules' or rep.target_type <> 'message' or rep.target_id <> m1 or rep.status <> 'open' then
    raise exception 'FAIL: the rules report has the wrong shape: %', to_jsonb(rep);
  end if;

  -- Second rules flag, same sender and task: no new report (433: it is added to the open one), still counted.
  v_r2 := public.flag_chat_message(m2, 'rules', 'asks for cash');
  if v_r2 is distinct from v_r1 then raise exception 'FAIL: a second rules flag from the same sender filed a report'; end if;
  if (select count(*) from public.reports where target_type = 'message' and target_id in (m1, m2)) <> 1 then
    raise exception 'FAIL: a second rules flag from the same sender filed a report';
  end if;
  if private.day_count('chat_flags', private.sms_today(), '') <> 2 then
    raise exception 'FAIL: chat_flags should be 2, got %', private.day_count('chat_flags', private.sms_today(), '');
  end if;

  -- AI on the rules-flagged message: appended to the same report.
  v_r3 := public.flag_chat_message(m1, 'ai', 'AI agrees: asks to pay outside');
  if v_r3 is distinct from v_r1 then raise exception 'FAIL: the AI note did not return the rules report id'; end if;
  select reason into v_reason from public.reports where id = v_r1;
  if v_reason not like '% · AI agrees%' then raise exception 'FAIL: the AI note was not appended (%)', v_reason; end if;
  v_r3 := public.flag_chat_message(m1, 'ai', 'AI agrees again');
  if v_r3 is not null then raise exception 'FAIL: a second AI note returned an id'; end if;
  if (select reason from public.reports where id = v_r1) <> v_reason then raise exception 'FAIL: a second AI note was appended'; end if;

  -- AI on an unflagged message from another sender: new report, source ai.
  v_r3 := public.flag_chat_message(m3, 'ai', 'AI: asks to pay outside');
  if v_r3 is null then raise exception 'FAIL: the AI flag on an unflagged message filed nothing'; end if;
  select * into rep from public.reports where id = v_r3;
  if rep.source <> 'ai' or rep.reporter_id is not null or rep.target_id <> m3 or rep.status <> 'open' then
    raise exception 'FAIL: the AI report has the wrong shape: %', to_jsonb(rep);
  end if;

  -- Missing message and bad source.
  if public.flag_chat_message(gen_random_uuid(), 'rules', 'x') is not null then raise exception 'FAIL: a missing message did not return null'; end if;
  v_failed := false;
  begin perform public.flag_chat_message(m1, 'person', 'x'); exception when others then v_failed := true; end;
  if not v_failed then raise exception 'FAIL: a bad source was accepted'; end if;

  -- 3. The constraint.
  v_failed := false;
  begin
    insert into public.reports (reporter_id, target_type, target_id, reason, source) values (null, 'message', m1, 'x', 'person');
  exception when check_violation then v_failed := true; end;
  if not v_failed then raise exception 'FAIL: a person report with no reporter was accepted'; end if;
  v_failed := false;
  begin
    insert into public.reports (reporter_id, target_type, target_id, reason, source) values (v_a, 'message', m1, 'x', 'rules');
  exception when check_violation then v_failed := true; end;
  if not v_failed then raise exception 'FAIL: a rules report with a reporter was accepted'; end if;
  v_failed := false;
  begin
    insert into public.reports (reporter_id, target_type, target_id, reason, source) values (v_a, 'message', m1, 'x', 'ai');
  exception when check_violation then v_failed := true; end;
  if not v_failed then raise exception 'FAIL: an ai report with a reporter was accepted'; end if;
end;
$$;

-- ---- 4. digest numbers, attention lines, alert text ---------------------------------------
do $$
declare
  d jsonb;
  k text;
  a text[];
  al jsonb;
  zero jsonb := '{"date":"2026-12-04","new_people":0,"people_total":5,"jobs_posted":0,"jobs_finished":0,"earned_rupees":0,
    "withdrawals_waiting":0,"withdrawals_waiting_rupees":0,"open_disputes":0,"open_help_requests":0,"paid_not_started":0,
    "overdue":0,"chat_flags":0,"reports_open":0,"jobs_failed":0,"ai_calls":0,"new_people_week_avg":0}'::jsonb;
begin
  perform pg_temp.as_operator();
  d := public.daily_digest();
  foreach k in array array['date', 'people_total', 'new_people', 'jobs_posted', 'jobs_finished', 'earned_rupees',
    'withdrawals_waiting', 'withdrawals_waiting_rupees', 'open_disputes', 'open_help_requests',
    'paid_not_started', 'overdue', 'chat_flags', 'reports_open', 'jobs_failed', 'ai_calls', 'new_people_week_avg'] loop
    if not d ? k then raise exception 'FAIL: daily_digest has no key %', k; end if;
  end loop;

  a := private.digest_attention(zero);
  if cardinality(a) <> 0 then raise exception 'FAIL: all-zero numbers gave lines: %', a; end if;
  a := private.digest_attention(zero || '{"paid_not_started":2}'::jsonb);
  if a <> array['2 paid tasks not started after 2 days'] then raise exception 'FAIL: paid tasks line is %', a; end if;
  a := private.digest_attention(zero || '{"chat_flags":1}'::jsonb);
  if cardinality(a) <> 1 or a[1] not like '1 chat message flagged%' then raise exception 'FAIL: chat flags line is %', a; end if;
  a := private.digest_attention(zero || '{"new_people":9,"new_people_week_avg":1}'::jsonb);
  if cardinality(a) <> 0 then raise exception 'FAIL: 9 signups gave a jump line: %', a; end if;
  a := private.digest_attention(zero || '{"new_people":12,"new_people_week_avg":5}'::jsonb);
  if cardinality(a) <> 0 then raise exception 'FAIL: 12 vs average 5 (under 3x) gave a jump line: %', a; end if;
  a := private.digest_attention(zero || '{"new_people":15,"new_people_week_avg":5}'::jsonb);
  if cardinality(a) <> 1 or a[1] not like 'Signups jumped to 15%' then raise exception 'FAIL: the signup jump line is %', a; end if;

  al := private.digest_alert(zero);
  if al ->> 'kind' <> 'digest' or al ->> 'title' not like 'Morning brief%' then raise exception 'FAIL: digest alert title is %', al; end if;
  if al ->> 'body' not like '%Nothing needs a look today.' then raise exception 'FAIL: all-zero body does not end with the nothing line: %', al ->> 'body'; end if;
  al := private.digest_alert(zero || '{"overdue":1}'::jsonb);
  if al ->> 'body' not like '%Needs a look:%' or al ->> 'body' like '%Nothing needs a look%' then raise exception 'FAIL: body with a problem is %', al ->> 'body'; end if;
end;
$$;

-- ---- 5. run_daily_digest, brief_for_ai, set_brief_ai_note ---------------------------------
do $$
declare
  r jsonb;
  b jsonb;
  v_id uuid;
  v_note text;
begin
  perform pg_temp.as_operator();
  delete from public.admin_alerts where kind = 'digest';
  r := private.run_daily_digest();
  v_id := (r ->> 'alert')::uuid;
  if v_id is null then raise exception 'FAIL: run_daily_digest returned no alert id'; end if;
  if not exists (select 1 from public.admin_alerts where id = v_id and kind = 'digest' and data ? 'attention') then
    raise exception 'FAIL: the digest alert has no attention in its data';
  end if;
  b := public.brief_for_ai();
  if b is null or (b ->> 'id')::uuid <> v_id or not b ? 'numbers' or not b ? 'attention' then
    raise exception 'FAIL: brief_for_ai did not return the new alert: %', b;
  end if;
  if b -> 'numbers' ? 'attention' then raise exception 'FAIL: brief_for_ai numbers still hold attention'; end if;

  perform public.set_brief_ai_note(v_id, '  First note  ');
  select data ->> 'ai_note' into v_note from public.admin_alerts where id = v_id;
  if v_note <> 'First note' then raise exception 'FAIL: the AI note is %', v_note; end if;
  perform public.set_brief_ai_note(v_id, 'Second note');
  select data ->> 'ai_note' into v_note from public.admin_alerts where id = v_id;
  if v_note <> 'First note' then raise exception 'FAIL: a second note changed the first (%)', v_note; end if;
  if public.brief_for_ai() is not null then raise exception 'FAIL: brief_for_ai still returned a brief with a note'; end if;
end;
$$;

-- ---- 6. who may call it ---------------------------------------------------------------------
do $$
declare
  v_role text;
  v_failed boolean;
  v_state text;
  v_id uuid := gen_random_uuid();
  r jsonb;
begin
  foreach v_role in array array['anon', 'authenticated'] loop
    perform pg_temp.as_role(v_role);
    v_failed := false; v_state := null;
    begin perform public.take_ai_check('chat'); exception when others then v_failed := true; get stacked diagnostics v_state = returned_sqlstate; end;
    if not v_failed or v_state <> '42501' then raise exception 'FAIL: % could call take_ai_check (%)', v_role, v_state; end if;
    v_failed := false; v_state := null;
    begin perform public.flag_chat_message(v_id, 'rules', 'x'); exception when others then v_failed := true; get stacked diagnostics v_state = returned_sqlstate; end;
    if not v_failed or v_state <> '42501' then raise exception 'FAIL: % could call flag_chat_message (%)', v_role, v_state; end if;
    v_failed := false; v_state := null;
    begin perform public.brief_for_ai(); exception when others then v_failed := true; get stacked diagnostics v_state = returned_sqlstate; end;
    if not v_failed or v_state <> '42501' then raise exception 'FAIL: % could call brief_for_ai (%)', v_role, v_state; end if;
    v_failed := false; v_state := null;
    begin perform public.set_brief_ai_note(v_id, 'x'); exception when others then v_failed := true; get stacked diagnostics v_state = returned_sqlstate; end;
    if not v_failed or v_state <> '42501' then raise exception 'FAIL: % could call set_brief_ai_note (%)', v_role, v_state; end if;
  end loop;

  perform pg_temp.as_operator();
  perform pg_temp.fresh();
  if public.take_ai_check('chat') ->> 'result' <> 'ok' then raise exception 'FAIL: the service role could not call take_ai_check'; end if;
  perform public.flag_chat_message(v_id, 'rules', 'x');
  perform public.brief_for_ai();
  perform public.set_brief_ai_note(v_id, 'x');
  if not has_function_privilege('service_role', 'public.take_ai_check(text, uuid)', 'execute')
     or not has_function_privilege('service_role', 'public.flag_chat_message(uuid, text, text)', 'execute')
     or not has_function_privilege('service_role', 'public.brief_for_ai()', 'execute')
     or not has_function_privilege('service_role', 'public.set_brief_ai_note(uuid, text)', 'execute') then
    raise exception 'FAIL: the service role lacks execute on a new function';
  end if;
end;
$$;

rollback;
