-- 380: the database's admin idle check can no longer refuse a staff member who is busy in the panel
-- (admin end to end, plan task 1.41; found 9 Dec 2026 when the owner's dashboard failed with "Admins only").
--
-- private.admin_session_ok() judges "idle" from auth.sessions.updated_at / refreshed_at. Those move only when the
-- access token is refreshed, about once an hour. Since 261 the idle limit is 30 minutes, so from minute 30 to
-- minute 60 after every sign-in or refresh the database treated a busy admin as idle: every admin read and action
-- said "Admins only" (the dashboard failed as a whole page).
--
-- The owner's 30-minute idle sign-out is unchanged: the panel enforces it on every request with its own signed
-- activity cookie (src/middleware.ts in the admin repo). The database's check is the second layer for a token used
-- outside the panel, and it cannot see anything finer than one token refresh, so its idle window is now at least
-- 65 minutes (one token lifetime plus 5). The 12-hour limit and everything else are unchanged.
--
-- Add-only (create or replace), safe to run twice.

create or replace function private.admin_session_ok()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_claims jsonb;
  v_sid    uuid;
  v_s      record;
  v_hours  integer := greatest(1, least(24, private.setting_num('admin_session_hours', 12)::integer));
  -- At least 65: the database sees activity only when the token is refreshed (about hourly). The panel's own
  -- idle sign-out (admin_session_idle_minutes, 30) is enforced in the panel on every request.
  v_idle   integer := greatest(65, least(24 * 60, private.setting_num('admin_session_idle_minutes', 90)::integer));
begin
  begin
    v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  exception when others then
    return false;
  end;
  if v_claims is null or coalesce(v_claims ->> 'session_id', '') = '' then
    return true;
  end if;
  begin
    v_sid := (v_claims ->> 'session_id')::uuid;
  exception when others then
    return false;
  end;

  select s.created_at, s.updated_at, s.refreshed_at into v_s from auth.sessions s where s.id = v_sid;
  if not found then return false; end if;
  if v_s.created_at < now() - make_interval(hours => v_hours) then return false; end if;
  if greatest(v_s.created_at,
              coalesce(v_s.updated_at, v_s.created_at),
              coalesce(v_s.refreshed_at at time zone 'UTC', v_s.created_at))
     < now() - make_interval(mins => v_idle) then
    return false;
  end if;
  return true;
end;
$$;

comment on function private.admin_session_ok() is
  'H37 (229, 380): an admin token''s session must exist, be under admin_session_hours old and refreshed within '
  'max(65, admin_session_idle_minutes) minutes. The panel enforces the shorter idle sign-out itself.';
