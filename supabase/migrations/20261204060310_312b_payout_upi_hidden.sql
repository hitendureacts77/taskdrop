-- 312b: the old column profiles.payout_upi is no longer readable by signed-in people (hole H13).
--
-- It has been empty on every row since migration 073 (payout_destinations replaced it), and the api
-- never asks for it (supabase/functions/api/columns.ts, PROFILE_PRIVATE). With the gateway lockdown
-- (312) nobody can ask for it directly either; this takes the right away as well, so it stays closed
-- even if the lockdown were ever reset.
--
-- A column grant cannot subtract from a table grant, so signed-in people's table-wide SELECT on
-- profiles becomes a SELECT on every decided column except payout_upi: the 23 public columns and the
-- 5 other owner-only ones of columns.ts (the same lists as supabase/tests/column_decisions.test.sql).
-- Checked 3 Dec: every profiles read in `api`, the other functions and the admin panel names its
-- columns and none names payout_upi; no view and no SECURITY INVOKER function reads a whole profile
-- row as the caller. Writes are unchanged (migration 073's column UPDATE grants stay as they are).
--
-- The signed-out role already has no right on profiles; it is revoked again here for certainty.
-- Safe to run again and safe on production: a column missing from a database is skipped.
--
-- A column added to profiles later is readable by signed-in people only once a migration grants it
-- (`grant select (new_col) on public.profiles to authenticated;`), after it is decided in columns.ts
-- and column_decisions.test.sql. supabase/tests/gateway_lockdown.test.sql fails until it is.

do $$
declare
  v_cols text[] := array[
    -- public (PROFILE_PUBLIC)
    'id', 'display_name', 'avatar_url', 'skills', 'loc_lat', 'loc_lng', 'loc_label',
    'poster_rating_avg', 'poster_rating_count', 'worker_rating_avg', 'worker_rating_count',
    'created_at', 'updated_at', 'onboarded_at', 'username', 'bio', 'languages', 'intent',
    'last_seen_at', 'live_until', 'worker_bio', 'worker_onboarded_at', 'deleted_at',
    -- owner only (PROFILE_PRIVATE without payout_upi); the api reads them on the person's own row
    'sessions_revoked_at', 'sessions_keep_session', 'weekly_goal_minor', 'referral_code', 'earn_goal'];
  v_have text[];
begin
  if to_regclass('public.profiles') is null then
    return;
  end if;

  select array_agg(c.column_name::text order by c.ordinal_position) into v_have
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'profiles' and c.column_name = any (v_cols);

  -- A table-level REVOKE also removes that privilege from every column, so it goes first and the
  -- column grant follows. Both happen in this one transaction: nobody sees a moment without them.
  revoke select on public.profiles from authenticated;
  revoke select on public.profiles from anon;

  if v_have is not null then
    execute format('grant select (%s) on public.profiles to authenticated',
                   (select string_agg(quote_ident(x), ', ') from unnest(v_have) x));
  end if;
end;
$$;
