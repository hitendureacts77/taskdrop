-- 358: admin switches for the user-app features that had none, and a database check on who may download
-- people and leads lists (plan task 1.41, area C: app controls and growth).
--
-- 1. Six new yes/no app controls, per platform like the others (migration 092), all ON by default so today's
--    app behaves exactly as before:
--      hunt          starting a new City Hunt
--      big_days      posting from the Big Days planner
--      crew          posting one task for more than one worker
--      repeat_tasks  setting a task to repeat; also pauses the automatic "post it again" when one finishes
--      emergency     the red Emergency button
--      reviews       writing a review
--    Each one stops people STARTING that thing. What is already running finishes: a Hunt runs out and still takes
--    finds, a crew keeps its chat, reviews already written stay on profiles. The api refuses the start
--    (supabase/functions/_shared/controls.ts argFeatures); get_app_controls hands the switches to the app so it can
--    hide the way in. Only a full admin can change them (admin_set_app_control), and every change is in the audit log.
--    Disputes have no switch on purpose: with money held, turning off the only way to report a problem would hurt
--    customers (pause all money instead). Auto-complete days, the cancel fine and the service fee are already the
--    settings review_window_days, post_start_cancel_penalty_pct and poster_service_fee_pct (Money & timing).
--
-- 2. admin_record_people_export: the panel's people and leads spreadsheets must be recorded before they are made, and
--    this refuses anyone but full admin, support and sales (staff who work with people). Viewer and finance get no file.
--
-- Forward only: adds columns and replaces functions; nothing is dropped or renamed.

alter table public.app_controls
  add column if not exists hunt         boolean not null default true,
  add column if not exists big_days     boolean not null default true,
  add column if not exists crew         boolean not null default true,
  add column if not exists repeat_tasks boolean not null default true,
  add column if not exists emergency    boolean not null default true,
  add column if not exists reviews      boolean not null default true;

comment on column public.app_controls.hunt is 'Off: nobody can start a new City Hunt. Running Hunts finish.';
comment on column public.app_controls.big_days is 'Off: nobody can post from the Big Days planner.';
comment on column public.app_controls.crew is 'Off: nobody can post one task for more than one worker.';
comment on column public.app_controls.repeat_tasks is 'Off: nobody can set a task to repeat, and finished repeating tasks are not posted again.';
comment on column public.app_controls.emergency is 'Off: the Emergency button is refused.';
comment on column public.app_controls.reviews is 'Off: nobody can write a new review. Reviews already written stay.';

-- ---- the merged controls, with the six new switches ---------------------------------------------------------------
create or replace function public.get_app_controls(p_platform text default null, p_version text default null)
returns jsonb
language plpgsql
stable security definer
set search_path to 'public', 'pg_temp'
as $function$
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
    -- Migration 358: the feature switches. On unless a row says off.
    'hunt',                coalesce(v_all.hunt, true)            and coalesce(v_plat.hunt, true),
    'big_days',            coalesce(v_all.big_days, true)        and coalesce(v_plat.big_days, true),
    'crew',                coalesce(v_all.crew, true)            and coalesce(v_plat.crew, true),
    'repeat_tasks',        coalesce(v_all.repeat_tasks, true)    and coalesce(v_plat.repeat_tasks, true),
    'emergency',           coalesce(v_all.emergency, true)       and coalesce(v_plat.emergency, true),
    'reviews',             coalesce(v_all.reviews, true)         and coalesce(v_plat.reviews, true),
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
$function$;

-- ---- the admin's setter knows the six new switches ----------------------------------------------------------------
create or replace function public.admin_set_app_control(p_platform text, p_changes jsonb, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_actor   uuid := auth.uid();
  v_claims  jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  v_bools   constant text[] := array['maintenance', 'signups_open', 'signin_phone', 'signin_google', 'signin_apple',
                                     'signin_password', 'signin_whatsapp', 'posting', 'bidding', 'topups', 'withdrawals',
                                     'promotions', 'chat_photos', 'require_phone_verified',
                                     -- 358
                                     'hunt', 'big_days', 'crew', 'repeat_tasks', 'emergency', 'reviews'];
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
    hunt = v_row.hunt, big_days = v_row.big_days, crew = v_row.crew, repeat_tasks = v_row.repeat_tasks,
    emergency = v_row.emergency, reviews = v_row.reviews,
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
$function$;

-- ---- one switch from the Everywhere row, for the database's own jobs -----------------------------------------------
-- A missing row, column or value means on: an outage of the switches must not switch a feature off.
create or replace function private.feature_on(p_key text)
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  select coalesce((select (to_jsonb(c) ->> p_key)::boolean from public.app_controls c where c.platform = 'all'), true);
$function$;
revoke all on function private.feature_on(text) from public, anon, authenticated;

-- ---- repeating tasks pause while the switch is off -----------------------------------------------------------------
create or replace function private.repeat_finished_task()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_step   interval := case new.repeat_every when 'month' then interval '1 month' else interval '7 days' end;
  v_due    timestamptz := coalesce(new.due_at, now()) + v_step;
  v_worker uuid := private.task_worker(new.id);
  v_where  public.task_private;
  v_new    uuid;
  v_told   uuid;
  -- A top-up raise can leave a total the count does not divide; the copy is then a price for the whole task.
  v_unit   text := case when new.price_unit <> 'task' and coalesce(new.price_qty, 0) > 0
                         and new.benchmark_minor % (new.price_qty * 100) = 0 then new.price_unit else 'task' end;
begin
  -- 333: never after a reported problem, and never for a suspended customer.
  if old.status = 'DISPUTED'
     or exists (select 1 from auth.users u where u.id = new.poster_id and u.banned_until > now()) then
    return new;
  end if;
  -- 358: the admin switched repeating tasks off. Tell the customer instead of posting it again silently.
  if not private.feature_on('repeat_tasks') then
    perform private.notify(new.poster_id, 'repeat_posted',
      'Not posted again: "' || left(new.title, 60) || '"',
      'Repeating tasks are paused on TaskDrop for now, so this task was not posted again. You can post it yourself any time.',
      new.id);
    return new;
  end if;
  while v_due < now() + interval '2 hours' loop
    v_due := v_due + v_step;
  end loop;
  select * into v_where from public.task_private where task_id = new.id;

  -- Finishing a job must never fail because its next copy could not be posted.
  begin
    insert into public.tasks (
      poster_id, pillar, title, description, benchmark_minor, time_limit_minutes, flag,
      media_kind, media_path, media_seconds, loc_label, loc_lat, loc_lng, category, skills,
      difficulty, assignment_mode, due_at, milestones, kind, topup_pct, live_answer,
      repeat_every, repeated_from, preferred_worker_id, want_photos, photos_public,
      price_unit, price_qty, idea_kind
    ) values (
      new.poster_id, new.pillar, new.title, new.description, new.benchmark_minor, new.time_limit_minutes, 'none',
      new.media_kind, new.media_path, new.media_seconds, new.loc_label,
      coalesce(v_where.loc_lat, new.loc_lat), coalesce(v_where.loc_lng, new.loc_lng),
      new.category, new.skills, new.difficulty, 'bids', v_due, new.milestones, new.kind,
      new.topup_pct, new.live_answer, new.repeat_every, new.id, v_worker, new.want_photos, new.photos_public,
      v_unit, case when v_unit = 'task' then null else new.price_qty end, new.idea_kind
    ) returning id, preferred_worker_id into v_new, v_told;

    if v_where.address is not null then
      update public.task_private set address = v_where.address where task_id = v_new;
    end if;

    perform private.notify(new.poster_id, 'repeat_posted',
      'Posted again: "' || left(new.title, 60) || '"',
      'Your repeating task is up for ' || to_char(v_due at time zone 'Asia/Kolkata', 'Dy DD Mon, HH12:MI AM')
        || case when v_told is null then '. It is open to everyone.'
                else '. It is open to everyone, and we told the worker who did it last.' end,
      v_new);
  exception when others then
    raise warning 'repeat_finished_task: could not post again for task %: %', new.id, sqlerrm;
  end;
  return new;
end;
$function$;

-- ---- people and leads spreadsheets: who may download them ----------------------------------------------------------
-- The panel calls this before it builds the file and gives up if it refuses. Full admin, support and sales work with
-- people and may export (contacts in the file are still masked by role in the panel); viewer and finance may not.
-- Writes the audit row itself, so the record and the check are one step.
create or replace function public.admin_record_people_export(p_target text, p_detail text default null)
returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_actor uuid := auth.uid();
begin
  if not private.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if v_actor is null or not private.staff_can(v_actor, 'people') then
    raise exception 'Your staff role (%) can''t download people or leads lists. Ask a full admin.',
      coalesce(private.staff_role(v_actor), 'none') using errcode = '42501';
  end if;
  insert into public.admin_audit_log (actor, actor_kind, action, target_table, target_id, detail)
  values (v_actor, 'admin', 'crm.export', 'event', left(coalesce(p_target, 'people'), 200), left(p_detail, 500));
end;
$function$;
revoke all on function public.admin_record_people_export(text, text) from public, anon;
grant execute on function public.admin_record_people_export(text, text) to authenticated;
