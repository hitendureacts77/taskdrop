-- 304: a paid promotion is never cancelled as "unpaid" (bug hunt, helper flow, 4 Dec).
--
-- Bug: task_promotions.payment_id is only filled when the campaign is switched on. Between the payment
-- being settled (payments.status = 'paid', payments.promotion_id = the campaign, migration 177) and the
-- switch-on (the webhook, the sync, or the app), the campaign still looked unpaid:
--   * cancel_promotion let the payer cancel it ("A promotion is waiting for payment... Cancel it and start
--     again" after leaving and coming back to the Promote screen), and
--   * start_promotion's clean-up cancelled it once it was 30 minutes old.
-- activate_promotion_from_payment then refused ('That campaign is no longer pending'): the money was kept
-- and no campaign ran.
--
-- Fix: both now also treat a campaign as paid when a settled payment names it (payments.promotion_id).
-- Only replaces the two function bodies (same signatures, grants restated). Nothing else changes.

create or replace function private.promotion_is_paid(p_promotion_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select exists (
    select 1 from public.task_promotions tp where tp.id = p_promotion_id and tp.payment_id is not null
  ) or exists (
    select 1 from public.payments p
     where p.promotion_id = p_promotion_id and p.status::text = 'paid'
  );
$$;
revoke all on function private.promotion_is_paid(uuid) from public, anon, authenticated;
comment on function private.promotion_is_paid(uuid) is
  'True when the campaign has a payment: switched on with one, or named by a settled promotion payment not yet applied (migration 304).';

create or replace function public.start_promotion(
  p_task_id uuid,
  p_days integer,
  p_amount_minor bigint
)
returns public.task_promotions
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_me   uuid := auth.uid();
  v_task public.tasks;
  v_row  public.task_promotions;
  v_day  bigint;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;
  if p_days is null or p_days < 1 or p_days > 30 then
    raise exception 'Choose between 1 and 30 days';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'Choose a budget';
  end if;
  if not (p_days = any (private.promo_lengths())) then
    raise exception 'That campaign length is not offered';
  end if;
  v_day := p_amount_minor / p_days;
  if p_amount_minor % p_days <> 0 or v_day % 100 <> 0
     or v_day < private.promo_cfg('min_day_minor', 2000) or v_day > private.promo_cfg('max_day_minor', 100000) then
    raise exception 'That budget is not offered';
  end if;

  select * into v_task from public.tasks where id = p_task_id;
  if not found then
    raise exception 'That task no longer exists';
  end if;
  if v_task.poster_id <> v_me then
    raise exception 'That is not your task';
  end if;
  if v_task.status::text <> 'OPEN' then
    raise exception 'Only an open post can be promoted';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('promo-start:' || p_task_id::text, 0));

  -- A payment page left open for 30 minutes no longer blocks the post.
  update public.task_promotions
     set status = 'cancelled', settled_at = now(), updated_at = now()
   where task_id = p_task_id and status = 'pending' and payment_id is null
     and not private.promotion_is_paid(task_promotions.id)
     and created_at <= now() - interval '30 minutes';

  select * into v_row from public.task_promotions
   where task_id = p_task_id and status in ('pending', 'active')
   order by created_at desc limit 1;
  if found then
    -- Asking again for the same thing while paying is not a second campaign.
    if v_row.status = 'pending' and v_row.days = p_days and v_row.amount_minor = p_amount_minor then
      return v_row;
    end if;
    raise exception 'This task already has a campaign running';
  end if;

  insert into public.task_promotions (task_id, user_id, amount_minor, days, day_budget_minor)
  values (p_task_id, v_me, p_amount_minor, p_days, v_day)
  returning * into v_row;

  return v_row;
end;
$$;
revoke all on function public.start_promotion(uuid, integer, bigint) from anon, public;
grant execute on function public.start_promotion(uuid, integer, bigint) to authenticated;

-- 046's cancel, for an unpaid campaign only (the payment page was left). A paid one runs to the end.
create or replace function public.cancel_promotion(p_promotion_id uuid)
returns public.task_promotions
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $fn$
declare v_me uuid := auth.uid(); v_row public.task_promotions;
begin
  if v_me is null then raise exception 'Not signed in'; end if;

  select * into v_row from public.task_promotions where id = p_promotion_id for update;
  if not found then raise exception 'That campaign no longer exists'; end if;
  if v_row.user_id <> v_me then raise exception 'That is not your campaign'; end if;
  if v_row.status not in ('pending', 'active') then
    raise exception 'That campaign has already finished';
  end if;
  if v_row.status = 'active' or private.promotion_is_paid(v_row.id) then
    raise exception 'A paid promotion runs to the end and cannot be stopped';
  end if;

  update public.task_promotions
     set status = 'cancelled', ends_at = least(coalesce(ends_at, now()), now()), updated_at = now()
   where id = v_row.id;
  perform private.settle_campaign(v_row.id);

  select * into v_row from public.task_promotions where id = p_promotion_id;
  return v_row;
end;
$fn$;
revoke all on function public.cancel_promotion(uuid) from public, anon;
grant execute on function public.cancel_promotion(uuid) to authenticated;
