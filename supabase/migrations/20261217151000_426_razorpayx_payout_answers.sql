-- 426: one RazorpayX payout is one transfer, whatever order its answers come in (rail 'razorpayx', off by default).
--
--   1. The destination is kept from the first attempt until there is an answer (private.payout_sends), so a retry is
--      the same request even when the worker changes their details meanwhile.
--   2. "Failed" needs an answer. Staff cannot mark a payout failed while RazorpayX may still be sending it, and an
--      answer without a payout id leaves the payout where it was (it is looked up again by our reference).
--   3. Money the bank sends back after "processed" makes the payout failed again: the ledger gets a payout_returned
--      line, the worker and finance are told, and late or repeated messages change nothing.
--   4. A second transfer for one payout is never dropped silently: a different bank reference is refused, and a payout
--      staff paid themselves that RazorpayX also paid is reported once.
--   5. Payouts still "sending" after 3 hours are asked about (plan_b_payouts_to_check).
--
-- From 341: plan_b_claim_payout, finish_payout, admin_mark_payout_sent, admin_mark_payout_failed.
-- plan_b_save_razorpayx_ids stays for functions not deployed yet; plan_b_save_payout_ids replaces it.
-- Only adds. Forward-only, safe to run twice. supabase/tests/razorpayx_payout_answers_426.test.sql.

-- What was on the way: the destination of a RazorpayX payout from its first attempt until it is sent or failed, so a
-- retry is always the same request. Removed as soon as there is an answer; worker_payouts never holds bank details.
create table if not exists private.payout_sends (
  payout_id                  uuid primary key references public.worker_payouts (id) on delete cascade,
  method                     text not null check (method in ('upi', 'bank')),
  upi                        text,
  account_number             text,
  ifsc                       text,
  holder_name                text not null,
  razorpayx_contact_id       text,
  razorpayx_fund_account_id  text,
  created_at                 timestamptz not null default now()
);
comment on table private.payout_sends is
  '426: where a RazorpayX payout in progress goes. One row while it is being sent, none after. Server only.';
revoke all on private.payout_sends from public, anon, authenticated;

alter table public.worker_payouts add column if not exists returned_at   timestamptz;
alter table public.worker_payouts add column if not exists paid_twice_at timestamptz;
comment on column public.worker_payouts.returned_at is '426: RazorpayX said the bank sent this money back. Later messages about the same payout are ignored.';
comment on column public.worker_payouts.paid_twice_at is '426: two transfers were seen for this payout; staff were told once.';

alter table public.money_ledger drop constraint if exists money_ledger_kind_check;
alter table public.money_ledger add constraint money_ledger_kind_check
  check (kind in ('paid', 'on_hold', 'hold_cancelled', 'released', 'fine_paid',
                  'refunded', 'service_fee', 'commission', 'paid_out', 'payout_returned'));

-- Tell finance, once a payout, that two transfers may exist for it.
create or replace function private.payout_paid_twice(p_payout_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task uuid;
begin
  update public.worker_payouts set paid_twice_at = now(), updated_at = now()
   where id = p_payout_id and paid_twice_at is null
   returning task_id into v_task;
  if not found then return; end if;
  perform private.emit_event('money.move_failed',
    jsonb_build_object('payout_id', p_payout_id, 'task_id', v_task, 'part', 'payout_twice'));
end;
$$;
revoke all on function private.payout_paid_twice(uuid) from public, anon, authenticated;

create or replace function public.plan_b_claim_payout(p_payout_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_p public.worker_payouts;
  v_d private.payout_destinations;
  v_s private.payout_sends; -- 426
begin
  perform private.assert_service();
  if private.money_paused() then return null; end if;
  select * into v_p from public.worker_payouts where id = p_payout_id for update;
  if not found or v_p.rail <> 'razorpayx' then return null; end if;
  -- A row RazorpayX already took (it has its id) is finished by the webhook, never sent twice.
  if not (v_p.status = 'due' or (v_p.status = 'sending' and v_p.moving_until < now() and v_p.provider_payout_id is null)) then
    return null;
  end if;
  -- 426: where this payout goes is fixed once it may have been sent (it has a fund account), so every retry is the same
  -- request. Until then it follows the details on file.
  select * into v_s from private.payout_sends where payout_id = v_p.id;
  if v_s.razorpayx_fund_account_id is null then
    select * into v_d from private.payout_destinations where user_id = v_p.worker_id;
    if not found then
      delete from private.payout_sends where payout_id = v_p.id;
      update public.worker_payouts set status = 'failed', note = 'The worker has no payout details', moving_until = null,
             updated_at = now() where id = v_p.id;
      perform private.emit_event('money.move_failed', jsonb_build_object('payout_id', v_p.id, 'task_id', v_p.task_id, 'part', 'payout'));
      return null;
    end if;
    insert into private.payout_sends as s (payout_id, method, upi, account_number, ifsc, holder_name,
                                           razorpayx_contact_id, razorpayx_fund_account_id)
    values (v_p.id, v_d.method, v_d.upi, v_d.account_number, v_d.ifsc, v_d.holder_name,
            v_d.razorpayx_contact_id, v_d.razorpayx_fund_account_id)
    on conflict (payout_id) do update
       set method = excluded.method, upi = excluded.upi, account_number = excluded.account_number, ifsc = excluded.ifsc,
           holder_name = excluded.holder_name, razorpayx_contact_id = excluded.razorpayx_contact_id,
           razorpayx_fund_account_id = excluded.razorpayx_fund_account_id
    returning * into v_s;
  end if;
  update public.worker_payouts set status = 'sending', moving_until = now() + interval '10 minutes',
         attempts = attempts + 1, updated_at = now()
   where id = v_p.id;
  return jsonb_build_object(
    'payout_id', v_p.id, 'key', v_p.payout_key, 'amount_minor', v_p.amount_minor, 'worker_id', v_p.worker_id,
    'method', v_s.method, 'upi', v_s.upi, 'account_number', v_s.account_number, 'ifsc', v_s.ifsc,
    'holder_name', v_s.holder_name, 'razorpayx_contact_id', v_s.razorpayx_contact_id,
    'razorpayx_fund_account_id', v_s.razorpayx_fund_account_id, 'attempts', v_p.attempts + 1);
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
  -- 426: an answer about another RazorpayX payout than the one on this row changes nothing; staff look at it.
  if p_actor is null and p_ref is not null and v_p.provider_payout_id is not null and p_ref <> v_p.provider_payout_id then
    if coalesce(p_ok, false) then perform private.payout_paid_twice(v_p.id); end if;
    return v_p.status;
  end if;
  if v_p.status in ('sent', 'cancelled') then
    -- 426: staff had paid it themselves and RazorpayX now says it paid it too.
    if p_actor is null and coalesce(p_ok, false) and coalesce(p_final, false) and v_p.returned_at is null
       and (v_p.sent_by is not null or v_p.status = 'cancelled') then
      perform private.payout_paid_twice(v_p.id);
    end if;
    return v_p.status;
  end if;
  -- 426: this money came back (private.return_payout). An older "sent" or "sending" message about it, arriving late,
  -- does not change that; only staff who send it again do.
  if p_actor is null and v_p.returned_at is not null then return v_p.status; end if;

  if not coalesce(p_ok, false) then
    update public.worker_payouts
       set status = 'failed', moving_until = null, provider_payout_id = coalesce(p_ref, provider_payout_id),
           note = left(coalesce(p_note, 'The payout did not go through'), 300), updated_at = now()
     where id = v_p.id;
    delete from private.payout_sends where payout_id = v_p.id; -- 426
    if v_p.status = 'failed' then return 'failed'; end if;      -- 426: said before
    perform private.emit_event('money.move_failed', jsonb_build_object('payout_id', v_p.id, 'task_id', v_p.task_id, 'part', 'payout'));
    return 'failed';
  end if;

  if not coalesce(p_final, false) then
    -- Taken by RazorpayX but still processing: keep the id so it is never sent again; the webhook finishes it.
    -- 426: without an id we do not know that it was taken, so the claim is left to run out and it is looked up again.
    if coalesce(p_ref, v_p.provider_payout_id) is null then return v_p.status; end if;
    update public.worker_payouts
       set status = 'sending', provider_payout_id = coalesce(p_ref, provider_payout_id), moving_until = null, updated_at = now()
     where id = v_p.id;
    return 'sending';
  end if;

  update public.worker_payouts
     set status = 'sent', provider_payout_id = coalesce(p_ref, provider_payout_id), utr = coalesce(v_utr, utr),
         note = coalesce(left(p_note, 300), note), moving_until = null, sent_by = p_actor, sent_at = now(), updated_at = now()
   where id = v_p.id
   returning * into v_p;
  delete from private.payout_sends where payout_id = v_p.id; -- 426
  perform private.forget_payout_details(v_p.worker_id);      -- 426: only for an account deleted before 425
  select * into v_hold from public.task_holds where id = v_p.hold_id;
  perform private.ledger_add(v_hold, v_p.worker_id, 'paid_out', v_p.amount_minor, 'paid_out:' || v_p.id
                               || case when v_p.returned_at is not null then ':again' else '' end, -- 426: sent again after it came back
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

-- The bank sent a RazorpayX payout back (payout.reversed). It can come after "processed", before it, and more than once.
create or replace function private.return_payout(p_payout_id uuid, p_ref text, p_note text)
returns text
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_p     public.worker_payouts;
  v_hold  public.task_holds;
  v_title text;
begin
  select * into v_p from public.worker_payouts where id = p_payout_id for update;
  if not found then raise exception 'That payout does not exist'; end if;
  if p_ref is null then raise exception 'A returned payout needs its RazorpayX id'; end if;
  if v_p.provider_payout_id is not null and p_ref <> v_p.provider_payout_id then return v_p.status; end if;
  if v_p.returned_at is not null then return v_p.status; end if;

  -- Staff paid this one themselves (or it was cancelled): their transfer stands, only the RazorpayX one came back.
  if v_p.status = 'cancelled' or (v_p.status = 'sent' and v_p.sent_by is not null) then
    update public.worker_payouts set returned_at = now(), provider_payout_id = p_ref, updated_at = now() where id = v_p.id;
    return v_p.status;
  end if;

  update public.worker_payouts
     set status = 'failed', returned_at = now(), provider_payout_id = p_ref, utr = null, sent_at = null, moving_until = null,
         note = left('The bank sent this payout back'
                  || case when v_p.utr is not null then ' (its reference was ' || v_p.utr || ')' else '' end
                  || coalesce(': ' || nullif(btrim(p_note), ''), ''), 300),
         updated_at = now()
   where id = v_p.id;
  delete from private.payout_sends where payout_id = v_p.id;

  if v_p.status = 'sent' then
    select * into v_hold from public.task_holds where id = v_p.hold_id;
    perform private.ledger_add(v_hold, v_p.worker_id, 'payout_returned', v_p.amount_minor, 'payout_returned:' || v_p.id, p_ref);
    select left(t.title, 60) into v_title from public.tasks t where t.id = v_p.task_id;
    perform private.notify(v_p.worker_id, 'payee_status', 'Your money came back to TaskDrop',
      private.rupees(v_p.amount_minor) || ' for ' || private.label(v_title)
        || ' could not reach your UPI or bank. Check your payout details in Money. Our team will send it again.', v_p.task_id);
  end if;
  if v_p.status <> 'failed' then
    perform private.emit_event('money.move_failed',
      jsonb_build_object('payout_id', v_p.id, 'task_id', v_p.task_id, 'part', 'payout_returned'));
  end if;
  return 'failed';
end;
$$;
revoke all on function private.return_payout(uuid, text, text) from public, anon, authenticated;

create or replace function public.plan_b_payout_returned(p_payout_id uuid, p_ref text, p_note text)
returns text
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  perform private.assert_service();
  return private.return_payout(p_payout_id, p_ref, p_note);
end;
$$;
revoke all on function public.plan_b_payout_returned(uuid, text, text) from public, anon, authenticated;
grant execute on function public.plan_b_payout_returned(uuid, text, text) to service_role;

-- The RazorpayX contact and fund account made for one payout, kept before it is sent. The worker's saved details get
-- them too, unless the worker has changed those meanwhile (they need a fund account of their own then).
create or replace function public.plan_b_save_payout_ids(p_payout_id uuid, p_contact_id text, p_fund_account_id text)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_s private.payout_sends;
begin
  perform private.assert_service();
  update private.payout_sends
     set razorpayx_contact_id = coalesce(p_contact_id, razorpayx_contact_id), razorpayx_fund_account_id = p_fund_account_id
   where payout_id = p_payout_id and razorpayx_fund_account_id is null
   returning * into v_s;
  if not found then raise exception 'That payout is not being sent'; end if;
  update private.payout_destinations d
     set razorpayx_contact_id = v_s.razorpayx_contact_id, razorpayx_fund_account_id = v_s.razorpayx_fund_account_id, updated_at = now()
    from public.worker_payouts p
   where p.id = p_payout_id and d.user_id = p.worker_id
     and (d.method, d.upi, d.account_number, d.ifsc) is not distinct from (v_s.method, v_s.upi, v_s.account_number, v_s.ifsc);
end;
$$;
revoke all on function public.plan_b_save_payout_ids(uuid, text, text) from public, anon, authenticated;
grant execute on function public.plan_b_save_payout_ids(uuid, text, text) to service_role;

-- Payouts RazorpayX took and has not finished for some hours: the job asks about them, in case a message was missed.
create or replace function public.plan_b_payouts_to_check(p_limit integer default 20)
returns table (id uuid, provider_payout_id text)
language sql
stable
security definer
set search_path = public, private, pg_temp
as $$
  select p.id, p.provider_payout_id from public.worker_payouts p
   where p.rail = 'razorpayx' and p.status = 'sending' and p.provider_payout_id is not null
     and p.updated_at < now() - interval '3 hours'
   order by p.created_at
   limit greatest(1, least(coalesce(p_limit, 20), 100));
$$;
revoke all on function public.plan_b_payouts_to_check(integer) from public, anon, authenticated;
grant execute on function public.plan_b_payouts_to_check(integer) to service_role;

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
  if v_p.status = 'sent' then
    -- 426: the same reference again is a repeat; another one is a second transfer, and whoever made it must know.
    if v_p.utr is distinct from v_utr then
      raise exception 'This payout is already marked sent with another bank reference. Check the bank account before doing anything else.';
    end if;
    return v_p;
  end if;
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
  -- RazorpayX has taken it, or may have (426: asked, no clear answer yet): it can still arrive, so marking it failed
  -- here could pay twice. The money-payouts job keeps asking until there is an answer.
  if v_p.status = 'sending' or (v_p.rail = 'razorpayx' and v_p.attempts > 0) then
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
