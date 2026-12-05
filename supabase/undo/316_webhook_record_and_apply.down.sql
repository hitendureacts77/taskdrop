-- Undo 316: deploy the earlier money-webhook first (it calls plan_b_mark_paid and plan_b_first_webhook itself),
-- then drop the combined step. money_webhook_events keeps its rows either way.
drop function if exists public.plan_b_webhook_apply(text, text, text, text, text, text, text, bigint, text, text);
