-- 316: a Razorpay Route webhook is recorded and acted on in one database step (full app review F13, 3 Dec 2026).
--
-- Before: money-webhook read the admin switches, then called plan_b_mark_paid (or fund_authorized, payee_status,
-- record_admin_alert), then ran any late refund at Razorpay, and only then wrote the event id with
-- plan_b_first_webhook and answered. A slow Razorpay kept the answer waiting, so Razorpay sent the event again.
--
-- Now the function checks the signature (no database), makes ONE call to plan_b_webhook_apply and answers. This
-- function writes the event id and does the database part of the event in the same transaction:
--   * the first delivery of an event id is recorded AND applied, or neither is (an error rolls both back, the
--     function answers 500 and Razorpay sends it again), so an event is never lost;
--   * a repeat delivery of an id already recorded changes nothing and says so ('duplicate'), so an event is never
--     applied twice (each step it calls is also safe to repeat on its own, as before).
-- The only outside call left, a late payment's refund, runs after the answer; the hold is already 'refund_asked',
-- so the money-moves job retries it if that background run does not finish.
--
-- Answers jsonb: { first: bool, result: text, hold_id: uuid | null }.
--   result: what the step said (plan_b_mark_paid / plan_b_fund_authorized words), 'payee', 'alerted',
--           'ignored' (an event with nothing for us), or 'duplicate'.

create or replace function public.plan_b_webhook_apply(
  p_provider     text,
  p_event_id     text,
  p_kind         text,
  p_raw          text default null,
  p_order_id     text default null,
  p_payment_id   text default null,
  p_transfer_id  text default null,
  p_amount_minor bigint default null,
  p_account_id   text default null,
  p_payee_status text default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_rows   integer;
  v_result text := 'ignored';
  v_hold   uuid;
  v_raw    text := left(coalesce(nullif(p_raw, ''), p_kind, ''), 60);
begin
  perform private.assert_service();
  if coalesce(p_provider, '') = '' or coalesce(p_event_id, '') = '' then
    raise exception 'A webhook needs a provider and an event id' using errcode = '22023';
  end if;

  insert into public.money_webhook_events (provider, event_id, kind)
  values (p_provider, left(p_event_id, 200), v_raw)
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return jsonb_build_object('first', false, 'result', 'duplicate', 'hold_id', null);
  end if;

  if p_kind = 'payment.paid' and p_order_id is not null then
    v_result := public.plan_b_mark_paid(p_order_id, p_payment_id, p_transfer_id, p_amount_minor);
    if v_result = 'refund' then
      select id into v_hold from public.task_holds where provider_order_id = p_order_id limit 1;
    end if;
  elsif p_kind = 'payment.authorized' and p_order_id is not null then
    v_result := public.plan_b_fund_authorized(p_order_id, p_payment_id, p_amount_minor);
  elsif p_kind = 'payee.status' and p_account_id is not null and p_payee_status is not null then
    perform public.plan_b_payee_status(p_provider, p_account_id, p_payee_status, null);
    v_result := 'payee';
  elsif p_kind = 'move.failed' then
    perform public.record_admin_alert(
      'money_move_failed',
      'A Razorpay money move failed',
      format('Razorpay reported %s. Open Money, then the holds list, to check and retry.', v_raw),
      jsonb_build_object('event', v_raw, 'payment_id', p_payment_id)
    );
    v_result := 'alerted';
  end if;

  return jsonb_build_object('first', true, 'result', coalesce(v_result, 'ignored'), 'hold_id', v_hold);
end;
$$;

revoke all on function public.plan_b_webhook_apply(text, text, text, text, text, text, text, bigint, text, text)
  from public, anon, authenticated;
grant execute on function public.plan_b_webhook_apply(text, text, text, text, text, text, text, bigint, text, text)
  to service_role;
