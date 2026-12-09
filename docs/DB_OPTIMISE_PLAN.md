# Database speed plan (9 Dec 2026)

Goal: a database that stays fast with real customers and live updates.
Scope: staging (`wjxvingpfbfvkfqhrguj`) was measured and changed. The same migration file reaches
production with the next "Release to production" run.

Short answer: the design was already sound. Nothing needed rebuilding. The measured cost sat in a few
look-ups that read a whole table and in indexes that did the same job twice. Those are fixed in
migration 365. What decides whether real customers are safe is now the production plan and server
size (section 6), not the table design.

## 1. What was measured

Read from the database's own counters on 9 Dec 2026 (they cover weeks of testing and automated runs).

| | |
|---|---|
| Postgres | 17.6, smallest server size (Nano): 60 connections, about 0.5 GB memory |
| Size | 74 MB. 89 tables in `public`, 312 indexes, 116 row-security rules, 660 functions |
| Advisor (performance) | 3 foreign keys with no index, 102 indexes "never used" (staging traffic only) |
| Advisor checks already clean | no row-security rule re-runs `auth.uid()` per row, no doubled rules |
| Busiest calls by total time | open-task lists, offers and assignments lists, promoted tasks, `my_stats`, rate limit, `my_streaks`, photo look-up |
| Whole-table reads that grow with users | `media` 9,117 reads, `user_roles` 251 reads of 277,019 rows |
| Forgotten-transaction limit | none (0 = wait for ever) |

Most slow averages on staging (100 ms and more, with 2 to 7 second peaks even on a one-row read) come
from the Nano server being shared by test runs, not from bad queries. Pages read per call is the
steadier number, and it is what the fixes below were chosen by.

## 2. Already right (kept as it is)

- **Live updates.** The app listens on one private channel per person (`user:<id>`), and database
  triggers send a small ping (`realtime.send`). No table is published for change streaming, so live
  load grows with events, not with table size. This is the cheapest correct design; no change.
- **Row security.** Every rule reads the signed-in person once per query (`(select auth.uid())`),
  and the task rule uses once-per-query lists (my offers, my assignments, blocked people).
- **API through one gateway.** Requests use PostgREST's own small pool (about 11 connections), so
  app traffic cannot use up the 60 connections.
- **Rate-limit counter** (`private.api_rate`) is already an unlogged table: no disk-log write per request.
- **Clean-up.** `run_housekeeping` already trims notifications (90 days), live events (30 days), job
  logs, ad events and counters every hour.
- **Time limits.** Guests 3 s, signed-in 8 s per statement; timed jobs set their own.
- **Profile triggers** only run for the columns they care about, so the once-a-minute "last seen"
  write fires two small triggers, not twelve.

## 3. Done now: migration 365 (`20261210100030_365_db_optimise.sql`)

No query result and no permission changes. Undo file: `supabase/undo/365_db_optimise.down.sql`.

| # | Change | Why (measured) | Checked on staging |
|---|---|---|---|
| 1 | New index `media_ref_idx` on the photo reference text (`'media:' || id`) | Seven functions find a photo by that text and no index matched it, so every look-up read all of `media`; the read-permission check did it once per photo shown | Query plan uses `media_ref_idx`, 1 page read |
| 2 | New index `user_roles_admin_idx` (staff rows only) | "Who are the staff" read every role row of every user, inside users' own actions (reports, disputes) | Plan uses the index, 5 pages instead of the whole table |
| 3 | 3 foreign-key indexes on `worker_payouts` (hold, task, sent by) | Advisor: foreign keys with no index | No foreign key is left without an index (counted) |
| 4 | Dropped 9 indexes that repeat the start of a wider index (3 on `tasks`, and one each on `bids`, `assignments`, `messages`, `media`, `feedback`, `ad_events`) | Every insert and update wrote two index entries for one job; `tasks` had 20 indexes, now 17 | Offers-by-task plan uses the wider index `bids_task_id_worker_id_key` |
| 5 | Dropped `app_devices_last_seen_idx` (0 reads ever); page room left on `app_devices` (85%) and `private.api_rate` (70%) | `record_device` changes that column on every app open; an index on it forced a write to every index of the table each time | Table settings read back |
| 6 | Dead rows cleaned at 5% instead of 20% on the 10 busiest tables | At a million notifications the default waits for 200,000 dead rows | Settings read back |
| 7 | Forgotten open transactions end after 30 s (API) and 10 min (scripts, SQL sessions) | Was unlimited; one stuck transaction blocks clean-up for the whole database | Role settings read back |

AGENTS.md rule 2 says migrations only add. Dropping these 10 indexes removes no table, column, row
or function, and no query names an index, so the old app and admin are not affected.

## 4. Looked at and left alone (with the reason)

- **102 "never used" indexes.** Staging traffic is test traffic. Rule from the 29 Nov tidy stands:
  decide after 30 days of production traffic. Only exact repeats were dropped now.
- **"Last seen" heartbeat** (one profile write per online person per minute). It cannot stay in-page
  because `last_seen_at` is indexed, and that index is read 4,527 times by "active now" counts and
  task alerts. Dropping it would move the cost from writes to reads. The real fix is section 5, item 1.
- **Gateway check on every request** (`private.require_gateway`, about 1 ms, 365,000 calls). It reads
  the secret from the vault each time. A stored hash would be faster but an old secret would keep
  working after a change until the hash is refreshed. Security over 1 ms: not changed.
- **Promoted tasks auction** (`promoted_live`, 75 ms average). It charges money, takes a per-viewer
  lock and counts ad events; its indexes are right. Not touched without a money-flow review.
- **`my_stats` and `my_streaks`** (about 100 ms). The slow numbers are the seed test account with
  1,288 tasks and 776 offers. A real person has tens; no change.
- **PostGIS or a map index.** Open-task lists walk the newest open tasks first and stop at the page
  size. In one launch area nearly every task matches, so this is fast. See section 5, item 2.

## 5. Do when the numbers say so

| # | When | Do |
|---|---|---|
| 1 | About 2,000 people online at once, or `profiles` updates top the slow list | Move "last seen" into its own small table `user_presence (user_id, last_seen_at)`; the app and about 10 functions read it from there. Each heartbeat then writes 2 small indexes instead of 9 |
| 2 | More than one city live, or over 50,000 open tasks | Add `tasks (loc_lat, loc_lng) where status = 'OPEN'`, and give the distance functions (`promo_candidates`, `map_people_around`, `task_alerts_pick`) a latitude/longitude box before the exact distance |
| 3 | Posting a task feels slow (the post trigger picks nearby workers in the same request) | Move `task_alerts_run` out of the post trigger into the outbox, so the post returns first |
| 4 | 30 days of production traffic | Re-run the advisor and drop indexes still at 0 reads |
| 5 | `notifications` over about 5 million rows | Split it by month so old months are dropped, not deleted row by row |

## 6. Needed for real customers (owner decisions, cost money)

These matter more than any index. Production (`taskdrop-production`) is on the free plan today.

1. **Pro plan** (about $25 a month): daily backups, no pausing after a quiet week. On the free plan
   there is no backup at all; one mistake loses customer data for good.
2. **Point-in-time recovery** (about $100 a month extra): put any minute of the last 7 days back.
   Recommended from the first day real money moves.
3. **Server size Small** (about $15 a month, 2 GB memory): Nano has 0.5 GB and its speed drops in
   bursts, which is the 2 to 7 second peaks seen on staging. Move to Medium when the database passes
   about 4 GB or processor use stays over 60%.
4. Staging is over the free quota and near its disk budget (noted 5 Dec); the same Pro plan fixes that.

## 7. Measure again

Top calls by total time, and tables still read whole:

```sql
select left(query, 80), calls, round(mean_exec_time::numeric, 1) as avg_ms,
       round((shared_blks_hit::numeric / calls), 0) as pages_per_call
  from extensions.pg_stat_statements order by total_exec_time desc limit 25;

select relname, seq_scan, seq_tup_read, idx_scan from pg_stat_user_tables
 where schemaname in ('public', 'private') order by seq_tup_read desc limit 15;
```
