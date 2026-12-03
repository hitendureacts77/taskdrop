-- 320: indexes for what the admin asks again and again, and for the foreign keys added since the tidy-up
-- (full app review G6 and G8). Adds only.
--
-- G6: warm, the admin's polled reads cost 1 to 33 ms on staging (the large averages in pg_stat_statements come from
-- database stalls and cold connections), so no RPC changes. These three stop the counts that still read a whole,
-- growing table: unread alerts, quotes in the last hour, sign-ups today (admin_live_counters and the home totals).
--
-- G8: the 8 foreign keys the performance advisor lists without an index. The other "unused" indexes it lists are
-- kept: each is small and serves a feature or a foreign key that has had little traffic, and migrations only add.
--
-- Undo: supabase/undo/320_admin_and_fk_indexes.down.sql.

create index if not exists admin_alerts_unread_idx on public.admin_alerts (created_at desc) where read_at is null;
create index if not exists bids_created_at_idx on public.bids (created_at desc);
create index if not exists profiles_created_at_idx on public.profiles (created_at desc);

create index if not exists catalog_phrases_created_by_idx on public.catalog_phrases (created_by);
create index if not exists feedback_comments_hidden_by_idx on public.feedback_comments (hidden_by) where hidden_by is not null;
create index if not exists feedback_posts_hidden_by_idx on public.feedback_posts (hidden_by) where hidden_by is not null;
create index if not exists task_funds_hold_id_idx on public.task_funds (hold_id);
create index if not exists task_funds_poster_id_idx on public.task_funds (poster_id);
create index if not exists task_funds_winner_id_idx on public.task_funds (winner_id);
create index if not exists task_invites_bid_id_idx on public.task_invites (bid_id);
create index if not exists task_questions_hidden_by_idx on public.task_questions (hidden_by) where hidden_by is not null;
