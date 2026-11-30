-- Migration 266: the free AI helper (plan F.18). Cost must stay zero, so the limits are the feature.
--
-- What is asserted:
--   1. One person is held to ai_user_daily_cap uses a day, "left" counts down, and another person is not affected.
--   2. The day's total never passes ai_daily_cap; a person refused for the total gets their own use back.
--   3. The switch: off (or a missing or broken row) refuses everyone and counts nothing.
--   4. A person staff stopped is refused and counts nothing; allowing them again works.
--   5. A provider failure gives the person's use back but keeps the call in the day's total.
--   6. Alerts: one at 80%, one when the limit is used up, one for a provider refusal; each once a day.
--   7. Limits stay inside their bounds whatever the settings rows say.
--   8. Staff functions: only a full admin; a reason is needed; bad numbers are refused; the usage read is right;
--      every change is written to the audit log.
--   9. The counting functions are for the service role only; the staff functions are closed to guests.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/ai_helper.test.sql

begin;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'aitest+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, p_name)
  on conflict (id) do update set display_name = excluded.display_name;
  return v_user;
end;
$$;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_operator() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'postgres', true);
end;
$$;

-- A clean day with known limits: 3 uses a person, 5 calls for everyone.
create or replace function pg_temp.fresh(p_user_cap integer, p_cap integer) returns void
language plpgsql as $$
begin
  delete from private.day_counts where name in ('ai_total', 'ai_user', 'ai_refused', 'ai_blocked');
  delete from public.admin_alerts where kind in ('ai_cap_80', 'ai_cap_reached', 'ai_provider_refused');
  insert into public.settings (key, value) values
    ('ai_helper_on', 'true'::jsonb), ('ai_user_daily_cap', to_jsonb(p_user_cap)), ('ai_daily_cap', to_jsonb(p_cap))
  on conflict (key) do update set value = excluded.value;
end;
$$;

-- ---- 1. one person, one day ---------------------------------------------------------
do $$
declare
  a uuid := pg_temp.make_user('AI Test A');
  b uuid := pg_temp.make_user('AI Test B');
  r jsonb;
  i integer;
begin
  perform pg_temp.as_operator();
  perform pg_temp.fresh(3, 100);
  for i in 1..3 loop
    r := public.take_ai_use(a);
    if r ->> 'result' <> 'ok' then raise exception 'FAIL: use % of 3 was refused (%)', i, r; end if;
    if (r ->> 'left')::integer <> 3 - i then raise exception 'FAIL: after use % left should be %, got %', i, 3 - i, r; end if;
  end loop;
  r := public.take_ai_use(a);
  if r ->> 'result' <> 'user_cap' or (r ->> 'left')::integer <> 0 then raise exception 'FAIL: the 4th use was not refused (%)', r; end if;
  if private.day_count('ai_user', private.sms_today(), a::text) <> 3 then raise exception 'FAIL: a refused use was counted for the person'; end if;
  if private.day_count('ai_total', private.sms_today(), '') <> 3 then raise exception 'FAIL: a refused use was counted in the day''s total'; end if;
  r := public.take_ai_use(b);
  if r ->> 'result' <> 'ok' then raise exception 'FAIL: another person was held back by the first person''s limit (%)', r; end if;
end;
$$;

-- ---- 2. the day's total (the free allowance) ----------------------------------------
do $$
declare
  u uuid;
  last_user uuid;
  r jsonb;
  i integer;
begin
  perform pg_temp.as_operator();
  perform pg_temp.fresh(3, 5);
  for i in 1..5 loop
    u := pg_temp.make_user('AI Total ' || i);
    r := public.take_ai_use(u);
    if r ->> 'result' <> 'ok' then raise exception 'FAIL: call % of a total of 5 was refused (%)', i, r; end if;
  end loop;
  last_user := pg_temp.make_user('AI Total 6');
  r := public.take_ai_use(last_user);
  if r ->> 'result' <> 'total_cap' then raise exception 'FAIL: the 6th call of a total of 5 was not refused (%)', r; end if;
  if (r ->> 'left')::integer <> 3 then raise exception 'FAIL: a person refused for the total should keep all 3 uses, got %', r; end if;
  if private.day_count('ai_user', private.sms_today(), last_user::text) <> 0 then raise exception 'FAIL: the person refused for the total did not get their use back'; end if;
  if private.day_count('ai_total', private.sms_today(), '') <> 5 then raise exception 'FAIL: the day''s total passed its cap'; end if;
  if private.day_count('ai_refused', private.sms_today(), '') <> 1 then raise exception 'FAIL: the refusal was not tallied'; end if;
  -- Still refused, however many times it is asked: the total never moves.
  for i in 1..20 loop perform public.take_ai_use(last_user); end loop;
  if private.day_count('ai_total', private.sms_today(), '') <> 5 then raise exception 'FAIL: asking again moved the total past the cap'; end if;
end;
$$;

-- ---- 3. the switch --------------------------------------------------------------------
do $$
declare
  a uuid := pg_temp.make_user('AI Switch');
  r jsonb;
begin
  perform pg_temp.as_operator();
  perform pg_temp.fresh(3, 100);
  update public.settings set value = 'false'::jsonb where key = 'ai_helper_on';
  r := public.take_ai_use(a);
  if r ->> 'result' <> 'off' then raise exception 'FAIL: the switch was off but the answer was %', r; end if;
  update public.settings set value = '"yes"'::jsonb where key = 'ai_helper_on';
  if public.take_ai_use(a) ->> 'result' <> 'off' then raise exception 'FAIL: a broken switch value must count as off'; end if;
  delete from public.settings where key = 'ai_helper_on';
  if public.take_ai_use(a) ->> 'result' <> 'off' then raise exception 'FAIL: a missing switch row must count as off'; end if;
  if private.day_count('ai_total', private.sms_today(), '') <> 0 or private.day_count('ai_user', private.sms_today(), a::text) <> 0 then
    raise exception 'FAIL: a call refused by the switch was counted';
  end if;
  insert into public.settings (key, value) values ('ai_helper_on', 'true'::jsonb);
  if public.take_ai_use(a) ->> 'result' <> 'ok' then raise exception 'FAIL: switching back on did not work'; end if;
end;
$$;

-- ---- 4 and 8. staff: stop a person, the switch, the limits, the usage read ------------
do $$
declare
  v_admin   uuid := pg_temp.make_user('AI Admin');
  v_finance uuid := pg_temp.make_user('AI Finance');
  v_plain   uuid := pg_temp.make_user('AI Plain');
  a uuid := pg_temp.make_user('AI Heavy');
  b uuid := pg_temp.make_user('AI Light');
  r jsonb;
  v_failed boolean;
  n integer;
begin
  perform pg_temp.as_operator();
  perform pg_temp.fresh(3, 100);
  insert into public.user_roles (user_id, role) values (v_admin, 'admin'), (v_finance, 'admin') on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role) values (v_finance, 'finance')
  on conflict (user_id) do update set staff_role = 'finance';
  perform public.take_ai_use(a);
  perform public.take_ai_use(a);
  perform public.take_ai_use(b);

  -- Not staff, and staff without the admin area: refused everywhere.
  foreach r in array array[to_jsonb(v_plain), to_jsonb(v_finance)] loop
    perform pg_temp.become((r #>> '{}')::uuid);
    v_failed := false;
    begin perform public.admin_ai_usage(); exception when others then v_failed := true; end;
    if not v_failed then raise exception 'FAIL: % could read AI usage', r; end if;
    v_failed := false;
    begin perform public.admin_set_ai_helper(false, 'test'); exception when others then v_failed := true; end;
    if not v_failed then raise exception 'FAIL: % could flip the AI switch', r; end if;
    v_failed := false;
    begin perform public.admin_set_ai_limits(50, 5000, 'test'); exception when others then v_failed := true; end;
    if not v_failed then raise exception 'FAIL: % could change the AI limits', r; end if;
    v_failed := false;
    begin perform public.admin_set_ai_blocked(a, true, 'test'); exception when others then v_failed := true; end;
    if not v_failed then raise exception 'FAIL: % could stop the AI for a person', r; end if;
  end loop;

  perform pg_temp.become(v_admin);
  r := public.admin_ai_usage();
  if (r ->> 'on')::boolean is not true or (r ->> 'user_cap')::integer <> 3 or (r ->> 'total_cap')::integer <> 100 then
    raise exception 'FAIL: usage read has the wrong switch or limits: %', r;
  end if;
  if (r #>> '{today,calls}')::integer <> 3 or (r #>> '{today,people}')::integer <> 2 or (r #>> '{today,cap_reached}')::boolean then
    raise exception 'FAIL: usage read has the wrong totals: %', r -> 'today';
  end if;
  if r #>> '{top,0,user_id}' <> a::text or (r #>> '{top,0,n}')::integer <> 2 or r #>> '{top,0,name}' <> 'AI Heavy' or (r #>> '{top,0,blocked}')::boolean then
    raise exception 'FAIL: the heaviest user is wrong: %', r -> 'top';
  end if;
  if jsonb_array_length(r -> 'days') <> 7 or (r #>> '{days,6,calls}')::integer <> 3 then
    raise exception 'FAIL: the 7-day list is wrong: %', r -> 'days';
  end if;

  -- A reason is needed, and bad numbers are refused.
  v_failed := false;
  begin perform public.admin_set_ai_helper(false, '  '); exception when others then v_failed := true; end;
  if not v_failed then raise exception 'FAIL: the switch changed with no reason'; end if;
  v_failed := false;
  begin perform public.admin_set_ai_limits(0, 100, 'test'); exception when others then v_failed := true; end;
  if not v_failed then raise exception 'FAIL: a limit of 0 for one person was accepted'; end if;
  v_failed := false;
  begin perform public.admin_set_ai_limits(5, 100001, 'test'); exception when others then v_failed := true; end;
  if not v_failed then raise exception 'FAIL: a total of 100001 was accepted'; end if;
  v_failed := false;
  begin perform public.admin_set_ai_blocked(gen_random_uuid(), true, 'test'); exception when others then v_failed := true; end;
  if not v_failed then raise exception 'FAIL: a person who does not exist was stopped'; end if;

  -- Stop one person: refused and nothing counted; the other person is fine; allow again.
  perform public.admin_set_ai_blocked(a, true, 'misuse test');
  r := public.admin_ai_usage();
  if (r #>> '{top,0,blocked}')::boolean is not true or r #>> '{blocked,0,user_id}' <> a::text then
    raise exception 'FAIL: the stopped person is not shown as stopped: %', r;
  end if;
  perform pg_temp.as_operator();
  r := public.take_ai_use(a);
  if r ->> 'result' <> 'blocked' then raise exception 'FAIL: a stopped person was not refused (%)', r; end if;
  if private.day_count('ai_user', private.sms_today(), a::text) <> 2 then raise exception 'FAIL: a stopped person''s refused call was counted'; end if;
  if public.take_ai_use(b) ->> 'result' <> 'ok' then raise exception 'FAIL: stopping one person stopped another'; end if;
  perform pg_temp.become(v_admin);
  perform public.admin_set_ai_blocked(a, false, 'cleared');
  perform pg_temp.as_operator();
  if public.take_ai_use(a) ->> 'result' <> 'ok' then raise exception 'FAIL: allowing a person again did not work'; end if;

  -- The limits and the switch.
  perform pg_temp.become(v_admin);
  r := public.admin_set_ai_limits(7, 250, 'bought credits');
  if (r ->> 'user_cap')::integer <> 7 or (r ->> 'total_cap')::integer <> 250 then raise exception 'FAIL: limits answer %', r; end if;
  r := public.admin_set_ai_helper(false, 'someone is misusing it');
  if (r ->> 'on')::boolean then raise exception 'FAIL: switch answer %', r; end if;
  perform pg_temp.as_operator();
  if private.ai_user_cap() <> 7 or private.ai_total_cap() <> 250 then raise exception 'FAIL: the new limits are not in force'; end if;
  if public.take_ai_use(b) ->> 'result' <> 'off' then raise exception 'FAIL: the admin switch did not turn the AI off'; end if;

  select count(*) into n from public.admin_audit_log
   where action in ('ai_user_blocked', 'ai_user_allowed', 'ai_limits_changed', 'ai_helper_off') and actor_id = v_admin;
  if n <> 4 then raise exception 'FAIL: expected 4 audit rows for the AI changes, found %', n; end if;
end;
$$;

-- ---- 5. a provider failure ---------------------------------------------------------------
do $$
declare
  a uuid := pg_temp.make_user('AI Fail');
begin
  perform pg_temp.as_operator();
  perform pg_temp.fresh(3, 100);
  perform public.take_ai_use(a);
  perform public.give_back_ai_use(a);
  if private.day_count('ai_user', private.sms_today(), a::text) <> 0 then raise exception 'FAIL: the person did not get the failed use back'; end if;
  if private.day_count('ai_total', private.sms_today(), '') <> 1 then raise exception 'FAIL: a sent call must stay in the day''s total'; end if;
  perform public.give_back_ai_use(a);
  if private.day_count('ai_user', private.sms_today(), a::text) <> 0 then raise exception 'FAIL: a count went below zero'; end if;
end;
$$;

-- ---- 6. alerts, once a day each -----------------------------------------------------------
do $$
declare
  u uuid;
  i integer;
  n integer;
begin
  perform pg_temp.as_operator();
  perform pg_temp.fresh(3, 10);
  for i in 1..7 loop
    u := pg_temp.make_user('AI Alert ' || i);
    perform public.take_ai_use(u);
  end loop;
  select count(*) into n from public.admin_alerts where kind in ('ai_cap_80', 'ai_cap_reached');
  if n <> 0 then raise exception 'FAIL: an alert was raised at 70%%'; end if;
  u := pg_temp.make_user('AI Alert 8');
  perform public.take_ai_use(u);
  perform public.take_ai_use(u);
  select count(*) into n from public.admin_alerts where kind = 'ai_cap_80';
  if n <> 1 then raise exception 'FAIL: expected one 80%% alert, found %', n; end if;
  u := pg_temp.make_user('AI Alert 10');
  perform public.take_ai_use(u);
  select count(*) into n from public.admin_alerts where kind = 'ai_cap_reached';
  if n <> 1 then raise exception 'FAIL: the owner was not told when the last free call was used (found %)', n; end if;
  if not exists (select 1 from public.admin_alerts where kind = 'ai_cap_reached' and body like '%buy credits%' and body like '%Nothing was charged%') then
    raise exception 'FAIL: the limit alert does not say what to do';
  end if;
  for i in 1..5 loop perform public.take_ai_use(u); end loop;
  select count(*) into n from public.admin_alerts where kind = 'ai_cap_reached';
  if n <> 1 then raise exception 'FAIL: the limit alert was raised % times in one day', n; end if;

  perform public.note_ai_provider_refused(429);
  perform public.note_ai_provider_refused(429);
  select count(*) into n from public.admin_alerts where kind = 'ai_provider_refused';
  if n <> 1 then raise exception 'FAIL: expected one provider alert, found %', n; end if;
end;
$$;

-- ---- 7. limits stay inside their bounds ------------------------------------------------
do $$
begin
  perform pg_temp.as_operator();
  perform pg_temp.fresh(3, 100);
  update public.settings set value = '0'::jsonb where key = 'ai_user_daily_cap';
  update public.settings set value = '99999999'::jsonb where key = 'ai_daily_cap';
  if private.ai_user_cap() <> 1 then raise exception 'FAIL: a limit of 0 must count as 1, got %', private.ai_user_cap(); end if;
  if private.ai_total_cap() <> 100000 then raise exception 'FAIL: the total is not held to 100000, got %', private.ai_total_cap(); end if;
  update public.settings set value = '"lots"'::jsonb where key = 'ai_user_daily_cap';
  delete from public.settings where key = 'ai_daily_cap';
  if private.ai_user_cap() <> 10 or private.ai_total_cap() <> 800 then raise exception 'FAIL: a broken or missing limit must fall back to the default'; end if;
end;
$$;

-- ---- 9. who may call it ----------------------------------------------------------------
do $$
declare
  f text;
begin
  perform pg_temp.as_operator();
  foreach f in array array['take_ai_use(uuid)', 'give_back_ai_use(uuid)', 'note_ai_provider_refused(integer)'] loop
    if has_function_privilege('anon', 'public.' || f, 'execute') or has_function_privilege('authenticated', 'public.' || f, 'execute') then
      raise exception 'FAIL: % can be called by the app''s roles', f;
    end if;
    if not has_function_privilege('service_role', 'public.' || f, 'execute') then
      raise exception 'FAIL: the service role cannot call %', f;
    end if;
  end loop;
  foreach f in array array['admin_ai_usage()', 'admin_set_ai_helper(boolean, text)', 'admin_set_ai_limits(integer, integer, text)', 'admin_set_ai_blocked(uuid, boolean, text)'] loop
    if has_function_privilege('anon', 'public.' || f, 'execute') then
      raise exception 'FAIL: % can be called by a guest', f;
    end if;
  end loop;
  foreach f in array array['ai_user_cap()', 'ai_total_cap()', 'ai_block_day()', 'ai_alert_once(text, text, text, jsonb)'] loop
    if has_function_privilege('anon', 'private.' || f, 'execute') or has_function_privilege('authenticated', 'private.' || f, 'execute') then
      raise exception 'FAIL: private.% can be called by the app''s roles', f;
    end if;
  end loop;
end;
$$;

rollback;
