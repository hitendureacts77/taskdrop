-- 403: when someone last signed out of all devices is no longer readable by signed-in people (hole H45).
--
-- profiles.sessions_revoked_at and sessions_keep_session (142) are read only by the server, with the service key
-- (cutoffOf in api and places-search). No api answer holds them (columns.ts, PROFILE_PRIVATE) and the gateway lockdown
-- (312) already refuses a direct read. As migration 312b did for payout_upi, this takes the right away as well, so it
-- stays closed even if the lockdown were ever reset.
--
-- weekly_goal_minor, earn_goal and referral_code keep their grant: the api reads them on the person's own row, as that
-- person, and never sends them for anyone else.
--
-- Takes away two column rights only: no table, column, row or function changes. The functions that write these columns
-- run as their owner. Safe to run twice.

revoke select (sessions_revoked_at, sessions_keep_session) on public.profiles from authenticated;
