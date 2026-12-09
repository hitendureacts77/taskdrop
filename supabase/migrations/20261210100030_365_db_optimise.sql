-- 365: database speed pass (9 Dec 2026). Plan and measurements: docs/DB_OPTIMISE_PLAN.md.
-- Nothing here changes what a query returns or who may read a row. It only changes how fast
-- the same work is done: fewer indexes to write, indexes for three look-ups that read a whole
-- table, earlier clean-up on the busy tables, and a time limit on forgotten transactions.

-- 1. Photo look-ups read the whole media table --------------------------------------------
-- Seven functions (media_resolve, can_read_task_media, guest_owns_media, media_attach,
-- media_discard, media_account_deleted, hunt_send_find) find a photo by its reference text,
-- 'media:' || id. No index matched that text, so each look-up read every row in media
-- (9,117 whole-table reads on staging; can_read_task_media does it once per photo shown).
-- This index is on exactly that text, so all seven become one index look-up, with no
-- function changed.
create unique index if not exists media_ref_idx
  on public.media (('media:' || id::text));

-- 2. "Who are the staff" read every role row -------------------------------------------------
-- notify_staff and nine other functions ask for user_roles where role = 'admin'. The only
-- index starts with user_id, so each ask read every role row of every user (251 whole-table
-- reads, 277,019 rows on staging). notify_staff runs inside users' own actions (a report, a
-- dispute). A handful of rows, so the index stays tiny however many users there are.
create index if not exists user_roles_admin_idx
  on public.user_roles (user_id) where role = 'admin';

-- 3. Foreign keys with no index (advisor: unindexed_foreign_keys) ---------------------------
create index if not exists worker_payouts_hold_id_idx on public.worker_payouts (hold_id);
create index if not exists worker_payouts_task_id_idx on public.worker_payouts (task_id);
create index if not exists worker_payouts_sent_by_idx on public.worker_payouts (sent_by)
  where sent_by is not null;

-- 4. Indexes that repeat the start of another index -----------------------------------------
-- Each one below has the same leading column(s), order and condition as a wider index on the
-- same table, so the planner can answer every query from the wider one. Keeping both means
-- every insert and update writes two entries for one job. tasks had 20 indexes.
drop index if exists public.tasks_status_idx;         -- tasks_open_recent_idx (status, created_at desc)
drop index if exists public.tasks_poster_idx;         -- tasks_poster_created_idx (poster_id, created_at desc)
drop index if exists public.tasks_pillar_idx;         -- tasks_pillar_recent_idx (pillar, status, created_at desc)
drop index if exists public.bids_task_idx;            -- bids_task_id_worker_id_key (task_id, worker_id)
drop index if exists public.assignments_task_idx;     -- assignments_task_id_worker_id_key (task_id, worker_id)
drop index if exists public.messages_sender_id_idx;   -- messages_sender_client_id_key (sender_id, client_id)
drop index if exists public.media_owner_idx;          -- media_owner_created_idx (owner, created_at desc)
drop index if exists public.feedback_user_id_idx;     -- feedback_user_created_idx (user_id, created_at desc)
drop index if exists public.ad_events_viewer_id_idx;  -- ad_events_viewer_promo_idx (viewer_id, promotion_id, kind, created_at desc)

-- 5. The write made on every app open -------------------------------------------------------
-- record_device sets app_devices.last_seen_at each time the app opens. That column had its
-- own index (never read: 0 scans), and a change to an indexed column forces Postgres to write
-- a new entry in every index of the table. Without it the update stays inside the row's own
-- page. The admin Devices summary reads the whole table grouped by platform, index or not.
drop index if exists public.app_devices_last_seen_idx;
alter table public.app_devices set (fillfactor = 85);

-- The per-request rate counter adds 1 to the same row many times a minute. Room left in each
-- page lets those updates stay in place (window_start, the indexed part, never changes).
alter table private.api_rate set (fillfactor = 70);

-- 6. Clean up dead rows sooner on the busy tables --------------------------------------------
-- The default waits until 20% of a table is dead rows before cleaning and 10% before
-- refreshing the planner's numbers. On a table of a million notifications that is 200,000
-- dead rows. 5% keeps these tables compact and their query plans current.
alter table public.tasks             set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.05);
alter table public.bids              set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.05);
alter table public.assignments       set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.05);
alter table public.task_holds        set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.05);
alter table public.notifications     set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.05);
alter table public.profiles          set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.05);
alter table public.app_devices       set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.05);
alter table public.admin_live_events set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.05);
alter table private.outbox           set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.05);
alter table private.job_runs         set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.05);

-- 7. A forgotten open transaction must not sit for ever --------------------------------------
-- It was unlimited (0). An open, idle transaction holds its locks and stops dead rows being
-- cleaned for the whole database. The API finishes each request's transaction in milliseconds,
-- so 30 seconds only ever ends a broken one; scripts and SQL sessions get 10 minutes.
alter role authenticator set idle_in_transaction_session_timeout = '30s';
alter role postgres      set idle_in_transaction_session_timeout = '10min';

-- Fresh numbers for the planner after the index changes.
analyze public.tasks, public.bids, public.assignments, public.media, public.user_roles,
        public.app_devices, public.messages, public.feedback, public.ad_events, public.worker_payouts;
