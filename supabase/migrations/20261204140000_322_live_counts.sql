-- 322: live_counts -- the real numbers on the sign-in page (review I2, 3 Dec 2026).
--
-- The sign-in page used to show only made-up cards. It now shows three real numbers for a rough area:
-- open tasks, workers active now, and the top pay posted today. The app sends a point rounded to about
-- 10 km (or nothing), never an exact place.
--
--   * A point inside an active launch area (migration 260) counts that whole area and names it
--     ("Live in Hyderabad"). A point outside every area counts 25 km around it, with no name. No point
--     counts all of India.
--   * Open tasks: open requests with a pin in the area, plus remote ones (anyone anywhere can take those).
--   * Active now: people who offer work (skills set, set up) seen in the last 3 minutes, as nearby_pulse
--     counts them (migration 140).
--   * Top pay today: the highest budget among requests posted since midnight (India time) in the area.
--
-- Each number is null below 3, so a near-empty area never points at one task or one person. Counts only:
-- no task, place, name or person leaves the function. Signed out, it runs through the api's guest path
-- with the service key (rate-limited there); signed in, as the caller. Never callable with the anon key
-- directly, which would skip the guest limiter.
--
-- Same rules as every migration before Phase 9: only adds.

create or replace function public.live_counts(p_lat double precision default null, p_lng double precision default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_today  timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_area   text;
  v_lat    double precision;
  v_lng    double precision;
  v_radius double precision;
  v_cos    double precision;
  v_dlat   double precision;
  v_open   bigint;
  v_active bigint;
  v_posted bigint;
  v_top    bigint;
begin
  if (p_lat is null) <> (p_lng is null)
     or (p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180)) then
    raise exception 'Pick your area first';
  end if;

  if p_lat is not null then
    -- The launch area the point is in (the nearest centre when areas overlap).
    select a.name, a.lat, a.lng, a.radius_km::double precision
      into v_area, v_lat, v_lng, v_radius
      from public.launch_areas a
     where a.active
       and 111.32 * sqrt(power(a.lat - p_lat, 2) + power((a.lng - p_lng) * greatest(cos(radians(p_lat)), 0.01), 2)) <= a.radius_km
     order by 111.32 * sqrt(power(a.lat - p_lat, 2) + power((a.lng - p_lng) * greatest(cos(radians(p_lat)), 0.01), 2))
     limit 1;
    if v_area is null then
      -- Outside every area: 25 km around the point, rounded to about 10 km like the app sends it.
      v_lat := round(p_lat::numeric, 1)::double precision;
      v_lng := round(p_lng::numeric, 1)::double precision;
      v_radius := 25;
    end if;
    v_cos  := greatest(cos(radians(v_lat)), 0.01);
    v_dlat := v_radius / 111.32;
  end if;

  select count(*) into v_open
    from public.tasks t
   where t.status = 'OPEN'
     and t.kind = 'request'
     and (t.due_at is null or t.due_at > now())
     and (v_lat is null
          or t.loc_lat is null
          or (t.loc_lat between v_lat - v_dlat and v_lat + v_dlat
              and 111.32 * sqrt(power(t.loc_lat - v_lat, 2) + power((t.loc_lng - v_lng) * v_cos, 2)) <= v_radius))
     and not private.task_is_hidden(t.id);

  select count(*) into v_active
    from public.profiles p
   where p.last_seen_at > now() - interval '3 minutes'
     and p.deleted_at is null
     and p.onboarded_at is not null
     and p.skills <> '{}'
     and (v_lat is null
          or (p.loc_lat between v_lat - v_dlat and v_lat + v_dlat
              and 111.32 * sqrt(power(p.loc_lat - v_lat, 2) + power((p.loc_lng - v_lng) * v_cos, 2)) <= v_radius));

  select count(*), max(t.benchmark_minor) into v_posted, v_top
    from public.tasks t
   where t.created_at >= v_today
     and t.kind = 'request'
     and t.status <> 'CANCELLED'
     and t.benchmark_minor > 0
     and (v_lat is null
          or t.loc_lat is null
          or (t.loc_lat between v_lat - v_dlat and v_lat + v_dlat
              and 111.32 * sqrt(power(t.loc_lat - v_lat, 2) + power((t.loc_lng - v_lng) * v_cos, 2)) <= v_radius))
     and not private.task_is_hidden(t.id);

  return jsonb_build_object(
    'area', v_area,
    'openTasks', case when v_open >= 3 then v_open end,
    'activeNow', case when v_active >= 3 then v_active end,
    'topPayTodayMinor', case when v_posted >= 3 then v_top end,
    'at', now()
  );
end;
$fn$;

revoke all on function public.live_counts(double precision, double precision) from public, anon;
grant execute on function public.live_counts(double precision, double precision) to authenticated, service_role;

comment on function public.live_counts(double precision, double precision) is
  'Sign-in page numbers (review I2): open tasks, workers active now, top pay today for a launch area, 25 km around a rough point, or all of India. Each null below 3. Counts only (migration 322).';
