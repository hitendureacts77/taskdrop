-- Undo 327. The wallet_refunded_at marks it set on cancelled Plan B tasks stay: they are true (the refund went
-- through) and only change the customer's closed-card wording. Clearing them would bring back "being processed".
drop trigger if exists task_holds_mark_task_refunded on public.task_holds;
drop function if exists private.plan_b_mark_task_refunded();
drop trigger if exists tasks_mark_refunded_on_cancel on public.tasks;
drop function if exists private.plan_b_mark_cancelled_task();
drop trigger if exists tasks_tell_offers_closed on public.tasks;
drop function if exists private.tell_offers_task_closed();
