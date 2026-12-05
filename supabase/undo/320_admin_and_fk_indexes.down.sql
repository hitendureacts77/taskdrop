-- Undo 320: drops the indexes it added. No data is touched.
drop index if exists public.admin_alerts_unread_idx;
drop index if exists public.bids_created_at_idx;
drop index if exists public.profiles_created_at_idx;
drop index if exists public.catalog_phrases_created_by_idx;
drop index if exists public.feedback_comments_hidden_by_idx;
drop index if exists public.feedback_posts_hidden_by_idx;
drop index if exists public.task_funds_hold_id_idx;
drop index if exists public.task_funds_poster_id_idx;
drop index if exists public.task_funds_winner_id_idx;
drop index if exists public.task_invites_bid_id_idx;
drop index if exists public.task_questions_hidden_by_idx;
