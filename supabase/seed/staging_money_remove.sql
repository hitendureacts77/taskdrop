-- STAGING ONLY. Removes what staging_money.sql added (wallet top-ups are left as they are).
begin;
-- money_ledger is append-only by trigger; skip user triggers for this clean-up only.
set local session_replication_role = replica;
delete from money_ledger where idem_key like 'seed:%';
set local session_replication_role = origin;
delete from task_holds where provider_order_id like 'seed_order_%';
-- Money-pack tasks (ids 'bead0000...'); bids, assignments, task_private and reviews cascade with them.
delete from tasks where id::text like 'bead0000%';
delete from reviews where comment like '% ·';
delete from payout_accounts where provider_account_id like 'seed_acc_%';
-- Refresh rating totals after the delete.
update reviews set rating = rating where subject_id in (select id from profiles);
commit;
