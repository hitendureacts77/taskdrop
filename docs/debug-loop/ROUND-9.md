# Debug round 9: Pin, Collect, Sweep (29 Nov 2026)

Plan task 2.19, steps 1 to 3 only (Pin, Collect, Sweep). **Finding only: nothing was fixed in this round.** Steps 4 to 8 (Explore, triage with the owner, fix, recheck, report and stop test) wait for the owner's "fix" or "accept". Read `BUG_PROMPT.md` first, as every round does.

**Status: 5 new findings, 0 Critical, 0 High, 1 Medium, 4 Low (B180 to B184), plus 9 Info notes that are not bugs. No flaky test: every check gave the same result both times.**

## Counts

| Level | New | Ids |
|---|---|---|
| Critical | 0 | |
| High | 0 | |
| Medium | 1 | B180 |
| Low | 4 | B181, B182, B183, B184 |
| Info (not bugs) | 9 | I1 to I9 |
| **All bugs** | **5** | |

Round 8's 367 findings (helper ids S1-1 ... L4-28) are still waiting for de-duplication. They were going to get numbers "from B180", but none was ever written into `LEDGER.md`, so round 9 takes B180 to B184. Round 8's real new bugs get numbers from **B185** when they are merged into the ledger.

## Step 1: Pin

| What | Pinned |
|---|---|
| User repo, `origin/redesigned-2.0` | `6ebb1954` (29 Nov 15:26 IST, PR 654) |
| Admin repo, `origin/redesigned-2.0` | `35d5b5c` (29 Nov 15:20 IST, admin PR 99) |
| Staging Edge Functions (13, project `wjxvingpfbfvkfqhrguj`) | All redeployed 29 Nov 09:31 UTC (15:01 IST), after the last function change `8d7b0239` (14:55 IST), so they match the pinned commit. `api` version 583 |
| Staging database migrations | Every migration in the pinned repo is applied. One more is applied that the repo does not have yet: `262_db_tidy` (open PR 651), see I1 |
| `taskdrop.in` (Vercel, staging website) | Built 29 Nov 06:46 UTC (12:16 IST), which is about PR 648 (`297d7490`). Three merges behind the pin (PRs 652 and 654 are plan-only; PR 653 is the money-notices fix). Known cause: the Vercel deploy limit, see I2 |
| `admin.taskdrop.in` | Served by Vercel; the exact deployed commit was not read this round |
| Android build | Not part of this round (no phone steps) |

## Step 2: Collect

| Source | Result |
|---|---|
| Sentry (app, server, admin), last 7 days | **Skipped: not reachable.** No Sentry tool in this session, no `sentry-cli` on the machine and no Sentry login set up; secrets were not asked for |
| Vercel runtime errors | **Skipped** (not in this round's brief) |
| Supabase staging logs, last 24 hours (the log window the tool allows) | Read through the Supabase MCP, read-only: Edge Function answers of 400 and above, function `console` errors and warnings, Postgres errors, auth errors. Findings B180, B181, B183; Info I3, I6 to I9 |
| Supabase security advisor | 0 ERROR. WARN: 2 functions with a changeable `search_path` (B182), 181 `SECURITY DEFINER` functions open to the signed-in role (I4), `get_app_controls` open to guests (by design), leaked-password check off (known, owner). INFO: 21 tables with row security on and no rule (deny-all by design) |
| Supabase performance advisor | INFO only: 4 foreign keys without an index (I5), 19 unused indexes (left on purpose, staging has no real traffic) |
| Ideas board, support messages, testers' reports | Not read this round |

## Step 3: Sweep (each check twice, in fresh worktrees cut from the pin)

Worktrees `C:\complete taskdrop\wt-r9-user` (branch `docs/debug-round-9`) and `wt-r9-admin` (detached at the pin), `npm ci` in each; the shared folders were not touched. The two sweeps ran at the same time.

| Check | Run 1 | Run 2 |
|---|---|---|
| User `npm run check`: typecheck | green | green |
| User `npm run check`: lint | green | green |
| User `npm run check`: unit tests | **1061 of 1062** (B184) | **1061 of 1062** (B184, same test) |
| User `npm run test:contract` | green: the old app asks for 139 operations, all 139 compared, 99 answered with the sample arguments | green, same numbers |
| User `npm run test:db` | **Skipped**: needs `psql` and `DATABASE_URL`; `psql` is not installed (same as rounds 5 to 8, B140) | skipped |
| Admin `typecheck` | green (106 s) | green (94 s) |
| Admin `lint` | green | green |
| Admin `test` | 343 of 343 | 343 of 343 |
| Admin `build` | green, `scan-build`: 46 files, no secret | green, same |

**Skipped on purpose:** the user e2e suite (`test:e2e`, Playwright, long and needs signed-in fake accounts), the admin smoke `test:e2e`, `audit:gate` and the admin `audit` (not in this round's brief).

### Flaky tests

**None.** Every check gave the same answer in both runs. The one failing test (B184) fails the same way every time on this Windows machine.

## Every finding

### B180 · The staging database stalled twice on 29 Nov; an Android sign-in failed after 49.7 seconds
- Level: **Medium** · Status: **Fixed 29 Nov (migration 265, applied on staging only)** · Area: backend, sign-in · Repo: app · Class: Backend · Rung: 3 (cause proven, fix measured)
- Steps / Proof (Supabase logs, 29 Nov, UTC): 05:45 to 05:49 and 07:14 to 07:15, 16 Postgres "canceling statement due to statement timeout". In the same minutes the auth service answered 504 "context deadline exceeded" 4 times, and a light `pg_stat_statements` read took 11 to 18 seconds (normally milliseconds). At 05:48 a real Android phone sign-in (`okhttp`) got `phone-auth` 500 after **49.7 seconds**, logged as "phone-auth: store code failed ... statement timeout". At 07:30 Inngest reported "pg_cron job job-watchdog failed inside pg_cron".
- Current: for a few minutes the whole database is too slow for sign-in and the background jobs; the person sees a failed sign-in after a long wait. Expected: sign-in either works or fails fast with a clear retry message.
- Cause (found 29 Nov): the free-plan CPU was saturated by the admin panel's own queries while the admin v2 harness clicked through it as five staff at once.
  - Load: edge requests rose from about 50 a minute to 1,000-1,700 a minute in both windows (05:40-05:45 peak 8,310 in five minutes). In 05:40-05:50, 6,070 were `GET /auth/v1/user` from the admin "Next.js Middleware", plus the panel's badge counts (`HEAD /tasks`, `/payouts`, `/support_tickets`, `/admin_alerts` ...) on every page.
  - The expensive part was ours: the `tasks` policies (and 70 others) called `private.is_admin()` bare, so Postgres ran it **once per row**; each run reads `user_roles`, two settings and `auth.sessions`. `pg_stat_statements` top query by total time since September: the `HEAD /tasks?status=eq.…` count, 8,659 calls, 562 ms mean, max 6.2 s, **4,871 s total**, on a table of about 1,550 rows. The payouts count (1,141 s) and the `admin_alerts` count (513 s) follow.
  - Effect: everything else starved: the timeouts were a PostgREST read of `admin_audit_log` (context `is_admin`), `platform_ledger`, the one-row `auth_codes` insert behind the 49.7 s sign-in, trivial SQL functions timing out "during startup" (`staff_role`, `catalog_norm`), and Supabase's own monitoring query.
  - Ruled out: locks (one 2.8 s wait on an `api_rate` row, no chain), cron jobs (they started on time and were victims; the watchdog failure followed the stall), Inngest (normal), checkpoints (small, 160-270 buffers).
- Fix: migration `265_rls_admin_check_once` rewrites every public policy that called `private.is_admin()` or `private.is_money_blind()` bare (73 policies) to `(select private.is_admin())`, which Postgres runs once per query. Both functions take no row input and are STABLE, so who sees what is unchanged; only `ALTER POLICY`, nothing dropped or renamed. Measured on staging as an admin: counting all 1,558 tasks went from **270 ms to 22 ms**, disputed tasks from 287 ms to 29 ms, same counts. Anonymous reads of the admin tables are still refused. New test `supabase/tests/rls_admin_check_once.test.sql` fails if a policy goes back to a bare call.
- Admin middleware: **Fixed 29 Nov (admin PR 100)**. It used to ask the auth service (`getUser`) on every request, about 10 a second under the harness. It now checks the token locally with `getClaims()` (staging signs with ES256, key cached 10 minutes) and its matcher skips static files (images, fonts, css/js, robots.txt). Revoked sessions are still refused: `checkAdmin()` keeps its `getUser()` call in front of every page and `/api` route. And it is still the free plan: run the admin harness with one or two staff at a time on staging, or expect the same stall under a much heavier run.

### B181 · `places-search` asks the auth service about every guest call first
- Level: Low · **Fixed (PR 657)**, not rechecked · Area: area search (guests) · Repo: app · Class: Backend
- Steps / Proof: Supabase auth logs show 308 `GET /auth/v1/user` answered 403 "invalid claim: missing sub claim" in 24 hours, all from the Edge Runtime. `supabase/functions/places-search/index.ts` calls `asCaller.auth.getUser()` before it checks for the guest key, so every guest area search makes one wasted round trip to the auth service (refused) before the guest path runs.
- Current: guest area search is slower than it needs to be and fills the auth log with refusals. Expected: recognise the guest key first (as `api` does) and ask the auth service only for a real signed-in token.

### B182 · Two new database functions have no fixed `search_path`
- Level: Low · **Fixed (PR 657)**, migration 264 on staging, advisor clean · Area: database hygiene · Repo: app · Class: Backend
- Steps / Proof: security advisor WARN `function_search_path_mutable` for `private.money_ledger_append_only` (migration 195) and `private.chat_grace` (migration 215). Every other function sets its `search_path`.
- Current: the two functions resolve names through the caller's `search_path`. Neither is `SECURITY DEFINER`, so the risk is small, but it breaks the project's own rule. Expected: `set search_path = ''` (or `public, pg_temp`) like the rest. Needs a migration (owner's yes).

### B183 · Smart search depends on Supabase's built-in `gte-small` model, which Supabase now says may be removed
- Level: Low · Area: search, own skills (migrations 223, 228) · Repo: app · Class: Backend
- Steps / Proof: the `api` function logged 92 warnings in 24 hours: "Built-in ONNX inference is being considered for deprecation ... (used: Supabase.ai.Session("gte-small"))". `supabase/functions/api/search.ts` uses it for the meaning part of search and for the catalog check.
- Current: works today. If Supabase removes it, the code falls back to no meaning fingerprints (`session = null`), so search would quietly lose its meaning match. Expected: a plan for an outside embeddings service, or an accepted risk written in the plan.
- Status: **Assessed 29 Nov, no change made, waiting for your call.**
- What the warning says, exactly (function logs, 67 times in the last 24 h): "Built-in ONNX inference is being considered for deprecation. If you rely on it, consider moving to an external embeddings or inference API. (used: Supabase.ai.Session("gte-small").run)". It is "being considered", with no date. The Supabase docs ("Running AI Models", searched 29 Nov) still show `new Supabase.ai.Session('gte-small')` as the way to make embeddings and say nothing about removal.
- Where we use it: two call sites, `supabase/functions/api/search.ts` (search meaning) and `supabase/functions/_shared/meaning.ts` (catalog "same meaning" check); vectors are `vector(384)` in the database; the 0.90 threshold (migration 263) was tuned on gte-small numbers.
- Paths if it goes:
  1. **Same model, run by us (recommended fallback):** load `Supabase/gte-small` with Transformers.js (`@huggingface/transformers`) inside the Edge Function. Same weights, so the same 384 numbers: **no re-embedding, threshold unchanged, no new bill or key**. Effort about half a day (swap the session in the two files, test cold start). Cost: the first call after a cold start downloads and loads the model (slower, more function memory); check it fits the Edge Function limits before relying on it.
  2. **Outside API:** for example OpenAI `text-embedding-3-small` asked for 384 dimensions (about $0.02 per million tokens, pennies a month at our size). Needs a new key in the server secrets, a one-off re-embed of every task and catalog term, and a re-tune of the 0.90 threshold. Effort about 1 to 2 days. Different numbers, so old and new vectors cannot be mixed.
- Recommendation: **accept the risk for now** and write it in the plan; do nothing until Supabase names a date. When it does, take path 1 first; only take path 2 if path 1 does not fit the Edge Function limits. Either way it is your decision (path 2 means re-embedding).

### B184 · The production-release test fails on a Windows checkout
- Level: Low · **Fixed (PR 657)** · Area: tests (release safety) · Repo: app · Class: test code
- Steps / Proof: `npm run check` on Windows (`core.autocrlf=true`): `scripts/prod-safety.test.mjs:264`, "production moves as one release ...", fails both runs. The regex `database:\r?\n(?:.*\n)*?    needs: guard` cannot step over lines that end in `\r\n`, because `.` does not match `\r`.
- Current: `npm run check` is red on the owner's Windows machine and in every local worktree, so a real failure can hide behind it. GitHub CI (Linux, `\n` endings) passes. Expected: the test reads the file with `\r\n` turned into `\n` first (or uses `[^\n]*\n`), so it passes on both.

### Info notes (not bugs, no B number)

- **I1 · Both places differ.** Migration `262_db_tidy` is applied on staging, but its PR 651 is still open, so `supabase/migrations` on the pin does not have it. Known (waits on the owner, Part C); merge or note it before the next migration is numbered.
- **I2 · `taskdrop.in` is three merges behind the pin** (built at PR 648). Known: the Vercel deploy limit. PR 653's money-notices fix is not on the staging website yet.
- **I3 · OpenStreetMap and Photon still refuse the Supabase servers** (45 refusals in 24 hours). Known since 27 Nov (task 1.21 row F3); Google is the capped backup and the 15-minute skip works.
- **I4 · `SECURITY DEFINER` functions open to the signed-in role: 181** (112 on 24 Oct, 149 on 14 Nov). Accepted by design and kept honest by `supabase/tests/rpc_surface.test.sql`, which did not run this round (`test:db` skipped).
- **I5 · Four foreign keys without an index:** `catalog_phrases.created_by`, `feedback_comments.hidden_by`, `feedback_posts.hidden_by`, `task_questions.hidden_by` (new since migration 122 fixed the last ones). INFO level; staff-side columns.
- **I6 · S1-30 seen again:** once at 09:45 UTC the `api` rate limiter could not be read (it got an HTML error page back) and let the call through, as designed.
- **I7 · Test data:** 2 `razorpay` errors "refund blocked: no Razorpay payment id" and 2 `razorpay` 502s came from `node` scripts during the admin B10/B11 work on fake rows.
- **I8 · Postgres errors are almost all expected refusals:** about 2,100 "Your staff role (...) can't ..." from the admin v2 role tests, plus a handful of "column does not exist" from hand-written probe queries, not the app.
- **I9 · `phone-auth` 404 (35) and `password-auth` 401 (14)** all came from a headless Linux browser (the e2e and walk runs): unknown numbers and wrong passwords, answered as designed.

## Not covered, so the next round does it

Sentry (needs a Sentry login or tool in the session), Vercel runtime errors for `taskdrop` and `taskdrop-admin`, `test:db` (needs `psql`), the e2e suites and the admin smoke, `audit:gate`, Explore (step 4, one charter plus the golden path), and the de-duplication of round 8 into the ledger.

## Open for you

- Say **fix** or **accept** for B180 to B184 (B182 needs a migration, so it also needs your yes for that).
- B180: if you or a session ran something heavy on staging around 11:15 to 11:20 IST and 12:44 to 12:45 IST on 29 Nov, say so; it helps find the cause.
