-- 312: the direct database door closes on staging too (holes H3, H52, H83; plan task 3.9).
--
-- The same lockdown production gets on its first day (supabase/lockdown/gateway_only.sql, run by
-- scripts/production-first-day.mjs, task 5.9), now as a migration, so staging and production end up
-- identical and stay that way. Owner decision, 3 Dec 2026.
--
-- What changes:
--   1. PostgREST runs private.require_gateway() (migration 083) before every request. A request that
--      carries neither the service role nor the x-taskdrop-gateway header with the Vault's
--      API_GATEWAY_SECRET -- i.e. anyone holding only the public key, signed in or not -- is refused
--      with "Not allowed" before it touches a table or a database function.
--   2. The schema description at /rest/v1/ (every table and column) is no longer served.
--   3. No public table is in the supabase_realtime publication, so no raw row change is ever sent
--      out; live updates are the private broadcast pings (apps/mobile/src/lib/live.ts, the admin's
--      `admin:live` channel), which do not use the publication.
--
-- Who is NOT affected (checked 3 Dec, see the PR):
--   - the `api` function and the razorpay, razorpayx-payouts and app-config functions: their
--     caller-scoped clients send the header (supabase/functions/_shared/gateway.ts, which reads
--     API_GATEWAY_SECRET from the same Vault this check reads);
--   - every service-role client (webhooks, Inngest, money, sign-in functions, the admin's helpers);
--   - the admin panel: its signed-in server client sends the header (taskdrop-admin
--     src/lib/supabase/server.ts; its Vercel build refuses to deploy without API_GATEWAY_SECRET);
--   - Supabase Auth, Storage and Realtime: separate services that do not go through PostgREST;
--   - the app: it reaches data only through `api` (npm run check:gateway).
--
-- Safe to run again, and safe on production, which may already hold every one of these settings
-- from its first-day run: each statement only sets what is already right.
--
-- To undo (by hand, only in an emergency; it reopens H3):
--   alter role authenticator reset pgrst.db_pre_request;
--   alter role authenticator reset pgrst.openapi_mode;
--   notify pgrst, 'reload config';

do $$
begin
  -- Without the check or the secret it compares against, switching on would refuse our own server
  -- too. Migration 083 creates both; stop loudly here rather than lock everyone out.
  if to_regprocedure('private.require_gateway()') is null then
    raise exception '312: private.require_gateway() is missing (migration 083); the lockdown was not switched on';
  end if;
  if not exists (select 1 from vault.secrets where name = 'API_GATEWAY_SECRET') then
    raise exception '312: the Vault has no API_GATEWAY_SECRET (migration 083); the lockdown was not switched on';
  end if;
end;
$$;

-- 1 + 2. The same two settings production's first day sets (scripts/lib/prod-safety.mjs GATEWAY_CONFIG).
alter role authenticator set pgrst.db_pre_request = 'private.require_gateway';
alter role authenticator set pgrst.openapi_mode = 'disabled';
notify pgrst, 'reload config';

-- 3. No raw row changes leave the database. gateway_only.sql names messages and notifications (the
-- two that were ever added); this removes any public table, so the production check
-- realtime_public_tables = 0 holds here too.
do $$
declare
  r record;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    for r in
      select schemaname, tablename from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public'
    loop
      execute format('alter publication supabase_realtime drop table %I.%I', r.schemaname, r.tablename);
    end loop;
  end if;
end;
$$;
