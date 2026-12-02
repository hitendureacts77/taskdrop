-- 281: WhatsApp sign-in where the person sends the message (plan S.6, docs/design/whatsapp-signin/DESIGN.md).
--
-- 1. public.whatsapp_signins: one row per "Continue with WhatsApp". Written and read only by the phone-auth and
--    whatsapp-webhook functions (service role). Row rules on with no policies, like auth_codes (migration 005), so
--    no app can read or forge a row. Holds the hash of the poll secret, never the secret.
--    New table rule (docs/DB_TIDY_PLAN.md): a new kind of thing people create, and short-lived like a log, so it
--    gets a keep-time in run_housekeeping in this same migration (rows older than a day are deleted).
-- 2. app_controls.signin_whatsapp: the admin switch, off by default. get_app_controls answers it as the AND of the
--    'all' row and the platform row. The column defaults to true (as every other switch, migration 092) and the
--    'all' row is set off, so a platform row only ever adds a restriction and turning on 'all' turns it on everywhere.
-- 3. get_app_controls() as left by 261, plus 'signin_whatsapp' (same signature, nothing else changes).
-- 4. admin_set_app_control() as left by 127, plus signin_whatsapp as a boolean switch (full admin, no authenticator
--    code: it opens a sign-in door, like signin_phone).
-- 5. run_housekeeping() as left by 275, plus one delete at the end (whatsapp_signins, a day).
--
-- Adds only. Forward-only.

-- ============================================================================================
-- 1. The table
-- ============================================================================================

create table if not exists public.whatsapp_signins (
  id            uuid primary key default gen_random_uuid(),
  ref           text not null unique,         -- 8 chars, alphabet without 0/O/1/I/L (about 40 bits)
  secret_hash   text not null,                -- sha256 hex of the 32-byte poll secret; the secret lives only on the device
  status        text not null default 'waiting' check (status in ('waiting', 'verified', 'used')),
  phone         text,                         -- 10 digits, set by the webhook
  wa_message_id text,                         -- Meta's message id, so a redelivered webhook does nothing twice
  ip            text,                         -- for the start limit
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,         -- created_at + 10 minutes
  verified_at   timestamptz
);

create index if not exists whatsapp_signins_ip_created_idx on public.whatsapp_signins (ip, created_at);
create index if not exists whatsapp_signins_wa_message_idx on public.whatsapp_signins (wa_message_id)
  where wa_message_id is not null;
create index if not exists whatsapp_signins_created_idx on public.whatsapp_signins (created_at);

alter table public.whatsapp_signins enable row level security;
revoke all on table public.whatsapp_signins from public, anon, authenticated;
grant all on table public.whatsapp_signins to service_role;

comment on table public.whatsapp_signins is
  'WhatsApp sign-in (plan S.6, migration 281): one row per Continue with WhatsApp. Only the phone-auth and whatsapp-webhook functions (service role) touch it; no app role can read it. Kept a day (run_housekeeping).';

-- ============================================================================================
-- 2. The switch
-- ============================================================================================

-- Default true, like every other switch, so the platform rows (which only ever restrict) start on; the 'all' row is
-- then switched off below and is the one switch that matters. The 'all' row already exists (migration 092 inserts
-- all four rows, and platform is the primary key), so the default can never bring back an 'all' row that is on.
alter table public.app_controls add column if not exists signin_whatsapp boolean not null default true;

update public.app_controls set signin_whatsapp = false where platform = 'all';

-- Should the 'all' row ever be missing, get_app_controls reads the switch as off (coalesce ..., false).

comment on column public.app_controls.signin_whatsapp is
  'WhatsApp sign-in (plan S.6, migration 281). The all row starts off (the switch); platform rows start on and can only switch it off.';

-- ============================================================================================
-- 3. get_app_controls as left by 261, plus signin_whatsapp
-- ============================================================================================

create or replace function public.get_app_controls(p_platform text default null, p_version text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_platform text := lower(nullif(btrim(p_platform), ''));
  v_version  text := nullif(btrim(p_version), '');
  v_all      public.app_controls;
  v_plat     public.app_controls;
  v_min      text;
  v_banner   public.app_controls;
begin
  if v_platform is null or v_platform not in ('web', 'android', 'ios') then
    v_platform := null;
  end if;
  -- Each part must fit a Postgres int (version_lt casts to int[]).
  if v_version is not null and v_version !~ '^[0-9]{1,6}(\.[0-9]{1,6}){0,2}$' then
    v_version := null;
  end if;

  select * into v_all from public.app_controls where platform = 'all';
  if v_platform is not null then
    select * into v_plat from public.app_controls where platform = v_platform;
  end if;

  -- The higher of the two minimum versions.
  v_min := case
    when v_all.min_version is null then v_plat.min_version
    when v_plat.min_version is null then v_all.min_version
    when private.version_lt(v_all.min_version, v_plat.min_version) then v_plat.min_version
    else v_all.min_version
  end;

  -- A banner counts while it has text and has not ended; the platform's own wins.
  v_banner := case
    when coalesce(btrim(v_plat.banner_text), '') <> ''
         and (v_plat.banner_ends_at is null or v_plat.banner_ends_at > now()) then v_plat
    when coalesce(btrim(v_all.banner_text), '') <> ''
         and (v_all.banner_ends_at is null or v_all.banner_ends_at > now()) then v_all
    else null
  end;

  return jsonb_build_object(
    'platform',            v_platform,
    'maintenance',         coalesce(v_all.maintenance, false) or coalesce(v_plat.maintenance, false),
    'maintenance_message', case when coalesce(v_plat.maintenance, false)
                                then coalesce(v_plat.maintenance_message, v_all.maintenance_message)
                                else coalesce(v_all.maintenance_message, v_plat.maintenance_message) end,
    'min_version',         v_min,
    'update_required',     v_version is not null and v_min is not null and private.version_lt(v_version, v_min),
    'update_url',          coalesce(v_plat.update_url, v_all.update_url),
    'signups_open',        coalesce(v_all.signups_open, true)    and coalesce(v_plat.signups_open, true),
    'signin_phone',        coalesce(v_all.signin_phone, true)    and coalesce(v_plat.signin_phone, true),
    'signin_google',       coalesce(v_all.signin_google, true)   and coalesce(v_plat.signin_google, true),
    'signin_apple',        coalesce(v_all.signin_apple, true)    and coalesce(v_plat.signin_apple, true),
    'signin_password',     coalesce(v_all.signin_password, true) and coalesce(v_plat.signin_password, true),
    'posting',             coalesce(v_all.posting, true)         and coalesce(v_plat.posting, true),
    'bidding',             coalesce(v_all.bidding, true)         and coalesce(v_plat.bidding, true),
    'topups',              coalesce(v_all.topups, true)          and coalesce(v_plat.topups, true),
    'withdrawals',         coalesce(v_all.withdrawals, true)     and coalesce(v_plat.withdrawals, true),
    'promotions',          coalesce(v_all.promotions, true)      and coalesce(v_plat.promotions, true),
    'chat_photos',         coalesce(v_all.chat_photos, true)     and coalesce(v_plat.chat_photos, true),
    'require_phone_verified', coalesce(v_all.require_phone_verified, false) or coalesce(v_plat.require_phone_verified, false),
    -- Only the 'all' row decides; a missing row reads as staging, the safe side.
    'environment',         coalesce(v_all.environment, 'staging'),
    'banner_text',         case when v_banner.platform is null then null else btrim(v_banner.banner_text) end,
    'banner_level',        case when v_banner.platform is null then null else v_banner.banner_level end,
    'banner_link',         case when v_banner.platform is null then null else v_banner.banner_link end,
    -- Migration 149: the public-cache switches (settings.public_cache). Off unless set to true.
    'public_cache_app',       private.public_cache_on('app'),
    'public_cache_snapshots', private.public_cache_on('snapshots'),
    'public_cache_memo',      private.public_cache_on('memo'),
    -- Migration 261: the walkthrough video link and the launch areas (migration 260).
    'walkthrough_url',        (select nullif(btrim(s.value #>> '{}'), '') from public.settings s where s.key = 'walkthrough_video_url'),
    'launch_areas',           private.launch_areas_public(),
    -- Migration 281: WhatsApp sign-in. Off unless the 'all' row is on; a platform row can only switch it off.
    'signin_whatsapp',        coalesce(v_all.signin_whatsapp, false) and coalesce(v_plat.signin_whatsapp, true)
  );
end;
$$;
revoke all on function public.get_app_controls(text, text) from public;
grant execute on function public.get_app_controls(text, text) to anon, authenticated, service_role;

-- ============================================================================================
-- 4. admin_set_app_control as left by 127, plus signin_whatsapp
-- ============================================================================================

create or replace function public.admin_set_app_control(p_platform text, p_changes jsonb, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor   uuid := auth.uid();
  v_claims  jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  v_bools   constant text[] := array['maintenance', 'signups_open', 'signin_phone', 'signin_google', 'signin_apple',
                                     'signin_password', 'signin_whatsapp', 'posting', 'bidding', 'topups', 'withdrawals',
                                     'promotions', 'chat_photos', 'require_phone_verified'];
  v_texts   constant text[] := array['maintenance_message', 'min_version', 'update_url', 'banner_text',
                                     'banner_level', 'banner_link', 'banner_ends_at'];
  v_money   constant text[] := array['topups', 'withdrawals'];
  -- Switches that need the authenticator code: the money ones, and the environment.
  v_gated   constant text[] := array['topups', 'withdrawals', 'environment'];
  v_old     jsonb;
  v_new     jsonb;
  v_changed text[] := '{}';
  v_detail  text := '';
  v_mfa     boolean;
  v_key     text;
  v_val     jsonb;
  v_row     public.app_controls;
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  if p_platform is null or p_platform not in ('all', 'web', 'android', 'ios') then
    raise exception 'Unknown platform %', p_platform;
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'Changes must be an object of switch names and values';
  end if;

  select to_jsonb(c) into v_old from public.app_controls c where c.platform = p_platform;
  if v_old is null then raise exception 'No controls row for %', p_platform; end if;

  -- Validate every key and value; collect what actually changes.
  for v_key, v_val in select * from jsonb_each(p_changes) loop
    if v_key = any (v_bools) then
      if jsonb_typeof(v_val) <> 'boolean' then raise exception '% must be true or false', v_key; end if;
    elsif v_key = 'environment' then
      if p_platform <> 'all' then raise exception 'environment is set on the all row only'; end if;
      if jsonb_typeof(v_val) <> 'string' or (v_val #>> '{}') not in ('staging', 'production') then
        raise exception 'environment is staging or production';
      end if;
    elsif v_key = any (v_texts) then
      if jsonb_typeof(v_val) not in ('string', 'null') then raise exception '% must be text or null', v_key; end if;
      if jsonb_typeof(v_val) = 'string' then
        -- text is stored trimmed; blank clears it
        v_val := case when btrim(v_val #>> '{}') = '' then 'null'::jsonb else to_jsonb(btrim(v_val #>> '{}')) end;
        p_changes := jsonb_set(p_changes, array[v_key], v_val);
      end if;
      if jsonb_typeof(v_val) = 'string' then
        case v_key
          when 'min_version' then
            -- Each number must fit a Postgres int (version_lt casts to int[]).
            if (v_val #>> '{}') !~ '^[0-9]{1,6}(\.[0-9]{1,6}){0,2}$' then
              raise exception 'min_version looks like 1.2.0 (each number up to 6 digits)';
            end if;
          when 'banner_level' then
            if (v_val #>> '{}') not in ('info', 'warning', 'critical') then
              raise exception 'banner_level is info, warning or critical';
            end if;
          when 'update_url', 'banner_link' then
            if (v_val #>> '{}') !~ '^https://' then raise exception '% must start with https://', v_key; end if;
          when 'banner_ends_at' then
            perform (v_val #>> '{}')::timestamptz; -- raises on a bad date
          else null;
        end case;
      elsif v_key = 'banner_level' then
        raise exception 'banner_level is info, warning or critical';
      end if;
    else
      raise exception 'Unknown control %', v_key;
    end if;

    if v_old -> v_key is distinct from v_val
       and not (v_key = 'banner_ends_at' and jsonb_typeof(v_val) = 'string'
                and (v_old ->> v_key) is not null
                and (v_old ->> v_key)::timestamptz = (v_val #>> '{}')::timestamptz) then
      v_changed := v_changed || v_key;
      v_detail := v_detail || format('; %s: %s -> %s', v_key, coalesce(left(v_old ->> v_key, 40), 'null'),
                                     coalesce(left(v_val #>> '{}', 40), 'null'));
    end if;
  end loop;

  select to_jsonb(c) into v_new from public.app_controls c where c.platform = p_platform;
  if cardinality(v_changed) = 0 then
    return v_new; -- nothing to do, nothing to log
  end if;

  -- Who may: money switches need money (full admin or finance); the rest, the
  -- environment included, need a full admin. Money switches and the environment
  -- also need the authenticator code.
  if exists (select 1 from unnest(v_changed) k where k <> all (v_money)) then
    if not private.staff_can(v_actor, 'admin') then
      raise exception 'Your staff role (%) can''t do this. Ask a full admin.', private.staff_role(v_actor)
        using errcode = '42501';
    end if;
  elsif not private.staff_can(v_actor, 'money') then
    raise exception 'Your staff role (%) can''t do this. Ask a full admin.', private.staff_role(v_actor)
      using errcode = '42501';
  end if;
  if v_changed && v_gated then
    select s.value = 'true'::jsonb into v_mfa from public.settings s where s.key = 'admin_require_mfa';
    if coalesce(v_mfa, true) and coalesce(v_claims ->> 'aal', '') <> 'aal2' then
      raise exception 'Verify your authenticator code first (Security page in the admin panel)'
        using errcode = '42501';
    end if;
  end if;

  v_new := v_old || (select coalesce(jsonb_object_agg(k, p_changes -> k), '{}'::jsonb) from unnest(v_changed) k);
  select * into v_row from jsonb_populate_record(null::public.app_controls, v_new);

  update public.app_controls c set
    maintenance = v_row.maintenance, maintenance_message = v_row.maintenance_message,
    min_version = v_row.min_version, update_url = v_row.update_url,
    signups_open = v_row.signups_open, signin_phone = v_row.signin_phone, signin_google = v_row.signin_google,
    signin_apple = v_row.signin_apple, signin_password = v_row.signin_password,
    signin_whatsapp = v_row.signin_whatsapp,
    posting = v_row.posting, bidding = v_row.bidding, topups = v_row.topups, withdrawals = v_row.withdrawals,
    promotions = v_row.promotions, chat_photos = v_row.chat_photos,
    require_phone_verified = v_row.require_phone_verified,
    environment = v_row.environment,
    banner_text = v_row.banner_text, banner_level = v_row.banner_level, banner_link = v_row.banner_link,
    banner_ends_at = v_row.banner_ends_at,
    updated_by = v_actor, updated_at = now()
  where c.platform = p_platform
  returning * into v_row;

  perform public.admin_log_event(
    'app_control_changed',
    'app_controls:' || p_platform,
    left(coalesce('reason: ' || left(nullif(btrim(p_reason), ''), 100), 'no reason given') || v_detail, 500));

  return to_jsonb(v_row);
end;
$$;
revoke all on function public.admin_set_app_control(text, jsonb, text) from public, anon;
grant execute on function public.admin_set_app_control(text, jsonb, text) to authenticated;

-- ============================================================================================
-- 5. run_housekeeping as left by 275, plus whatsapp_signins (kept a day)
-- ============================================================================================

create or replace function public.run_housekeeping()
returns jsonb language plpgsql security definer set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_rate integer; v_pw integer; v_codes integer; v_sends integer; v_places integer; v_notes integer;
  v_live integer; v_ads integer; v_runs integer; v_cron integer; v_counts integer; v_tickets integer;
  v_wa integer;
begin
  perform private.assert_service_caller();

  delete from private.api_rate where window_start < now() - interval '1 hour';
  get diagnostics v_rate = row_count;

  delete from public.password_attempts where at < now() - interval '30 days';
  get diagnostics v_pw = row_count;

  delete from public.auth_codes where expires_at < now() - interval '1 day';
  get diagnostics v_codes = row_count;

  delete from public.auth_send_log where window_started_at < now() - interval '1 day';
  get diagnostics v_sends = row_count;

  delete from public.places_quota where window_started_at < now() - interval '1 day';
  get diagnostics v_places = row_count;

  delete from public.notifications where created_at < now() - interval '90 days';
  get diagnostics v_notes = row_count;

  delete from public.admin_live_events e
   using (select x.id from public.admin_live_events x
           where x.created_at < now() - interval '30 days'
           order by x.created_at
           limit 5000
           for update skip locked) old
   where e.id = old.id;
  get diagnostics v_live = row_count;

  delete from public.ad_events e
   using (select x.id from public.ad_events x
           where x.cost_minor = 0
             and x.created_at < now() - make_interval(days => greatest(private.setting_num('ad_events_keep_days', 180)::integer, 7))
           order by x.created_at
           limit 5000
           for update skip locked) old
   where e.id = old.id;
  get diagnostics v_ads = row_count;

  -- Our own record of every timed job: the watchdog looks back at most a day.
  delete from private.job_runs r
   using (select x.id from private.job_runs x
           where x.started_at < now() - interval '30 days'
           order by x.started_at
           limit 5000) old
   where r.id = old.id;
  get diagnostics v_runs = row_count;

  -- pg_cron's own log duplicates private.job_runs; a week is enough to read a failure.
  delete from cron.job_run_details d
   using (select x.runid from cron.job_run_details x
           where x.start_time < now() - interval '7 days'
           order by x.start_time
           limit 5000) old
   where d.runid = old.runid;
  get diagnostics v_cron = row_count;

  -- Safety net: the cap functions trim their own rows each day.
  delete from private.day_counts where day < current_date - 60;
  get diagnostics v_counts = row_count;

  delete from private.push_tickets where sent_at < now() - interval '1 day';
  get diagnostics v_tickets = row_count;

  -- WhatsApp sign-ins (migration 281) live 10 minutes (15 more to finish an account); a day is plenty.
  delete from public.whatsapp_signins where created_at < now() - interval '1 day';
  get diagnostics v_wa = row_count;

  return jsonb_build_object(
    'api_rate', v_rate, 'password_attempts', v_pw, 'auth_codes', v_codes,
    'auth_send_log', v_sends, 'places_quota', v_places, 'notifications', v_notes,
    'admin_live_events', v_live, 'ad_events', v_ads,
    'job_runs', v_runs, 'cron_job_run_details', v_cron, 'day_counts', v_counts,
    'push_tickets', v_tickets, 'whatsapp_signins', v_wa);
end;
$$;
