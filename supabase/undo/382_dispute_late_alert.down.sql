-- Undo for 20261211140100_382_dispute_late_alert.sql. Run by hand only (see README.md here).
-- Stops the late-dispute job, drops the masked payout reads. Alerts already written stay.
do $$ begin
  if exists (select 1 from cron.job where jobname = 'dispute-late-alert') then perform cron.unschedule('dispute-late-alert'); end if;
end $$;
delete from private.cron_jobs where job = 'dispute-late-alert';
drop function if exists public.admin_worker_payout_queue_masked(text);
drop function if exists public.admin_worker_payout_totals_masked();
drop function if exists private.assert_money_viewer();
drop function if exists private.run_dispute_late_alert();
-- private.cron_dispatch keeps its extra 'dispute-late-alert' case: harmless without the function being called.
-- To remove it, re-run the function body from 20261209100000_339_no_wallet.sql.
