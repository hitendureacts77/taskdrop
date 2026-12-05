-- Undo for 20261205120000_325_poster_close_completed.sql (owner video notes 5 Dec, piece C).
-- Revert the PR first (the app stops calling setTaskClosed and the api stops reading the column), then run this.
-- Finished tasks the customer had moved to Closed show under Completed again. Status was never changed.

drop function if exists public.set_task_poster_closed(uuid, boolean);
alter table public.tasks drop column if exists poster_closed_at;
