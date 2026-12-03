-- 309: promotion money never comes back (owner decision, 3 Dec 2026, from the 3 Dec bug hunt).
--
-- Owner: "If someone is promoting, they shouldn't be deleting or cancelling it; money that goes to promotion
-- does not come back." Paths checked:
--   * the payer's cancel: refused for a paid campaign since 304 (cancel_promotion), unchanged;
--   * post closed, cancelled or deleted: settle_finished_campaigns ends the campaign and settle_campaign books
--     the paid amount as ad revenue (refund_due_minor is 0); a deleted task cascades its campaigns away;
--     neither refunds, unchanged;
--   * natural expiry: keeps what is left since 203, unchanged;
--   * staff stop (admin_pause_promotion): 257 owed the unused part back (refund_due_minor, sent by the razorpay
--     function's refund-promotion). Now nothing is owed and the notice says so. promotion_refund_due and
--     refund-promotion stay, so a refund already owed by a stop made before 309 can still be sent;
--   * the escrow refund (escrow_refund_due) only ever reads a task's funding payment, never a promotion's.
--
-- New: a promotion payment that settles after its campaign was cancelled (activate_promotion_from_payment
-- used to refuse, 'That campaign is no longer pending', leaving the money with no record). Now, if the post
-- is still open, nothing else runs on it and staff did not stop it, the campaign starts; otherwise the money
-- is kept: booked once as ad revenue in platform_ledger with the reason, and the payer is told. Never refunded.
--
-- Also: the account deletion blocker no longer promises unspent promotion budget back under Plan B.
--
-- Function bodies are the live ones (257, 177, 268) with only the lines marked 309 changed. Add-only.

create or replace function public.admin_pause_promotion(p_promotion_id uuid, p_reason text)
returns public.task_promotions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor  uuid := private.assert_money_staff();
  v_row    public.task_promotions;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_unused bigint := 0;
begin
  if v_reason is null then
    raise exception 'Say why you are stopping this promotion';
  end if;

  select * into v_row from public.task_promotions where id = p_promotion_id for update;
  if not found then
    raise exception 'That promotion no longer exists';
  end if;
  if v_row.status not in ('pending', 'active') then
    raise exception 'That promotion has already finished';
  end if;

  -- 309 (owner, 3 Dec): promotion money never comes back, a staff stop included, so nothing is owed
  -- (v_unused stays 0). 257 owed the unused part back here.

  update public.task_promotions
     set status = 'cancelled', ends_at = least(coalesce(ends_at, now()), now()), updated_at = now(),
         refund_due_minor = v_unused
   where id = v_row.id;

  -- 309: a paid promotion is all revenue (refund_due_minor is 0); an unpaid one books nothing.
  perform private.settle_campaign(v_row.id);

  perform private.notify(v_row.user_id, 'admin_promo_stopped',
    'Your promotion was stopped',
    'TaskDrop stopped your promotion. '
    || case when v_row.payment_id is not null
            then 'Promotion money isn''t refunded. '
            else '' end
    || 'Reason: ' || left(v_reason, 200),
    v_row.task_id);

  perform public.admin_log_event('pause_promotion', v_row.id::text,
    left('task ' || v_row.task_id || '; not refunded (309); ' || v_reason, 500));

  select * into v_row from public.task_promotions where id = p_promotion_id;
  return v_row;
end;
$$;
revoke all on function public.admin_pause_promotion(uuid, text) from public, anon;
grant execute on function public.admin_pause_promotion(uuid, text) to authenticated;

create or replace function public.activate_promotion_from_payment(p_payment_id uuid)
returns public.task_promotions
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_pay public.payments;
  v_row public.task_promotions;
  v_title   text;     -- 309
  v_task_st text;     -- 309
  v_staff   boolean;  -- 309
  v_other   boolean;  -- 309
begin
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found or v_pay.purpose::text <> 'promotion' or v_pay.status::text <> 'paid' then
    return null;
  end if;

  -- Already running a campaign (an earlier call, or the app): nothing more to do.
  select * into v_row from public.task_promotions where payment_id = p_payment_id;
  if found then
    return v_row;
  end if;

  if v_pay.promotion_id is not null then
    select * into v_row from public.task_promotions
     where id = v_pay.promotion_id for update;
  else
    select * into v_row from public.task_promotions p
     where p.user_id = v_pay.user_id
       and p.task_id is not distinct from v_pay.task_id
       and p.status = 'pending'
       and p.payment_id is null
       and p.amount_minor = v_pay.amount_minor
       and p.created_at <= v_pay.created_at
     order by p.created_at desc, p.id
     limit 1
     for update;
  end if;
  if not found then
    return null;
  end if;

  -- The checks of activate_promotion (111), for the payment's owner instead of the caller.
  if v_row.user_id <> v_pay.user_id then
    raise exception 'That is not your campaign';
  end if;
  if v_row.status = 'active' then
    return v_row;
  end if;
  -- 309: a cancelled campaign is handled below (paid after it was cancelled); anything else is refused.
  if v_row.status not in ('pending', 'cancelled') then
    raise exception 'That campaign is no longer pending';
  end if;
  if v_pay.task_id is distinct from v_row.task_id then
    raise exception 'That payment was not for this campaign';
  end if;
  if v_pay.amount_minor < v_row.amount_minor then
    raise exception 'That payment does not cover the campaign';
  end if;
  if v_row.payment_id is not null and v_row.payment_id <> p_payment_id then
    raise exception 'That payment already runs another campaign';
  end if;

  -- 309: the payment settled after the campaign was cancelled (the payment page was left, then paid; or
  -- the 30-minute clean-up). Owner, 3 Dec: promotion money never comes back. If the post is still open,
  -- nothing else runs on it and staff did not stop this campaign, it starts now: they get what they paid
  -- for. Otherwise the money is kept, booked as ad revenue and the payer is told. Never refunded.
  if v_row.status = 'cancelled' then
    -- The same lock start_promotion takes, so a new campaign cannot start on this post meanwhile.
    perform pg_advisory_xact_lock(hashtextextended('promo-start:' || v_row.task_id::text, 0));
    select left(t.title, 80), t.status::text into v_title, v_task_st from public.tasks t where t.id = v_row.task_id;
    v_staff := exists (select 1 from public.admin_audit_log a
                        where a.action = 'pause_promotion' and a.target_id = v_row.id::text);
    v_other := exists (select 1 from public.task_promotions o
                        where o.task_id = v_row.task_id and o.id <> v_row.id
                          and (o.status = 'active' or (o.status = 'pending' and private.promotion_is_paid(o.id))));

    update public.payments set credited_at = coalesce(credited_at, now()) where id = v_pay.id;

    if v_task_st = 'OPEN' and not v_staff and not v_other then
      -- An unpaid campaign started meanwhile gives way to the paid one.
      update public.task_promotions o
         set status = 'cancelled', settled_at = coalesce(o.settled_at, now()), updated_at = now()
       where o.task_id = v_row.task_id and o.id <> v_row.id and o.status = 'pending'
         and o.payment_id is null and not private.promotion_is_paid(o.id);

      update public.task_promotions
         set status = 'active',
             payment_id = p_payment_id,
             starts_at = now(),
             ends_at = now() + make_interval(days => v_row.days),
             settled_at = null,
             refund_due_minor = 0,
             updated_at = now()
       where id = v_row.id
      returning * into v_row;

      perform private.notify(v_row.user_id, 'promotion_started', 'Your promotion has started',
        'Your payment arrived after the promotion was cancelled. '
        || coalesce('"' || v_title || '" is still open, so ', 'Your post is still open, so ')
        || 'it runs now for ' || v_row.days || case when v_row.days = 1 then ' day.' else ' days.' end,
        v_row.task_id);
      return v_row;
    end if;

    -- Kept: tied to this payment so a second call returns early above, and booked once as revenue.
    update public.task_promotions
       set payment_id = p_payment_id, settled_at = coalesce(settled_at, now()), refund_due_minor = 0, updated_at = now()
     where id = v_row.id
    returning * into v_row;

    insert into public.platform_ledger (task_id, kind, amount_minor, note)
    values (v_row.task_id, 'ad_revenue', v_pay.amount_minor,
            'promotion ' || v_row.id || ' paid after it was cancelled ('
            || case when v_staff then 'stopped by staff'
                    when coalesce(v_task_st, '') <> 'OPEN' then 'post no longer open'
                    else 'another promotion running' end
            || '): kept, not refunded (309)');

    perform private.notify(v_row.user_id, 'promotion_payment_kept', 'Promotion payment received',
      private.rupees(v_pay.amount_minor) || coalesce(' for promoting "' || v_title || '"', ' for a promotion')
      || ' arrived after the promotion was cancelled'
      || case when v_staff then ''
              when coalesce(v_task_st, '') <> 'OPEN' then ' and the post is no longer open'
              else ' while another promotion was running' end
      || ', so it could not run. Promotion money isn''t refunded.',
      v_row.task_id);
    return v_row;
  end if;

  update public.payments set credited_at = coalesce(credited_at, now()) where id = v_pay.id;

  update public.task_promotions
     set status = 'active',
         payment_id = p_payment_id,
         starts_at = now(),
         ends_at = now() + make_interval(days => v_row.days),
         updated_at = now()
   where id = v_row.id
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.activate_promotion_from_payment(uuid) from public, anon, authenticated;
grant execute on function public.activate_promotion_from_payment(uuid) to service_role;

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
        then 'A promotion is still running or being settled. Delete your account once it ends. Promotion money isn''t refunded.' -- 309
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
