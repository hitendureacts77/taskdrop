-- Undo for 365_db_optimise. No data is changed by 365, so this only puts indexes and settings back.

drop index if exists public.media_ref_idx;
drop index if exists public.user_roles_admin_idx;
drop index if exists public.worker_payouts_hold_id_idx;
drop index if exists public.worker_payouts_task_id_idx;
drop index if exists public.worker_payouts_sent_by_idx;

create index if not exists tasks_status_idx        on public.tasks (status);
create index if not exists tasks_poster_idx        on public.tasks (poster_id);
create index if not exists tasks_pillar_idx        on public.tasks (pillar);
create index if not exists bids_task_idx           on public.bids (task_id);
create index if not exists assignments_task_idx    on public.assignments (task_id);
create index if not exists messages_sender_id_idx  on public.messages (sender_id);
create index if not exists media_owner_idx         on public.media (owner);
create index if not exists feedback_user_id_idx    on public.feedback (user_id);
create index if not exists ad_events_viewer_id_idx on public.ad_events (viewer_id);
create index if not exists app_devices_last_seen_idx on public.app_devices (last_seen_at desc);

alter table public.app_devices reset (fillfactor);
alter table private.api_rate   reset (fillfactor);

alter table public.tasks             reset (autovacuum_vacuum_scale_factor, autovacuum_analyze_scale_factor);
alter table public.bids              reset (autovacuum_vacuum_scale_factor, autovacuum_analyze_scale_factor);
alter table public.assignments       reset (autovacuum_vacuum_scale_factor, autovacuum_analyze_scale_factor);
alter table public.task_holds        reset (autovacuum_vacuum_scale_factor, autovacuum_analyze_scale_factor);
alter table public.notifications     reset (autovacuum_vacuum_scale_factor, autovacuum_analyze_scale_factor);
alter table public.profiles          reset (autovacuum_vacuum_scale_factor, autovacuum_analyze_scale_factor);
alter table public.app_devices       reset (autovacuum_vacuum_scale_factor, autovacuum_analyze_scale_factor);
alter table public.admin_live_events reset (autovacuum_vacuum_scale_factor, autovacuum_analyze_scale_factor);
alter table private.outbox           reset (autovacuum_vacuum_scale_factor, autovacuum_analyze_scale_factor);
alter table private.job_runs         reset (autovacuum_vacuum_scale_factor, autovacuum_analyze_scale_factor);

alter role authenticator reset idle_in_transaction_session_timeout;
alter role postgres      reset idle_in_transaction_session_timeout;
