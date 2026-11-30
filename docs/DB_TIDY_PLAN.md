# Database tidy plan (29 Nov 2026)

Goal: fewer tables, no rows nobody needs, and a rule that stops the table count growing again.
Scope: staging (`wjxvingpfbfvkfqhrguj`) first. The same migration file reaches production through the
normal "Production database and functions" run once the owner approves it.

## What the staging database looks like today

| | |
|---|---|
| Tables | 83 in `public`, 13 in `private` (96 of ours), plus Supabase's own `auth`, `storage`, `realtime`, `cron` |
| Size | 19 MB in `public`, 4 MB in `private`. Size is not the problem; the number of tables and logs that never shrink are |
| Biggest | `task_embeddings` 2.1 MB, `notifications` 2.1 MB, `tasks` 2.1 MB, `admin_audit_log` 1.4 MB, `admin_live_events` 1.3 MB |
| Logs that never shrink | `private.job_runs` (8,105 rows, nothing ever deletes them), `cron.job_run_details` (8,115 rows, same) |
| Advisor | 14 foreign keys with no index, 3 row-security rules that re-run `auth.uid()` for every row, 13 indexes never used |

### Tables that do the same job

1. **Three "hidden by staff" tables**, same four columns each: `task_moderation`, `review_moderation`,
   `message_moderation` (task_id / review_id / message_id, hidden_by, reason, hidden_at).
2. **Five "count per day" tables**, all `day + a number`: `public.sms_daily` (sent, verified, refused),
   `private.sms_phone_daily`, `private.places_daily`, `private.places_user_daily`, `private.places_backup_daily`.

### Already fine (checked, keep)

- `run_housekeeping` (hourly) already trims `api_rate`, `password_attempts`, `auth_codes`, `auth_send_log`,
  `places_quota`, `notifications` (90 days), `admin_live_events` (30 days), free `ad_events`.
- `private.outbox` has its own nightly prune.
- `profile_private` and `task_private` are split from `profiles` / `tasks` on purpose (row security keeps
  private columns away from other people). Merging them back would leak data.
- `settings` and `app_controls` are already the "one place for switches" tables.

## The plan

Each step says who does it (owner rule: `[opus]` for migrations and money, `[sonnet]` for regular work).

### Part A - migration 262 `db_tidy` (one file, applied on staging)

1. `[opus]` **One table for hidden content**: `public.content_hidden` replaces the three moderation tables.
   One row per hidden item, with exactly one of `task_id`, `review_id`, `message_id` set. Each keeps its own
   foreign key with `on delete cascade`, so deleting a job/review/message still removes its row (no orphan
   rows). Same staff-only read rule, same reason check. The 9 functions and the review-totals trigger that used
   the old tables are rewritten to use it; their names and arguments do not change, so the app and the api
   need no change. **3 tables become 1.**
2. `[opus]` **One table for daily counters**: `private.day_counts (name, day, key, n)` replaces the five
   count-per-day tables. Names: `sms_sent`, `sms_verified`, `sms_refused`, `sms_phone`, `places_total`,
   `places_user`, `places_backup`. The cap checks stay "counted and checked in one statement" (insert ... on
   conflict ... where n < cap), so two requests at the limit still cannot both get in. The 7 functions keep their
   names and arguments. **5 tables become 1.**
3. `[opus]` **Logs that never shrink get a keep-time** in `run_housekeeping`: `private.job_runs` 30 days,
   `cron.job_run_details` 7 days, `private.day_counts` 60 days (safety net; the functions already trim their
   own rows daily). Deletes go in batches of 5,000 like the others.
4. `[opus]` **Indexes for the 9 foreign keys that point at people, jobs, holds and promotions**
   (`tasks.preferred_worker_id`, `tasks.repeated_from`, `task_holds.poster_id`, `task_holds.worker_id`,
   `money_ledger.task_id`, `money_ledger.hold_id`, `payments.promotion_id`, `crew_messages.sender_id`,
   `task_helper_notices.worker_id`). Nullable columns get a partial index (`where col is not null`) so empty
   rows cost nothing. Without these, deleting an account or a job scans the whole table.
   Skipped on purpose: the 4 "hidden_by / created_by staff" keys (staff are almost never deleted; an index
   there is pure write cost).
5. `[opus]` **Row-security speed fix** for `task_holds_party_read`, `money_ledger_own_read`,
   `payout_accounts_own_read`: `auth.uid()` becomes `(select auth.uid())`. Same rule, computed once per query
   instead of once per row.
6. `[opus]` Unused indexes: **not dropped now.** Staging traffic is fake and small, so "never used" is not
   proof (for example the full-text and vector search indexes are only chosen once tables are big).
   Re-check after 30 days of real production traffic (Part C).

Net result: 96 of our tables become **90**, two growing logs stop growing, advisor findings drop from 30 to 17
(the 13 unused-index notes, kept on purpose, and the 4 staff keys).

### Part B - code that names the old tables `[sonnet]`

1. Admin `src/lib/growth.ts`: read `content_hidden` instead of the three moderation tables.
2. `scripts/lib/direct-door.mjs`: swap the old table names for `content_hidden` (and drop `sms_daily`).
3. SQL tests in `supabase/tests/` that name the old tables: point them at the new tables.
4. Regenerate DB types in both repos (`npm run db:types` / admin types file).
5. Run `npm run check` (user repo) and typecheck + lint (admin), and let CI run `npm run test:db`.

### Part C - later, needs a decision or real traffic (not done now)

| Idea | Saves | Why not now |
|---|---|---|
| 9 `crm_*` tables (all nearly empty) into 3 | 6 tables | Admin CRM screens need rework; owner decides if CRM stays |
| `payout_profiles` (0 rows ever, stores PAN) and the old `admin_payout_queue_068` function | 1 table | Money area: owner rule says money changes need the owner's yes |
| `money_match_runs` (0 rows) | 1 table | Plan B reconciliation is meant to fill it; keep until 2.21 is checked |
| `age_checks` into `profile_private` | 1 table | 9 functions touch it, incl. sign-up; low gain for the risk right now |
| `promo_alert_optout`, `hunt_lookers`, `task_helper_notices` (tiny) | 3 tables | Each needs its feature re-tested; do with the next change to that feature |
| Drop indexes still unused after 30 days of production | space + write speed | Needs real traffic first |

## Rule for new tables (stops the growth)

Before a migration adds a table, check in this order:

1. Is it a switch or a number staff change? Put it in `settings` (or `app_controls` for per-platform switches).
2. Is it a "count per day / per window" for a cap? Use `private.day_counts` (daily) or `private.api_rate`
   (per-minute buckets via `api_rate_hit`).
3. Is it "staff hid this"? Add a column to `content_hidden`.
4. Is it a log? It must get a keep-time in `run_housekeeping` in the same migration.
5. Only a new kind of thing (a new noun people create) gets a new table.

## Done when

- [x] Migration 262 applied on staging, recorded as version `20261129140000` (matches the repo file).
- [x] Old 8 tables gone, no function still names them, advisors re-run.
- [x] App sign-in code cap, place search caps, hide/unhide job/review/message checked against staging.
- [ ] Part B merged (CI green incl. `test:db`).
- [ ] Production gets it on the next approved "Production database and functions" run.
