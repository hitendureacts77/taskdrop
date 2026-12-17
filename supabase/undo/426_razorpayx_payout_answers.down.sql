-- Undo 426: the four functions as 341 made them, then the functions it added removed.
-- Put the Edge Functions back first (money, money-webhook, inngest call the new functions on the razorpayx rail).
-- The two columns, the ledger kind and any payout_returned lines stay: they are money records. private.payout_sends is
-- dropped only when it is empty, because a row there is a payout whose answer is still awaited.
begin;

create or replace function public.plan_b_claim_payout(p_payout_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_p public.worker_payouts;
  v_d private.payout_destinations;
begin
  perform private.assert_service();
  if private.money_paused() then return null; end if;
  select * into v_p from public.worker_payouts where id = p_payout_id for update;
  if not found or v_p.rail <> 'razorpayx' then return null; end if;
  -- A row RazorpayX already took (it has its id) is finished by the webhook, never sent twice.
  if not (v_p.status = 'due' or (v_p.status = 'sending' and v_p.moving_until < now() and v_p.provider_payout_id is null)) then
    return null;
  end if;
  select * into v_d from private.payout_destinations where user_id = v_p.worker_id;
  if not found then
    update public.worker_payouts set status = 'failed', note = 'The worker has no payout details', moving_until = null,
           updated_at = now() where id = v_p.id;
    perform private.emit_event('money.move_failed', jsonb_build_object('payout_id', v_p.id, 'task_id', v_p.task_id, 'part', 'payout'));
    return null;
  end if;
  update public.worker_payouts set status = 'sending', moving_until = now() + interval '10 minutes',
         attempts = attempts + 1, updated_at = now()
   where id = v_p.id;
  return jsonb_build_object(
    'payout_id', v_p.id, 'key', v_p.payout_key, 'amount_minor', v_p.amount_minor, 'worker_id', v_p.worker_id,
    'method', v_d.method, 'upi', v_d.upi, 'account_number', v_d.account_number, 'ifsc', v_d.ifsc,
    'holder_name', v_d.holder_name, 'razorpayx_contact_id', v_d.razorpayx_contact_id,
    'razorpayx_fund_account_id', v_d.razorpayx_fund_account_id);
end;
$$;
revoke all on function public.plan_b_claim_payout(uuid) from public, anon, authenticated;
grant execute on function public.plan_b_claim_payout(uuid) to service_role;

create or replace function private.finish_payout(p_payout_id uuid, p_ok boolean, p_final boolean, p_ref text, p_utr text,
                                                 p_note text, p_actor uuid)
returns text
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_p     public.worker_payouts;
  v_hold  public.task_holds;
  v_title text;
  v_utr   text := nullif(regexp_replace(coalesce(p_utr, ''), '[^A-Za-z0-9]', '', 'g'), '');
begin
  select * into v_p from public.worker_payouts where id = p_payout_id for update;
  if not found then raise exception 'That payout does not exist'; end if;
  if v_p.status in ('sent', 'cancelled') then return v_p.status; end if;

  if not coalesce(p_ok, false) then
    update public.worker_payouts
       set status = 'failed', moving_until = null, provider_payout_id = coalesce(p_ref, provider_payout_id),
           note = left(coalesce(p_note, 'The payout did not go through'), 300), updated_at = now()
     where id = v_p.id;
    perform private.emit_event('money.move_failed', jsonb_build_object('payout_id', v_p.id, 'task_id', v_p.task_id, 'part', 'payout'));
    return 'failed';
  end if;

  if not coalesce(p_final, false) then
    -- Taken by RazorpayX but still processing: keep the id so it is never sent again; the webhook finishes it.
    update public.worker_payouts
       set provider_payout_id = coalesce(p_ref, provider_payout_id), moving_until = null, updated_at = now()
     where id = v_p.id;
    return 'sending';
  end if;

  update public.worker_payouts
     set status = 'sent', provider_payout_id = coalesce(p_ref, provider_payout_id), utr = coalesce(v_utr, utr),
         note = coalesce(left(p_note, 300), note), moving_until = null, sent_by = p_actor, sent_at = now(), updated_at = now()
   where id = v_p.id
   returning * into v_p;
  select * into v_hold from public.task_holds where id = v_p.hold_id;
  perform private.ledger_add(v_hold, v_p.worker_id, 'paid_out', v_p.amount_minor, 'paid_out:' || v_p.id,
                             coalesce(v_p.utr, v_p.provider_payout_id));
  select left(t.title, 60) into v_title from public.tasks t where t.id = v_p.task_id;
  perform private.notify(v_p.worker_id, 'money_released', 'Your money was sent',
    private.rupees(v_p.amount_minor) || ' for ' || private.label(v_title) || ' was sent to your UPI or bank'
      || case when v_p.utr is not null then '. Reference: ' || v_p.utr || '.' else '.' end,
    v_p.task_id);
  return 'sent';
end;
$$;
revoke all on function private.finish_payout(uuid, boolean, boolean, text, text, text, uuid) from public, anon, authenticated;

create or replace function public.admin_mark_payout_sent(p_payout_id uuid, p_utr text, p_note text default null)
returns public.worker_payouts
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_me  uuid := private.assert_money_staff();
  v_p   public.worker_payouts;
  v_utr text := regexp_replace(coalesce(p_utr, ''), '[^A-Za-z0-9]', '', 'g');
begin
  if v_utr !~ '^[A-Za-z0-9]{6,40}$' then
    raise exception 'Type the bank reference (UTR) of the transfer: 6 to 40 letters or numbers.';
  end if;
  select * into v_p from public.worker_payouts where id = p_payout_id for update;
  if not found then raise exception 'That payout does not exist'; end if;
  if v_p.status = 'sent' then return v_p; end if;
  -- A RazorpayX payout is marked by hand only after it failed (staff then sent it themselves).
  if not (v_p.status = 'due' and v_p.rail = 'manual_bank') and v_p.status <> 'failed' then
    raise exception 'This payout is being sent by RazorpayX. Wait for it, or mark it failed first.';
  end if;
  perform private.finish_payout(v_p.id, true, true, null, v_utr, p_note, v_me);
  insert into public.admin_audit_log (actor, actor_kind, action, target_table, target_id, detail)
  values (v_me, 'admin', 'money.payout_sent', 'worker_payouts', v_p.id::text,
          private.rupees(v_p.amount_minor) || ' UTR ' || v_utr);
  select * into v_p from public.worker_payouts where id = p_payout_id;
  return v_p;
end;
$$;
revoke all on function public.admin_mark_payout_sent(uuid, text, text) from public, anon;
grant execute on function public.admin_mark_payout_sent(uuid, text, text) to authenticated;

create or replace function public.admin_mark_payout_failed(p_payout_id uuid, p_note text)
returns public.worker_payouts
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_me uuid := private.assert_money_staff();
  v_p  public.worker_payouts;
begin
  if char_length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Say what went wrong.'; end if;
  select * into v_p from public.worker_payouts where id = p_payout_id for update;
  if not found then raise exception 'That payout does not exist'; end if;
  if v_p.status not in ('due', 'sending') then raise exception 'Only a payout still to send can be marked failed.'; end if;
  -- RazorpayX has taken it (queued or processing): it will still arrive, so marking it failed here could pay twice.
  if v_p.status = 'sending' and v_p.provider_payout_id is not null then
    raise exception 'RazorpayX has already taken this payout. Wait for its answer before marking it failed.';
  end if;
  update public.worker_payouts set status = 'failed', note = left(trim(p_note), 300), moving_until = null, updated_at = now()
   where id = v_p.id returning * into v_p;
  insert into public.admin_audit_log (actor, actor_kind, action, target_table, target_id, detail)
  values (v_me, 'admin', 'money.payout_failed', 'worker_payouts', v_p.id::text, left(trim(p_note), 300));
  return v_p;
end;
$$;
revoke all on function public.admin_mark_payout_failed(uuid, text) from public, anon;
grant execute on function public.admin_mark_payout_failed(uuid, text) to authenticated;

drop function if exists public.plan_b_payout_returned(uuid, text, text);
drop function if exists public.plan_b_save_payout_ids(uuid, text, text);
drop function if exists public.plan_b_payouts_to_check(integer);
drop function if exists private.return_payout(uuid, text, text);
drop function if exists private.payout_paid_twice(uuid);

do $$
begin
  if exists (select 1 from private.payout_sends) then
    raise exception 'A RazorpayX payout is still being sent. Wait for its answer, then run this again.';
  end if;
  drop table private.payout_sends;
end;
$$;

commit;
