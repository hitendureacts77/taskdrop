-- 266: the free AI helper (plan task F.18, owner 30 Nov 2026).
--
-- The app may ask an AI model to (a) write the title and description of a post and (b) turn what a worker typed
-- into job-search words. The owner's rules:
--   * cost stays ZERO: only the provider's free allowance is used. ai_daily_cap is that allowance (default 800 calls
--     a day, India time). When it is used up the AI stops by itself until midnight and the app writes with its own
--     rules, as it did before this migration. The owner is told (admin alert) and asked to buy credits if he wants more;
--   * one person gets ai_user_daily_cap uses a day (default 10), so nobody can use up everyone's allowance;
--   * one switch (ai_helper_on) turns the whole thing off at once, and staff can stop the AI for one person.
--
-- The ai-helper Edge Function calls take_ai_use() right before every provider call. Anything that is not exactly
-- "ok" means no call is made. Every call that is SENT counts against the day's total, even if the provider then
-- fails, so the total can never pass the cap; only the person's own count is given back for a provider failure.
--
-- No new table (docs/DB_TIDY_PLAN.md, "Rule for new tables"): switches and limits live in public.settings, counters
-- in private.day_counts. People staff have stopped are day_counts rows named 'ai_blocked' on the day 9999-12-31
-- (a day that never comes, so run_housekeeping never trims them). They are kept there, not in settings, because every
-- signed-in person can read settings.
--
-- Additive: three settings rows, four counter names, three service-role functions, four staff functions.

insert into public.settings (key, value) values
  ('ai_helper_on',      'true'::jsonb),
  ('ai_user_daily_cap', '10'::jsonb),
  ('ai_daily_cap',      '800'::jsonb)
on conflict (key) do nothing;

alter table private.day_counts drop constraint if exists day_counts_name_check;
alter table private.day_counts add constraint day_counts_name_check
  check (name in ('sms_sent', 'sms_verified', 'sms_refused', 'sms_phone',
                  'places_total', 'places_user', 'places_backup',
                  'ai_total', 'ai_user', 'ai_refused', 'ai_blocked'));

comment on table private.day_counts is
  'Counts per day for the sign-in code, place-search and AI helper caps (migrations 262 and 266). key is '''' for '
  'day totals, the hashed number for sms_phone, the user id for places_user and ai_user. ai_blocked rows are the '
  'people staff stopped from using the AI: key is the user id and day is always 9999-12-31. Trimmed by the '
  'functions and run_housekeeping.';

-- The day that holds the "AI stopped for this person" rows.
create or replace function private.ai_block_day()
returns date language sql immutable set search_path to ''
as $$ select date '9999-12-31' $$;
revoke all on function private.ai_block_day() from public, anon, authenticated;

-- The two limits, kept inside sane bounds whatever the settings rows say.
create or replace function private.ai_user_cap()
returns integer language sql stable set search_path to 'public', 'private', 'pg_temp'
as $$ select least(greatest(floor(private.cap_setting('ai_user_daily_cap', 10))::integer, 1), 100) $$;
create or replace function private.ai_total_cap()
returns integer language sql stable set search_path to 'public', 'private', 'pg_temp'
as $$ select least(greatest(floor(private.cap_setting('ai_daily_cap', 800))::integer, 1), 100000) $$;
revoke all on function private.ai_user_cap(), private.ai_total_cap() from public, anon, authenticated;

-- One alert of a kind per India day.
create or replace function private.ai_alert_once(p_kind text, p_title text, p_body text, p_data jsonb)
returns void language plpgsql security definer set search_path to 'public', 'private', 'pg_temp'
as $$
begin
  if not exists (select 1 from public.admin_alerts
                  where kind = p_kind and created_at >= private.sms_today()::timestamp at time zone 'Asia/Kolkata') then
    perform public.record_admin_alert(p_kind, p_title, p_body, p_data);
  end if;
end;
$$;
revoke all on function private.ai_alert_once(text, text, text, jsonb) from public, anon, authenticated;

-- ---- Counting one AI call ------------------------------------------------------------------------------------
-- Answers { result, left }: result is 'ok', 'off' (the switch), 'blocked' (staff stopped this person),
-- 'user_cap' (this person has had today's share) or 'total_cap' (today's free allowance is used up).
-- left is how many uses this person still has today. Only 'ok' may be followed by a provider call.
create or replace function public.take_ai_use(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_today    date := private.sms_today();
  v_user_cap integer := private.ai_user_cap();
  v_cap      integer := private.ai_total_cap();
  v_on       boolean;
  v_user_n   integer;
  v_total_n  integer;
begin
  perform private.assert_service_caller();
  if p_user is null then
    raise exception 'take_ai_use needs a person' using errcode = '22023';
  end if;

  -- On only when the row says exactly true. A missing or broken row is "off": an unknown state must not spend.
  select s.value = 'true'::jsonb into v_on from public.settings s where s.key = 'ai_helper_on';
  if not coalesce(v_on, false) then
    return jsonb_build_object('result', 'off');
  end if;

  if private.day_count('ai_blocked', private.ai_block_day(), p_user::text) > 0 then
    return jsonb_build_object('result', 'blocked', 'left', 0);
  end if;

  v_user_n := private.day_count_take('ai_user', v_today, p_user::text, v_user_cap);
  if v_user_n is null then
    return jsonb_build_object('result', 'user_cap', 'left', 0);
  end if;

  v_total_n := private.day_count_take('ai_total', v_today, '', v_cap);
  if v_total_n is null then
    perform private.day_count_give_back('ai_user', v_today, p_user::text);
    perform private.day_count_add('ai_refused', v_today, '');
    perform private.ai_alert_once(
      'ai_cap_reached',
      'Today''s free AI limit is used up',
      'AI help is off until midnight (India time) and the app is writing with its own rules. Nothing was charged. '
        || 'The limit is ' || v_cap || ' calls a day. To allow more, buy credits from your AI provider, then raise '
        || '"Free calls a day" in Settings, App switches.',
      jsonb_build_object('cap', v_cap));
    return jsonb_build_object('result', 'total_cap', 'left', greatest(v_user_cap - (v_user_n - 1), 0));
  end if;

  -- Old per-person rows are no use: tidy once a day, on the first call.
  if v_total_n = 1 then
    delete from private.day_counts where name = 'ai_user' and day < v_today - 1;
  end if;

  if v_total_n >= v_cap then
    -- The last free call of the day was just used: tell the owner now, not at the next refused request.
    perform private.ai_alert_once(
      'ai_cap_reached',
      'Today''s free AI limit is used up',
      'AI help is off until midnight (India time) and the app is writing with its own rules. Nothing was charged. '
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

  return jsonb_build_object('result', 'ok', 'left', v_user_cap - v_user_n);
end;
$$;

-- The provider failed after the call was counted: the person gets their use back. The day's total keeps it,
-- because the call was sent and the total must never pass the free allowance.
create or replace function public.give_back_ai_use(p_user uuid)
returns void
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
begin
  perform private.assert_service_caller();
  if p_user is null then return; end if;
  perform private.day_count_give_back('ai_user', private.sms_today(), p_user::text);
end;
$$;

-- The provider itself said "no more" (its own limit, or no credit). One alert a day.
create or replace function public.note_ai_provider_refused(p_status integer)
returns void
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
begin
  perform private.assert_service_caller();
  perform private.day_count_add('ai_refused', private.sms_today(), '');
  perform private.ai_alert_once(
    'ai_provider_refused',
    'The AI provider refused calls today',
    'The AI provider answered "limit reached" (code ' || coalesce(p_status::text, '?') || '). Its own free allowance '
      || 'may be used up. The app keeps working with its own rules and nothing was charged. If this happens often, '
      || 'lower "Free calls a day" to the provider''s real free limit, or buy credits from the provider.',
    jsonb_build_object('status', p_status));
end;
$$;

revoke all on function public.take_ai_use(uuid), public.give_back_ai_use(uuid), public.note_ai_provider_refused(integer)
  from public, anon, authenticated;
grant execute on function public.take_ai_use(uuid), public.give_back_ai_use(uuid), public.note_ai_provider_refused(integer)
  to service_role;

-- ---- Staff: read today's use -----------------------------------------------------------------------------------
create or replace function public.admin_ai_usage()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_today    date := private.sms_today();
  v_user_cap integer := private.ai_user_cap();
  v_cap      integer := private.ai_total_cap();
  v_calls    integer;
begin
  if not private.is_admin() or not private.staff_can(auth.uid(), 'admin') then
    raise exception 'Only a full admin can see the AI helper' using errcode = '42501';
  end if;
  v_calls := private.day_count('ai_total', v_today, '');

  return jsonb_build_object(
    'on', coalesce((select s.value = 'true'::jsonb from public.settings s where s.key = 'ai_helper_on'), false),
    'user_cap', v_user_cap,
    'total_cap', v_cap,
    'changed_at', (select s.updated_at from public.settings s where s.key = 'ai_helper_on'),
    'today', jsonb_build_object(
      'calls', v_calls,
      'people', (select count(*) from private.day_counts c where c.name = 'ai_user' and c.day = v_today and c.n > 0),
      'cap_reached', v_calls >= v_cap,
      'provider_refused', exists (select 1 from public.admin_alerts a
                                   where a.kind = 'ai_provider_refused'
                                     and a.created_at >= v_today::timestamp at time zone 'Asia/Kolkata')),
    'top', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', t.key, 'name', t.name, 'n', t.n, 'blocked', t.blocked) order by t.n desc, t.name)
        from (select c.key, c.n,
                     coalesce(nullif(btrim(p.display_name), ''), nullif(btrim(p.username), ''), 'No name') as name,
                     private.day_count('ai_blocked', private.ai_block_day(), c.key) > 0 as blocked
                from private.day_counts c
                left join public.profiles p on p.id::text = c.key
               where c.name = 'ai_user' and c.day = v_today and c.n > 0
               order by c.n desc
               limit 5) t), '[]'::jsonb),
    'blocked', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', b.key,
                 'name', coalesce(nullif(btrim(p.display_name), ''), nullif(btrim(p.username), ''), 'No name')) order by b.key)
        from private.day_counts b
        left join public.profiles p on p.id::text = b.key
       where b.name = 'ai_blocked' and b.day = private.ai_block_day() and b.n > 0), '[]'::jsonb),
    'days', (
      select jsonb_agg(jsonb_build_object('day', d::date, 'calls', private.day_count('ai_total', d::date, '')) order by d)
        from generate_series(v_today - 6, v_today, interval '1 day') d));
end;
$$;

-- ---- Staff: the switch ------------------------------------------------------------------------------------------
create or replace function public.admin_set_ai_helper(p_on boolean, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
begin
  if not private.is_admin() or not private.staff_can(auth.uid(), 'admin') then
    raise exception 'Only a full admin can turn the AI helper on or off' using errcode = '42501';
  end if;
  if p_on is null then raise exception 'Say on or off'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give a reason'; end if;

  insert into public.settings (key, value) values ('ai_helper_on', to_jsonb(p_on))
  on conflict (key) do update set value = excluded.value, updated_at = now();

  perform public.admin_log_event(case when p_on then 'ai_helper_on' else 'ai_helper_off' end,
    'settings:ai_helper_on', left('reason: ' || btrim(p_reason), 300));
  return jsonb_build_object('on', p_on, 'at', now());
end;
$$;

-- ---- Staff: the two limits --------------------------------------------------------------------------------------
create or replace function public.admin_set_ai_limits(p_user_cap integer, p_total_cap integer, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_old_user  integer := private.ai_user_cap();
  v_old_total integer := private.ai_total_cap();
begin
  if not private.is_admin() or not private.staff_can(auth.uid(), 'admin') then
    raise exception 'Only a full admin can change the AI limits' using errcode = '42501';
  end if;
  if p_user_cap is null or p_user_cap < 1 or p_user_cap > 100 then
    raise exception 'The limit for one person is 1 to 100 uses a day';
  end if;
  if p_total_cap is null or p_total_cap < 1 or p_total_cap > 100000 then
    raise exception 'The limit for the whole app is 1 to 100000 calls a day';
  end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give a reason'; end if;

  insert into public.settings (key, value) values ('ai_user_daily_cap', to_jsonb(p_user_cap))
  on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.settings (key, value) values ('ai_daily_cap', to_jsonb(p_total_cap))
  on conflict (key) do update set value = excluded.value, updated_at = now();

  perform public.admin_log_event('ai_limits_changed', 'settings:ai_daily_cap',
    left('reason: ' || btrim(p_reason) || '; one person a day: ' || v_old_user || ' -> ' || p_user_cap
         || '; whole app a day: ' || v_old_total || ' -> ' || p_total_cap, 300));
  return jsonb_build_object('user_cap', p_user_cap, 'total_cap', p_total_cap, 'at', now());
end;
$$;

-- ---- Staff: stop or allow the AI for one person -----------------------------------------------------------------
create or replace function public.admin_set_ai_blocked(p_user uuid, p_blocked boolean, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
begin
  if not private.is_admin() or not private.staff_can(auth.uid(), 'admin') then
    raise exception 'Only a full admin can stop the AI for a person' using errcode = '42501';
  end if;
  if p_user is null or p_blocked is null then raise exception 'Say who, and stop or allow'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give a reason'; end if;
  if p_blocked and not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'No such person';
  end if;

  if p_blocked then
    insert into private.day_counts (name, day, key, n) values ('ai_blocked', private.ai_block_day(), p_user::text, 1)
    on conflict (name, day, key) do update set n = 1;
  else
    delete from private.day_counts where name = 'ai_blocked' and day = private.ai_block_day() and key = p_user::text;
  end if;

  perform public.admin_log_event(case when p_blocked then 'ai_user_blocked' else 'ai_user_allowed' end,
    'profiles:' || p_user::text, left('reason: ' || btrim(p_reason), 300));
  return jsonb_build_object('user_id', p_user, 'blocked', p_blocked, 'at', now());
end;
$$;

revoke all on function public.admin_ai_usage(), public.admin_set_ai_helper(boolean, text),
  public.admin_set_ai_limits(integer, integer, text), public.admin_set_ai_blocked(uuid, boolean, text)
  from public, anon;
grant execute on function public.admin_ai_usage(), public.admin_set_ai_helper(boolean, text),
  public.admin_set_ai_limits(integer, integer, text), public.admin_set_ai_blocked(uuid, boolean, text)
  to authenticated;
