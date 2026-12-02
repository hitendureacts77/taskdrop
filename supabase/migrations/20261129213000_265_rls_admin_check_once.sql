-- 265 · Ask "is this person an admin?" once per query, not once per row (debug round 9, B180).
--
-- Why: on 29 Nov the staging database stalled twice (05:45-05:49 and 07:14-07:15 UTC) while the admin v2
-- test harness clicked through the panel as five staff at once. The top query by total time in
-- pg_stat_statements was the panel's badge count `HEAD /tasks?status=eq.…` (8,659 calls, 562 ms each,
-- 4,871 s in all) on a table of about 1,550 rows. The `tasks` policies call `private.is_admin()` bare,
-- so Postgres runs it for every row: each call reads `user_roles`, two settings and `auth.sessions`.
-- With the free plan's small CPU, those counts starved everything else: sign-in codes, auth, the cron
-- watchdog and even the monitoring reads hit their statement timeouts.
--
-- Fix: wrap every bare `private.is_admin()` and `private.is_money_blind()` in a public policy as
-- `(select private.is_admin())`. Postgres then runs it once per statement (an InitPlan). Both functions
-- take no row arguments and are STABLE, so the answer is the same for every row of one statement: who
-- may see what does not change. Measured on staging as an admin: counting all tasks went from 270 ms
-- to 22 ms; the same rows come back.
--
-- Only the policy expressions change (ALTER POLICY keeps each policy's name, command and roles); nothing
-- is dropped or renamed. Safe to run again: already-wrapped calls are left alone.
-- The test `supabase/tests/rls_admin_check_once.test.sql` keeps new policies from going back to bare calls.

do $$
declare
  r       record;
  v_using text;
  v_check text;
  v_bare  constant text := '(?<!SELECT )private\.(is_admin|is_money_blind)\(\)';
begin
  for r in
    select tablename, policyname, qual, with_check
      from pg_policies
     where schemaname = 'public'
       and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ v_bare
  loop
    v_using := regexp_replace(r.qual, v_bare, '(select private.\1())', 'g');
    v_check := regexp_replace(r.with_check, v_bare, '(select private.\1())', 'g');
    if v_using is not null then
      execute format('alter policy %I on public.%I using (%s)', r.policyname, r.tablename, v_using);
    end if;
    if v_check is not null then
      execute format('alter policy %I on public.%I with check (%s)', r.policyname, r.tablename, v_check);
    end if;
  end loop;
end $$;
