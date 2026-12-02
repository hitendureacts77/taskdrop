-- Undo 297: put back the three tasks read policies exactly as they were, then remove tasks_read
-- and its helpers. Run by a person, in one transaction, only in an emergency.
begin;

create policy tasks_select_visible on public.tasks for select using (
  (status = 'OPEN'::task_status) or (poster_id = (select auth.uid())) or (select private.is_admin())
  or private.user_bid_on_task(id, (select auth.uid())) or private.user_assigned_task(id, (select auth.uid())));
create policy tasks_hide_blocked on public.tasks as restrictive for select using (
  (status <> 'OPEN'::task_status) or (poster_id = (select auth.uid()))
  or (not private.blocked_between((select auth.uid()), poster_id)) or (select private.is_admin()));
create policy tasks_hide_moderated on public.tasks as restrictive for select using (
  (not private.task_is_hidden(id)) or (poster_id = (select auth.uid()))
  or private.has_assignment(id, (select auth.uid())) or (select private.is_admin()));

drop policy if exists tasks_read on public.tasks;

drop function if exists private.my_bid_task_ids();
drop function if exists private.my_assigned_task_ids();
drop function if exists private.my_blocked_people();
drop function if exists private.hidden_task_ids();

commit;
