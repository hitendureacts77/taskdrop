-- 257 -- Money promises kept: stopping a promotion gives back the unused part (B11), and a refund is
-- told to the payer with a ledger line (B10). Admin v2 test pass 2, 29 Nov 2026.
--
-- B11. The admin's Stop (admin_pause_promotion) told the advertiser "Whatever it had not used is back in
-- your wallet", but private.settle_campaign (203) books the whole paid amount as ad revenue and gives back
-- nothing. Owner decision 6 (admin redesign): stopping gives back the unused part.
--   * A promotion is always paid through a Razorpay Payment Link (payments.purpose = 'promotion'), and
--     under Plan B TaskDrop holds no balance, so the unused part goes back the way it came: a partial
--     Razorpay refund of that payment, the same path as refund-escrow. Not a wallet credit.
--   * admin_pause_promotion writes what is owed on the promotion (refund_due_minor = paid - spent) before
--     settling; settle_campaign books only the used part as ad revenue. The razorpay function's
--     refund-promotion action sends it (promotion_refund_due + the existing claim / record functions), so a
--     second press or a second caller can never send it twice: what is still owed is always
--     refund_due_minor - payments.refunded_minor, read under the claim.
--   * Natural expiry is unchanged: the Promote screen promises a run-on until the money is used and the
--     owner's rule (203) is that a paid promotion that ends by itself keeps what is left.
--   * The stop notice now says what really happens: the unused amount is being refunded to the account
--     the advertiser paid from, or nothing is left to refund.
--
-- B10. A refund sent by staff (refund-escrow from the admin) left the poster with no notice and no line in
-- their money record. A trigger on payments now tells the payer and appends a 'refunded' money_ledger row
-- whenever payments.refunded_minor goes up (escrow and promotion refunds alike, whoever sent it). The row
-- is once-only by idem_key.
--
-- Forward-only. Function bodies are the live ones (203 / 098) with only the marked lines changed.

-- ---- what is owed back on a stopped promotion --------------------------------------------------------
alter table public.task_promotions
  add column if not exists refund_due_minor bigint not null default 0
    check (refund_due_minor >= 0);
comment on column public.task_promotions.refund_due_minor is
  '257: the unused part owed back after staff stopped a paid promotion. Sent by the razorpay function '
  '(refund-promotion); what is still owed = refund_due_minor - payments.refunded_minor.';

-- ---- settle: the used part is revenue, the owed part is not (203 + 257) ------------------------------
create or replace function private.settle_campaign(p_promotion_id uuid)
returns bigint
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $fn$
declare
  v_promo public.task_promotions;
  v_kept  bigint;
begin
  select * into v_promo from public.task_promotions
   where id = p_promotion_id for update;
  if not found then return 0; end if;
  if v_promo.settled_at is not null then return 0; end if;

  if v_promo.payment_id is not null and v_promo.amount_minor > 0 then
    -- 257: a staff stop owes the unused part back; only the rest is TaskDrop's.
    v_kept := greatest(v_promo.amount_minor - least(v_promo.refund_due_minor, v_promo.amount_minor), 0);
    if v_kept > 0 then
      insert into public.platform_ledger (task_id, kind, amount_minor, note)
      values (v_promo.task_id, 'ad_revenue', v_kept,
              'promotion paid (top shows ' || least(v_promo.spent_minor, v_promo.amount_minor) || ' of ' || v_promo.amount_minor
              || case when v_promo.refund_due_minor > 0 then '; ' || v_promo.refund_due_minor || ' owed back' else '' end || ')');
    end if;
    perform private.notify(v_promo.user_id, 'promotion_ended', 'Promotion ended',
      (select count(distinct e.viewer_id) from public.ad_events e
        where e.promotion_id = v_promo.id and e.top and e.kind = 'impression')
      || case when (select t.kind::text from public.tasks t where t.id = v_promo.task_id) = 'service'
              then ' customers' else ' workers' end
      || ' saw it on top. Tap to see the results.', v_promo.task_id);
  end if;

  update public.task_promotions
     set status = case when status = 'cancelled' then 'cancelled' else 'expired' end,
         settled_at = now(),
         updated_at = now()
   where id = v_promo.id;

  return least(v_promo.refund_due_minor, v_promo.amount_minor);
end;
$fn$;
revoke all on function private.settle_campaign(uuid) from public, anon, authenticated;

-- ---- staff stop (098 + 257) --------------------------------------------------------------------------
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

  -- 257: only money actually paid can be owed back; an unpaid one just closes.
  if v_row.payment_id is not null and v_row.amount_minor > 0 then
    v_unused := greatest(v_row.amount_minor - least(coalesce(v_row.spent_minor, 0), v_row.amount_minor), 0);
  end if;

  update public.task_promotions
     set status = 'cancelled', ends_at = least(coalesce(ends_at, now()), now()), updated_at = now(),
         refund_due_minor = v_unused
   where id = v_row.id;

  -- What was delivered is booked as revenue; what was not is owed back (sent by refund-promotion).
  perform private.settle_campaign(v_row.id);

  perform private.notify(v_row.user_id, 'admin_promo_stopped',
    'Your promotion was stopped',
    'TaskDrop stopped your promotion. '
    || case when v_unused > 0
            then 'The ' || private.rupees(v_unused) || ' it had not used is being refunded to the account you paid from. '
            when v_row.payment_id is not null
            then 'It had already used all of its budget, so there is nothing left to refund. '
            else '' end
    || 'Reason: ' || left(v_reason, 200),
    v_row.task_id);

  perform public.admin_log_event('pause_promotion', v_row.id::text,
    left('task ' || v_row.task_id || '; refund owed ' || v_unused || '; ' || v_reason, 500));

  select * into v_row from public.task_promotions where id = p_promotion_id;
  return v_row;
end;
$$;
revoke all on function public.admin_pause_promotion(uuid, text) from public, anon;
grant execute on function public.admin_pause_promotion(uuid, text) to authenticated;

-- ---- what refund-promotion may send ------------------------------------------------------------------
-- Service role only (the razorpay function, after it checked the caller is money staff).
create or replace function public.promotion_refund_due(p_promotion_id uuid)
returns table (payment_id uuid, provider_payment_id text, provider_ref text, due_minor bigint, reason text)
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $fn$
declare
  v_promo public.task_promotions;
  v_pay   public.payments;
begin
  perform private.assert_service();
  select * into v_promo from public.task_promotions where id = p_promotion_id;
  if not found then
    return query select null::uuid, null::text, null::text, 0::bigint, 'That promotion no longer exists'::text; return;
  end if;
  if v_promo.status <> 'cancelled' or v_promo.settled_at is null or v_promo.refund_due_minor <= 0 then
    return query select null::uuid, null::text, null::text, 0::bigint, 'Nothing is owed back on this promotion'::text; return;
  end if;
  select * into v_pay from public.payments where id = v_promo.payment_id;
  if not found or v_pay.status <> 'paid' or v_pay.purpose <> 'promotion' then
    return query select null::uuid, null::text, null::text, 0::bigint, 'No settled payment behind this promotion'::text; return;
  end if;
  return query select v_pay.id, v_pay.provider_payment_id, v_pay.provider_ref,
    greatest(least(v_promo.refund_due_minor, v_pay.amount_minor) - coalesce(v_pay.refunded_minor, 0), 0)::bigint,
    case when least(v_promo.refund_due_minor, v_pay.amount_minor) - coalesce(v_pay.refunded_minor, 0) > 0
         then null::text else 'Already refunded'::text end;
end;
$fn$;
revoke all on function public.promotion_refund_due(uuid) from public, anon, authenticated;
grant execute on function public.promotion_refund_due(uuid) to service_role;

-- ---- B10 + B11: tell the payer, and one ledger line per refund ---------------------------------------
create or replace function private.on_payment_refunded()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $fn$
declare
  v_delta bigint := coalesce(new.refunded_minor, 0) - coalesce(old.refunded_minor, 0);
  v_title text;
  v_task  uuid := new.task_id;
begin
  if v_delta <= 0 then return new; end if;

  if new.purpose = 'promotion' and new.promotion_id is not null then
    select p.task_id into v_task from public.task_promotions p where p.id = new.promotion_id;
    v_task := coalesce(v_task, new.task_id);
  end if;
  select left(t.title, 80) into v_title from public.tasks t where t.id = v_task;

  insert into public.money_ledger (task_id, user_id, kind, amount_minor, provider_ref, idem_key)
  values (v_task, new.user_id, 'refunded', v_delta, new.refund_ref,
          'payment_refund:' || new.id || ':' || new.refunded_minor)
  on conflict (idem_key) do nothing;

  perform private.notify(new.user_id, 'refund_sent',
    case when new.purpose = 'promotion' then 'Promotion refund sent' else 'Refund sent' end,
    private.rupees(v_delta)
    || case when new.purpose = 'promotion'
            then ' your promotion' || coalesce(' for "' || v_title || '"', '') || ' had not used'
            else coalesce(' for "' || v_title || '"', '') end
    || ' is on its way back to the account you paid from. Banks usually take 5 to 7 working days.',
    v_task);
  return new;
end;
$fn$;
revoke all on function private.on_payment_refunded() from public, anon, authenticated;

drop trigger if exists payments_on_refunded on public.payments;
create trigger payments_on_refunded after update of refunded_minor on public.payments
  for each row when (coalesce(new.refunded_minor, 0) > coalesce(old.refunded_minor, 0))
  execute function private.on_payment_refunded();
