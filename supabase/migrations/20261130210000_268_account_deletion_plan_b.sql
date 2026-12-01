-- 268: account deletion knows about Plan B (pay per task).
--
-- private.account_deletion_blockers (087) was written for the wallet. Under
-- Plan B there is no wallet: money for a hire sits in public.task_holds while the
-- payment company holds it, then is released to the helper, refunded to the
-- customer, or split. The old blockers never looked at task_holds, so a person
-- could delete their account while money for one of their jobs was still held
-- or on its way, and the messages told them to "withdraw" from a wallet that
-- Plan B does not have (FULL_APP_REVIEW_2026-11-30, account deletion).
--
-- What changes (same signature, same [{code, message}] shape, read by
-- account_deletion_check() and delete_account(), whose first message is what
-- the person sees):
--   * New blockers, checked for both the customer and the helper on a hold:
--       HOLD_PAYING  a hire payment was started and is not paid or lapsed yet
--       HOLD_HELD    money for a job is held and the job is not settled
--       HOLD_TO_YOU  a release, refund or split is on its way to this person
--       HOLD_MOVING  a release, refund or split is on its way to the other party
--       HOLD_FAILED  a money move failed and staff must finish it
--     Settled holds (released, refunded, split, expired) never block.
--   * Wallet-era messages are worded for the live money flow: under Plan B a
--     leftover wallet balance is "your old TaskDrop wallet" and support sends it;
--     nothing tells a Plan B person to withdraw. Wallet mode keeps its words.
--   * Every wallet-era check is kept: an old balance, a clearing amount or a
--     withdrawal in flight still blocks, whichever flow is live.
-- Forward-only. No table changes.

create or replace function private.account_deletion_blockers(p_user uuid, p_by_admin boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out     jsonb := '[]'::jsonb;
  v_wallet  public.wallets;
  v_n       integer;
  v_minor   bigint;
  v_min     numeric := private.setting_num('min_withdraw_minor', 10000);
  v_planb   boolean := private.plan_b_on();
  rupees    text;
begin
  if exists (select 1 from public.user_roles where user_id = p_user and role = 'admin') then
    v_out := v_out || jsonb_build_object('code', 'ADMIN',
      'message', 'Admin accounts can’t be deleted from the app. Remove the admin role first.');
  end if;

  if not p_by_admin and exists (select 1 from public.user_suspensions where user_id = p_user and lifted_at is null) then
    v_out := v_out || jsonb_build_object('code', 'SUSPENDED',
      'message', 'This account is suspended. Write to Help & support to close it.');
  end if;

  -- ---------------------------------------------- Plan B: money for a hire --
  -- Looked at whatever flow is live: a hold made under Plan B stays open after
  -- a switch back to the wallet.

  -- A move failed. Staff finish it by hand (admin retry), so support is the way.
  if exists (select 1 from public.task_holds
              where (poster_id = p_user or worker_id = p_user) and status = 'failed') then
    v_out := v_out || jsonb_build_object('code', 'HOLD_FAILED',
      'message', 'A payment on one of your jobs didn’t go through and our team is finishing it. Write to Help & support, then delete your account once it’s done.');
  end if;

  -- Money on its way to this person: a release or split to the helper, a refund
  -- or split back to the customer.
  select count(*), coalesce(sum(case when h.worker_id = p_user then coalesce(h.release_minor, 0)
                                     else coalesce(h.refund_minor, 0) end), 0)
    into v_n, v_minor
    from public.task_holds h
   where (h.worker_id = p_user and h.status in ('release_asked', 'split_asked'))
      or (h.poster_id = p_user and h.status in ('refund_asked', 'split_asked'));
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'HOLD_TO_YOU',
      'message', case when v_minor > 0
                      then '₹' || to_char(v_minor / 100.0, 'FM99999999990.00') || ' is on its way to you.'
                      else 'A payment is on its way to you.' end
        || ' Wait until it arrives, then delete your account.');
  end if;

  -- Money moving to the other person on one of this person's jobs.
  if exists (select 1 from public.task_holds h
              where (h.poster_id = p_user and h.status = 'release_asked')
                 or (h.worker_id = p_user and h.status = 'refund_asked')) then
    v_out := v_out || jsonb_build_object('code', 'HOLD_MOVING',
      'message', 'A payment on one of your jobs is still being settled. Try again once it’s done.');
  end if;

  -- Money held for a job that is not settled yet.
  select count(*), coalesce(sum(case when h.poster_id = p_user then h.charged_minor else h.worker_share_minor end), 0)
    into v_n, v_minor
    from public.task_holds h
   where (h.poster_id = p_user or h.worker_id = p_user) and h.status = 'held';
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'HOLD_HELD',
      'message', '₹' || to_char(v_minor / 100.0, 'FM99999999990.00') || ' is held for '
        || case when v_n = 1 then 'a job that isn’t finished.' else v_n || ' jobs that aren’t finished.' end
        || ' Finish or cancel ' || case when v_n = 1 then 'it' else 'them' end || ' first, so the money goes where it should.');
  end if;

  -- A hire payment was started and has not been paid or lapsed yet.
  if exists (select 1 from public.task_holds
              where (poster_id = p_user or worker_id = p_user) and status = 'awaiting_payment') then
    v_out := v_out || jsonb_build_object('code', 'HOLD_PAYING',
      'message', case when exists (select 1 from public.task_holds
                                    where poster_id = p_user and status = 'awaiting_payment')
                      then 'A payment you started to hire someone hasn’t finished.'
                      else 'Someone is paying to hire you.' end
        || ' Try again once it’s paid or has lapsed.');
  end if;

  -- ------------------------------------------------- wallet (older money) --
  select * into v_wallet from public.wallets where user_id = p_user;
  if coalesce(v_wallet.balance_minor, 0) <> 0 then
    rupees := to_char(v_wallet.balance_minor / 100.0, 'FM99999999990.00');
    v_out := v_out || jsonb_build_object('code', 'BALANCE',
      'message', case
        when v_wallet.balance_minor < 0 then
          case when v_planb
               then 'Your old TaskDrop wallet is ₹' || ltrim(rupees, '-') || ' below zero. Write to Help & support to settle it first.'
               else 'Your wallet is ₹' || ltrim(rupees, '-') || ' below zero. Write to Help & support to settle it first.' end
        when v_planb then
          'You have ₹' || rupees || ' left in your old TaskDrop wallet. Write to Help & support and we’ll send it to you, then delete your account.'
        when v_wallet.balance_minor < v_min then
          'You have ₹' || rupees || ' in your wallet, below the withdrawal minimum. Write to Help & support and we’ll send it to you, then delete your account.'
        else
          'You have ₹' || rupees || ' in your wallet. Withdraw it first.'
      end);
  end if;
  if coalesce(v_wallet.clearing_minor, 0) > 0 or coalesce(v_wallet.credits_minor, 0) > 0 then
    rupees := to_char((coalesce(v_wallet.clearing_minor, 0) + coalesce(v_wallet.credits_minor, 0)) / 100.0, 'FM99999999990.00');
    v_out := v_out || jsonb_build_object('code', 'CLEARING',
      'message', case when v_planb
        then '₹' || rupees || ' of older earnings is still clearing in your old TaskDrop wallet. Write to Help & support and we’ll send it to you, then delete your account.'
        else '₹' || rupees || ' of earnings is still clearing. Once it lands in your wallet, withdraw it, then delete your account.' end);
  end if;

  if exists (select 1 from public.payouts where user_id = p_user and status in ('requested', 'processing')) then
    v_out := v_out || jsonb_build_object('code', 'PAYOUT',
      'message', 'Money is still on its way to your bank or UPI. Wait until it arrives.');
  end if;

  -- ------------------------------------------------------------- tasks --
  select count(*) into v_n from public.tasks
   where poster_id = p_user
     and status in ('LOCKED', 'TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED', 'DISPUTED');
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'TASKS_ACTIVE',
      'message', case when v_n = 1 then 'One of your requests is in progress.' else v_n || ' of your requests are in progress.' end
        || ' Finish or cancel ' || case when v_n = 1 then 'it' else 'them' end || ' first.');
  end if;

  select count(*) into v_n from public.tasks
   where poster_id = p_user and status = 'OPEN'
     and funded_at is not null and wallet_refunded_at is null;
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'TASKS_FUNDED',
      'message', case when v_n = 1 then 'One open request is already paid for.' else v_n || ' open requests are already paid for.' end
        || ' Cancel ' || case when v_n = 1 then 'it' else 'them' end
        || case when v_planb then ' so the money comes back to you first.'
                else ' so the money comes back to your wallet, then withdraw it.' end);
  end if;

  select count(*) into v_n from public.assignments where worker_id = p_user and status in ('assigned', 'started');
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'WORK_ACTIVE',
      'message', case when v_n = 1 then 'You have a job in progress.' else 'You have ' || v_n || ' jobs in progress.' end
        || ' Finish it or step off it first.');
  end if;

  if exists (select 1 from public.task_promotions
              where user_id = p_user and status in ('active', 'cancelled') and settled_at is null) then
    v_out := v_out || jsonb_build_object('code', 'PROMOTION',
      'message', case when v_planb
        then 'A promotion is still running or being settled. Delete your account once it ends and any unspent budget is back with you.'
        else 'A promotion is still running or being settled. Delete your account once it ends and any unspent budget is back in your wallet.' end);
  end if;

  if exists (select 1 from public.payments
              where user_id = p_user and status = 'created' and created_at > now() - interval '1 hour') then
    v_out := v_out || jsonb_build_object('code', 'PAYMENT_PENDING',
      'message', 'A payment you started is still going through. Try again in an hour.');
  end if;

  return v_out;
end;
$$;
revoke all on function private.account_deletion_blockers(uuid, boolean) from public, anon, authenticated;
