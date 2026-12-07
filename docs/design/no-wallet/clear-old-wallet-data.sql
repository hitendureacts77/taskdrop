-- Clear the old wallet and withdrawal data on STAGING (owner, 7 Dec 2026, plan 1.40 C).
--
-- NOT a migration. Run it by hand, once, only after the owner's yes, after migration 339 is on staging and after the
-- razorpayx-payouts and razorpayx-webhook functions are gone. Run it as postgres (SQL editor), the whole file at once.
--
-- WHAT CANNOT BE UNDONE once it commits (take a backup of the tables below first if anyone may want them):
--   * every withdrawal (payouts), with its status, reference and bank or UPI text;
--   * every saved withdrawal bank account and UPI ID (payout_destinations), legal name and PAN (payout_profiles);
--   * every wallet change made by staff (wallet_adjustments);
--   * every top-up payment, and the amount in every wallet (set to 0; the empty rows stay, older functions read them);
--   * old notifications about the wallet and withdrawals.
--
-- NOT touched: every task (the 38 open ones first paid from a wallet were moved to pay per task holds), pay per task (task_holds, money_ledger, payout_accounts), payments for tasks and promotions, the
-- platform ledger, finished tasks, reviews, and admin_audit_log. The audit log can't be changed by design, so its old
-- lines about withdrawals stay. This run adds one line to it with the counts.
--
-- To try it first: change the last line from commit to rollback. The counts are the same and nothing is kept.

begin;
set local lock_timeout = '10s';
set local statement_timeout = '120s';

-- 1. Stop unless this is the staging test data we counted on 7 Dec 2026 (138 withdrawals, no open wallet task without a hold).
do $$
declare
  v_provider text := (select value #>> '{}' from public.settings where key = 'money_provider');
  v_payouts  integer := (select count(*) from public.payouts);
  v_open     integer := (select count(*) from public.tasks t
                          where t.funded_via = 'wallet'
                            and t.status not in ('COMPLETED', 'AUTO_COMPLETED', 'CANCELLED')
                            and not exists (select 1 from public.task_holds h where h.task_id = t.id));
begin
  if not exists (select 1 from pg_constraint where conname = 'settings_money_flow_plan_b') then
    raise exception 'Stop: migration 339 is not on this database.';
  end if;
  if v_provider is distinct from 'simulated' then
    raise exception 'Stop: money_provider is %, not simulated. This is only for staging test data.', coalesce(v_provider, 'not set');
  end if;
  if v_payouts > 138 or v_open > 0 then
    raise exception 'Stop: % withdrawals and % open wallet tasks without a hold, more than the 138 and 0 counted. Look first.', v_payouts, v_open;
  end if;
end $$;

-- 2. Our own triggers sleep: no pushes, no staff alerts, no events, and no copy of bank details into the audit log.
--    Foreign keys stay on. A failure anywhere rolls this back too.
alter table public.payouts             disable trigger user;
alter table public.wallets             disable trigger user;
alter table public.wallet_adjustments  disable trigger user;
alter table public.payout_destinations disable trigger user;
alter table public.payout_profiles     disable trigger user;
alter table public.payments            disable trigger user;
alter table public.notifications       disable trigger user;

create temporary table old_wallet_counts (n integer, what text, before_run bigint, after_run bigint) on commit drop;

create function pg_temp.old_wallet_now() returns table (n integer, what text, c bigint) language sql as $$
  select 2, 'withdrawals', count(*) from public.payouts
  union all select 3, 'saved withdrawal accounts', count(*) from public.payout_destinations
  union all select 4, 'withdrawal names and PANs', count(*) from public.payout_profiles
  union all select 5, 'staff wallet changes', count(*) from public.wallet_adjustments
  union all select 6, 'wallets with money', count(*) from public.wallets
   where balance_minor <> 0 or clearing_minor <> 0 or credits_minor <> 0
  union all select 7, 'top-up payments', count(*) from public.payments where purpose = 'topup'
  union all select 8, 'wallet and withdrawal notifications', count(*) from public.notifications
   where kind in ('wallet', 'wallet_refund', 'payout_paid', 'payout_failed')
     and coalesce(title, '') || ' ' || coalesce(body, '') ~* 'wallet|withdraw'
  -- These must be the same before and after.
  union all select 9, 'KEPT tasks', count(*) from public.tasks
  union all select 14, 'KEPT open tasks', count(*) from public.tasks where status not in ('COMPLETED', 'AUTO_COMPLETED', 'CANCELLED')
  union all select 10, 'KEPT wallet rows', count(*) from public.wallets
  union all select 11, 'KEPT holds', count(*) from public.task_holds
  union all select 12, 'KEPT pay per task ledger lines', count(*) from public.money_ledger
  union all select 13, 'KEPT task and promotion payments', count(*) from public.payments where purpose <> 'topup'
$$;

insert into old_wallet_counts (n, what, before_run) select * from pg_temp.old_wallet_now();

-- 3. Clear the data.
delete from public.payouts;
delete from public.payout_destinations;
delete from public.payout_profiles;
delete from public.wallet_adjustments;
update public.wallets set balance_minor = 0, clearing_minor = 0, credits_minor = 0, updated_at = now()
 where balance_minor <> 0 or clearing_minor <> 0 or credits_minor <> 0;
delete from public.payments p
 where p.purpose = 'topup' and p.promotion_id is null
   and not exists (select 1 from public.tasks t where t.funding_payment_id = p.id)
   and not exists (select 1 from public.task_promotions m where m.payment_id = p.id);
delete from public.notifications
 where kind in ('wallet', 'wallet_refund', 'payout_paid', 'payout_failed')
   and coalesce(title, '') || ' ' || coalesce(body, '') ~* 'wallet|withdraw';

-- 4. Count again, check, and leave one line in the audit log.
update old_wallet_counts o set after_run = x.c from pg_temp.old_wallet_now() x where x.n = o.n;

do $$
declare v_bad text;
begin
  select string_agg(what || ': ' || before_run || ' -> ' || after_run, '; ' order by n) into v_bad
    from old_wallet_counts
   where (n <= 8 and after_run <> 0) or (n > 8 and after_run <> before_run);
  if v_bad is not null then raise exception 'Stop, nothing was changed: %', v_bad; end if;
end $$;

insert into public.admin_audit_log (actor_kind, action, target_table, detail)
select 'operator', 'CLEAR old wallet data', 'payouts',
       (select string_agg(what || ' ' || before_run || ' to ' || after_run, ', ' order by n) from old_wallet_counts where n <= 8);

alter table public.payouts             enable trigger user;
alter table public.wallets             enable trigger user;
alter table public.wallet_adjustments  enable trigger user;
alter table public.payout_destinations enable trigger user;
alter table public.payout_profiles     enable trigger user;
alter table public.payments            enable trigger user;
alter table public.notifications       enable trigger user;

select what, before_run as before, after_run as after from old_wallet_counts order by n;

commit;
