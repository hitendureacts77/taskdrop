-- The direct database door stays shut (migrations 312 and 312b; holes H3, H52, H83, H13).
--
--   G-01  PostgREST runs private.require_gateway() before every request, and the /rest/v1/ schema
--         description is off (the same two settings production's first day checks).
--   G-02  No public table is in the realtime publication (live updates are the private pings).
--   G-03  The gateway check refuses a caller without the header or with a wrong one, and lets our own
--         server through (the header with the Vault's secret, or the service role).
--   G-04  payout_upi is readable by nobody but the owner role; every other profiles column stays
--         readable by signed-in people, so the api's reads keep working. A column added to profiles
--         later fails here until a migration grants it (after it is decided in api/columns.ts).
--
-- Changes no data (everything runs inside a transaction that is rolled back). Never prints the secret.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/gateway_lockdown.test.sql

begin;

create or replace function pg_temp.gw_as(p_role text, p_headers jsonb) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    case when p_role is null then '' else json_build_object('sub', gen_random_uuid(), 'role', p_role)::text end, true);
  perform set_config('request.headers', coalesce(p_headers, '{}'::jsonb)::text, true);
end;
$$;

-- true when the gateway check refuses the current request settings.
create or replace function pg_temp.gw_refused() returns boolean
language plpgsql as $$
begin
  perform private.require_gateway();
  return false;
exception when insufficient_privilege then
  return true;
end;
$$;

-- true when the statement is refused for the current role.
create or replace function pg_temp.gw_denied(p_sql text) returns boolean
language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when insufficient_privilege then
  return true;
end;
$$;

do $$
declare
  v_cfg    text[] := (select rolconfig from pg_roles where rolname = 'authenticator');
  v_secret text;
  v_bad    text;
begin
  -- ---- G-01 ------------------------------------------------------------------------------------
  if not ('pgrst.db_pre_request=private.require_gateway' = any (coalesce(v_cfg, '{}'))) then
    raise exception 'FAIL G-01: PostgREST does not run private.require_gateway() first: the public key reaches the database directly (H3)';
  end if;
  if not ('pgrst.openapi_mode=disabled' = any (coalesce(v_cfg, '{}'))) then
    raise exception 'FAIL G-01: /rest/v1/ still describes every table and column';
  end if;

  -- ---- G-02 ------------------------------------------------------------------------------------
  select string_agg(tablename, ', ') into v_bad
    from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public';
  if v_bad is not null then
    raise exception 'FAIL G-02: public tables in the realtime publication send raw row changes: %', v_bad;
  end if;

  -- ---- G-03 ------------------------------------------------------------------------------------
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'API_GATEWAY_SECRET' limit 1;
  if v_secret is null then
    raise exception 'FAIL G-03: the Vault has no API_GATEWAY_SECRET, so our own server could not pass the gateway';
  end if;

  perform pg_temp.gw_as(null, null);
  if not pg_temp.gw_refused() then raise exception 'FAIL G-03: a signed-out request without the header passes the gateway'; end if;
  perform pg_temp.gw_as('anon', null);
  if not pg_temp.gw_refused() then raise exception 'FAIL G-03: the public key alone passes the gateway'; end if;
  perform pg_temp.gw_as('authenticated', null);
  if not pg_temp.gw_refused() then raise exception 'FAIL G-03: a signed-in request without the header passes the gateway (H52)'; end if;
  perform pg_temp.gw_as('authenticated', jsonb_build_object('x-taskdrop-gateway', 'not-the-secret'));
  if not pg_temp.gw_refused() then raise exception 'FAIL G-03: a wrong gateway header passes'; end if;
  perform pg_temp.gw_as('authenticated', jsonb_build_object('x-taskdrop-gateway', ''));
  if not pg_temp.gw_refused() then raise exception 'FAIL G-03: an empty gateway header passes'; end if;

  perform pg_temp.gw_as('authenticated', jsonb_build_object('x-taskdrop-gateway', v_secret));
  if pg_temp.gw_refused() then raise exception 'FAIL G-03: the api''s own header is refused, so every signed-in call would fail'; end if;
  perform pg_temp.gw_as('anon', jsonb_build_object('x-taskdrop-gateway', v_secret));
  if pg_temp.gw_refused() then raise exception 'FAIL G-03: app-config''s own header is refused'; end if;
  perform pg_temp.gw_as('service_role', null);
  if pg_temp.gw_refused() then raise exception 'FAIL G-03: the service role is refused, so webhooks and jobs would fail'; end if;

  -- PostgREST runs the check as the request's role.
  if not has_function_privilege('anon', 'private.require_gateway()', 'EXECUTE')
     or not has_function_privilege('authenticated', 'private.require_gateway()', 'EXECUTE') then
    raise exception 'FAIL G-03: the request roles cannot run private.require_gateway(), so every request would fail';
  end if;
  perform pg_temp.gw_as(null, null);

  -- ---- G-04 ------------------------------------------------------------------------------------
  if has_column_privilege('authenticated', 'public.profiles', 'payout_upi', 'SELECT')
     or has_column_privilege('anon', 'public.profiles', 'payout_upi', 'SELECT') then
    raise exception 'FAIL G-04: payout_upi is readable by signed-in or signed-out people (H13)';
  end if;
  if exists (select 1 from information_schema.role_table_grants
              where table_schema = 'public' and table_name = 'profiles'
                and grantee in ('authenticated', 'anon', 'PUBLIC') and privilege_type = 'SELECT') then
    raise exception 'FAIL G-04: a table-wide SELECT on profiles is back, which reopens payout_upi (H13)';
  end if;
  if has_any_column_privilege('anon', 'public.profiles', 'SELECT') then
    raise exception 'FAIL G-04: the signed-out role can read profiles';
  end if;
  select string_agg(column_name, ', ') into v_bad
    from information_schema.columns
   where table_schema = 'public' and table_name = 'profiles'
     and column_name not in ('payout_upi', 'sessions_revoked_at', 'sessions_keep_session') -- server only (312b, 403)
     and not has_column_privilege('authenticated', 'public.profiles', column_name, 'SELECT');
  if v_bad is not null then
    raise exception 'FAIL G-04: signed-in people cannot read profiles column(s) %: decide them in api/columns.ts and grant select in a migration', v_bad;
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  if not pg_temp.gw_denied('select payout_upi from public.profiles limit 1') then
    raise exception 'FAIL G-04: a signed-in caller reads payout_upi';
  end if;
  if not pg_temp.gw_denied('select * from public.profiles limit 1') then
    raise exception 'FAIL G-04: a signed-in caller reads every column of profiles';
  end if;
  if pg_temp.gw_denied('select id, display_name, referral_code, weekly_goal_minor, earn_goal from public.profiles limit 1') then
    raise exception 'FAIL G-04: a signed-in caller cannot read the columns the api asks for';
  end if;
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

rollback;
