-- 400 -- The dispute reason is for the customer and the worker the report is about, not for one who left before it
-- (hole H93; 2.14 hunt round 3, 12 Dec 2026).
--
-- task_disputes_read (076) let ANY worker who ever held the task read its report, including one whose hire was
-- dropped or who left before the work. The report between the customer and the next worker was then open to them.
-- Now a worker's hold must still be live, or must have ended at or after the report was opened: a dispute that ends
-- in a refund marks the worker's hold refunded AFTER the report, so that worker keeps reading it; a hold dropped or
-- left before the report does not. A worker who opened the report still reads it through opened_by, and the poster
-- and staff are unchanged.
--
-- Add-only (drop policy if exists + create) and safe to run twice.

drop policy if exists task_disputes_read on public.task_disputes;
create policy task_disputes_read on public.task_disputes
  for select to authenticated
  using (
    (select private.is_admin())
    or opened_by = (select auth.uid())
    or exists (select 1 from public.tasks t
                where t.id = task_disputes.task_id and t.poster_id = (select auth.uid()))
    or exists (select 1 from public.assignments a
                where a.task_id = task_disputes.task_id and a.worker_id = (select auth.uid())
                  and (a.status <> 'refunded' or a.updated_at >= task_disputes.created_at))
  );
