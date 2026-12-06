-- Undo 334. The api function treats a missing my_task_money as "no facts" and the app falls back to its old words.
drop function if exists public.my_task_money(uuid[]);
