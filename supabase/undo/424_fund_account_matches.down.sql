-- Undo 424. Deploy the inngest function from before 424 first: the current one calls the seven-argument function.
-- No data was changed by 424. Run by a person, in one transaction.
begin;

drop function if exists public.plan_b_save_razorpayx_ids(uuid, text, text, text, text, text, text);

commit;
