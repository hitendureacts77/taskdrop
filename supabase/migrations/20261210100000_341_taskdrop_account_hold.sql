-- 341: Plan B (current) - the money is held in TaskDrop's own account (owner, 9 Dec 2026).
--
-- Razorpay will not hold the money for a new business yet (Route needs Rs 40 lakh turnover, Escrow Rs 5 crore).
-- So the customer pays by an ordinary Razorpay checkout, the payment settles into TaskDrop's bank account, and on
-- approval TaskDrop sends the worker's share: by hand from the bank today (rail 'manual_bank'), by the RazorpayX
-- Payouts API later (rail 'razorpayx'). Commission and the service fee stay in the account. Refunds are ordinary
-- Razorpay refunds. The old flow, where Razorpay Route holds the money, is kept as "Razorpay Plan B"
-- (provider 'razorpay_route') and comes back with one setting.
--
-- Contract: docs/design/plan-b-money/TASKDROP_ACCOUNT.md. Only adds (constraints are widened, never narrowed).

-- ================================================================ provider values ===

alter table public.payout_accounts drop constraint if exists payout_accounts_provider_check;
alter table public.payout_accounts add constraint payout_accounts_provider_check
  check (provider in ('razorpay_route', 'simulated', 'taskdrop_account'));

alter table public.task_holds drop constraint if exists task_holds_provider_check;
alter table public.task_holds add constraint task_holds_provider_check
  check (provider in ('razorpay_route', 'simulated', 'taskdrop_account'));

alter table public.task_funds drop constraint if exists task_funds_provider_check;
alter table public.task_funds add constraint task_funds_provider_check
  check (provider in ('razorpay_route', 'simulated', 'taskdrop_account'));

alter table public.money_ledger drop constraint if exists money_ledger_kind_check;
alter table public.money_ledger add constraint money_ledger_kind_check
  check (kind in ('paid', 'on_hold', 'hold_cancelled', 'released', 'fine_paid',
                  'refunded', 'service_fee', 'commission', 'paid_out'));

-- ======================================================================= settings ===

insert into public.settings (key, value) values ('money_payout_rail', to_jsonb('manual_bank'::text))
on conflict (key) do nothing;

-- Razorpay Route never ran with real money, so wherever it was the chosen provider the current Plan B takes over.
-- Holds already made keep their own provider (task_holds.provider) and finish on it.
update public.settings set value = to_jsonb('taskdrop_account'::text), updated_at = now()
 where key = 'money_provider' and value = to_jsonb('razorpay_route'::text);

create or replace function private.money_payout_rail()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when (select s.value #>> '{}' from public.settings s where s.key = 'money_payout_rail') = 'razorpayx'
              then 'razorpayx' else 'manual_bank' end;
$$;
revoke all on function private.money_payout_rail() from public, anon, authenticated;

-- ========================================================================= tables ===

-- Where TaskDrop sends a worker's money. Only the server reads it; never exposed to the app or to anon/authenticated.
create table if not exists private.payout_destinations (
  user_id                    uuid primary key references auth.users (id) on delete cascade,
  method                     text not null check (method in ('upi', 'bank')),
  upi                        text check (upi is null or char_length(upi) <= 256),
  account_number             text check (account_number is null or account_number ~ '^[0-9]{9,18}$'),
  ifsc                       text check (ifsc is null or ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  holder_name                text not null check (char_length(holder_name) between 2 and 120),
  razorpayx_contact_id       text,
  razorpayx_fund_account_id  text,
  updated_at                 timestamptz not null default now(),
  check ((method = 'upi' and upi is not null) or (method = 'bank' and account_number is not null and ifsc is not null))
);
comment on table private.payout_destinations is
  '341: the UPI ID or bank account TaskDrop sends a worker''s money to under Plan B (current). Server only.';
revoke all on private.payout_destinations from public, anon, authenticated;

-- One row per amount TaskDrop owes a worker after a release.
create table if not exists public.worker_payouts (
  id                  uuid primary key default gen_random_uuid(),
  hold_id             uuid not null references public.task_holds (id) on delete cascade,
  task_id             uuid references public.tasks (id) on delete set null,
  worker_id           uuid not null references auth.users (id),
  amount_minor        bigint not null check (amount_minor > 0),
  kind                text not null check (kind in ('release', 'fine')),
  rail                text not null check (rail in ('manual_bank', 'razorpayx')),
  status              text not null default 'due' check (status in ('due', 'sending', 'sent', 'failed', 'cancelled')),
  payout_key          text not null unique,
  provider_payout_id  text,
  utr                 text check (utr is null or utr ~ '^[A-Za-z0-9]{6,40}$'),
  note                text check (note is null or char_length(note) <= 300),
  attempts            integer not null default 0,
  moving_until        timestamptz,
  sent_by             uuid references auth.users (id) on delete set null,
  sent_at             timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
comment on table public.worker_payouts is
  '341: what TaskDrop owes a worker under Plan B (current), and whether it has been sent from TaskDrop''s account.';
create index if not exists worker_payouts_status_idx on public.worker_payouts (status, created_at);
create index if not exists worker_payouts_worker_idx on public.worker_payouts (worker_id, created_at desc);
create unique index if not exists worker_payouts_provider_ref on public.worker_payouts (provider_payout_id)
  where provider_payout_id is not null;

alter table public.worker_payouts enable row level security;
revoke all on public.worker_payouts from anon, authenticated;
-- The worker reads their own rows only through my_payouts(), which leaves the provider ids out.

-- ============================================================ worker: own payouts ===

create or replace function public.my_payouts()
returns table (id uuid, hold_id uuid, task_id uuid, amount_minor bigint, kind text, status text,
               utr text, sent_at timestamptz, created_at timestamptz)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p.id, p.hold_id, p.task_id, p.amount_minor, p.kind, p.status, p.utr, p.sent_at, p.created_at
    from public.worker_payouts p
   where p.worker_id = auth.uid()
   order by p.created_at desc
   limit 200;
$$;
revoke all on function public.my_payouts() from public, anon;
grant execute on function public.my_payouts() to authenticated;

-- ========================================================= service: destinations ===

create or replace function public.plan_b_save_destination(p_user uuid, p_method text, p_upi text, p_account_number text,
                                                          p_ifsc text, p_name text)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  perform private.assert_service();
  if p_method not in ('upi', 'bank') then raise exception 'method is upi or bank'; end if;
  insert into private.payout_destinations as d (user_id, method, upi, account_number, ifsc, holder_name, updated_at)
  values (p_user, p_method,
          case when p_method = 'upi' then lower(trim(p_upi)) end,
          case when p_method = 'bank' then p_account_number end,
          case when p_method = 'bank' then upper(p_ifsc) end,
          trim(p_name), now())
  on conflict (user_id) do update
     set method = excluded.method, upi = excluded.upi, account_number = excluded.account_number,
         ifsc = excluded.ifsc, holder_name = excluded.holder_name,
         -- New details need a new RazorpayX fund account; the contact (the person) stays.
         razorpayx_fund_account_id = case
           when d.method is distinct from excluded.method or d.upi is distinct from excluded.upi
             or d.account_number is distinct from excluded.account_number or d.ifsc is distinct from excluded.ifsc
           then null else d.razorpayx_fund_account_id end,
         updated_at = now();
end;
$$;
revoke all on function public.plan_b_save_destination(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.plan_b_save_destination(uuid, text, text, text, text, text) to service_role;

create or replace function public.plan_b_save_razorpayx_ids(p_user uuid, p_contact_id text, p_fund_account_id text)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  perform private.assert_service();
  update private.payout_destinations
     set razorpayx_contact_id = coalesce(p_contact_id, razorpayx_contact_id),
         razorpayx_fund_account_id = coalesce(p_fund_account_id, razorpayx_fund_account_id),
         updated_at = now()
   where user_id = p_user;
end;
$$;
revoke all on function public.plan_b_save_razorpayx_ids(uuid, text, text) from public, anon, authenticated;
grant execute on function public.plan_b_save_razorpayx_ids(uuid, text, text) to service_role;

-- ============================================================ service: payout rail ===

create or replace function public.plan_b_payouts_to_send(p_limit integer default 20)
returns setof uuid
language sql
stable
security definer
set search_path = public, private, pg_temp
as $$
  select p.id from public.worker_payouts p
   where not private.money_paused()
     and p.rail = 'razorpayx'
     and (p.status = 'due' or (p.status = 'sending' and p.moving_until < now() and p.provider_payout_id is null))
   order by p.created_at
   limit greatest(1, least(coalesce(p_limit, 20), 100));
$$;
revoke all on function public.plan_b_payouts_to_send(integer) from public, anon, authenticated;
grant execute on function public.plan_b_payouts_to_send(integer) to service_role;

-- Claim one RazorpayX payout for 10 minutes. Null when there is nothing to send (or the money stop is on).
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

-- The one place a payout is marked sent or failed (RazorpayX answers, its webhook, or staff through the admin RPCs).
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

create or replace function public.plan_b_record_payout(p_payout_id uuid, p_ok boolean, p_ref text, p_utr text,
                                                       p_note text, p_final boolean)
returns text
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  perform private.assert_service();
  return private.finish_payout(p_payout_id, p_ok, p_final, p_ref, p_utr, p_note, null);
end;
$$;
revoke all on function public.plan_b_record_payout(uuid, boolean, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.plan_b_record_payout(uuid, boolean, text, text, text, boolean) to service_role;

create or replace function public.plan_b_payout_by_ref(p_ref text)
returns uuid
language plpgsql
stable
security definer
set search_path = public, private, pg_temp
as $$
begin
  perform private.assert_service();
  -- RazorpayX echoes our key as reference_id; its own id is pout_...
  return (select p.id from public.worker_payouts p
           where p.provider_payout_id = p_ref or p.payout_key = p_ref
           limit 1);
end;
$$;
revoke all on function public.plan_b_payout_by_ref(text) from public, anon, authenticated;
grant execute on function public.plan_b_payout_by_ref(text) to service_role;

-- ========================================================== release -> payout row ===

-- Body from 290; the one change: a hold paid into TaskDrop's account (provider 'taskdrop_account') has had no money
-- move yet when its release is recorded, so it gets a worker_payouts row and the worker is told it is on its way.
create or replace function public.plan_b_record_move(p_hold_id uuid, p_part text, p_ok boolean, p_ref text, p_note text default null)
returns text
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_hold    public.task_holds;
  v_title   text;
  v_ours    boolean;
  v_payout  text;
  v_sent    text;
begin
  perform private.assert_service();
  if p_part not in ('release', 'refund') then raise exception 'part is release or refund'; end if;
  select * into v_hold from public.task_holds where id = p_hold_id for update;
  if not found then raise exception 'That hold does not exist'; end if;
  if v_hold.status not in ('release_asked', 'refund_asked', 'split_asked') then return v_hold.status; end if;
  select left(t.title, 60) into v_title from public.tasks t where t.id = v_hold.task_id;
  v_ours := v_hold.provider = 'taskdrop_account';

  if not coalesce(p_ok, false) then
    update public.task_holds
       set failed_from = status, status = 'failed', moving_until = null,
           note = left(coalesce(p_note, 'The payment company refused'), 300), updated_at = now()
     where id = v_hold.id;
    perform private.emit_event('money.move_failed', jsonb_build_object('hold_id', v_hold.id, 'task_id', v_hold.task_id, 'part', p_part));
    return 'failed';
  end if;

  if p_part = 'release' then
    update public.task_holds set release_ref = coalesce(release_ref, p_ref), moving_until = null, updated_at = now()
     where id = v_hold.id returning * into v_hold;
    v_sent := case when v_ours
      then ' is approved. TaskDrop is sending it to your UPI or bank, usually within one working day.'
      else ' was sent to your bank or UPI.' end;
    if v_hold.status = 'release_asked' then
      v_payout := 'release';
      perform private.ledger_add(v_hold, v_hold.worker_id, 'released', v_hold.release_minor, 'released:' || v_hold.id, p_ref);
      perform private.ledger_add(v_hold, null, 'service_fee', v_hold.fee_minor, 'service_fee:' || v_hold.id, null);
      perform private.ledger_add(v_hold, null, 'commission', v_hold.charged_minor - v_hold.fee_minor - v_hold.release_minor,
                                 'commission:' || v_hold.id, null);
      perform private.notify(v_hold.worker_id, 'money_released', 'Your money is on its way',
        private.rupees(v_hold.release_minor) || ' for ' || private.label(v_title) || v_sent, v_hold.task_id);
    elsif coalesce(v_hold.release_key, '') like 'dispute:%' then
      -- 255: a dispute split. The worker is paid for the part done; TaskDrop keeps the commission on it.
      v_payout := 'release';
      perform private.ledger_add(v_hold, v_hold.worker_id, 'released', v_hold.release_minor, 'released:' || v_hold.id, p_ref);
      perform private.ledger_add(v_hold, null, 'commission',
                                 v_hold.charged_minor - v_hold.release_minor - coalesce(v_hold.refund_minor, 0),
                                 'commission:' || v_hold.id, null);
      perform private.notify(v_hold.worker_id, 'money_released', 'Your money is on its way',
        private.rupees(v_hold.release_minor) || ' for ' || private.label(v_title) || v_sent, v_hold.task_id);
    else
      v_payout := 'fine';
      perform private.ledger_add(v_hold, v_hold.worker_id, 'fine_paid', v_hold.release_minor, 'fine_paid:' || v_hold.id, p_ref);
    end if;

    -- 341: nothing has left TaskDrop's account yet; record what TaskDrop now owes the worker.
    if v_ours and coalesce(v_hold.release_minor, 0) > 0 then
      insert into public.worker_payouts (hold_id, task_id, worker_id, amount_minor, kind, rail, payout_key)
      values (v_hold.id, v_hold.task_id, v_hold.worker_id, v_hold.release_minor, v_payout, private.money_payout_rail(),
              'payout:' || coalesce(v_hold.release_key, v_hold.id::text))
      on conflict (payout_key) do nothing;
      -- Only RazorpayX has anything to send; a payout by hand costs no background run.
      if private.money_payout_rail() = 'razorpayx' then
        perform private.emit_event('money.payout', jsonb_build_object('hold_id', v_hold.id, 'task_id', v_hold.task_id));
      end if;
    end if;
  else
    update public.task_holds set refund_ref = coalesce(refund_ref, p_ref), moving_until = null, updated_at = now()
     where id = v_hold.id returning * into v_hold;
    perform private.ledger_add(v_hold, v_hold.poster_id, 'refunded', v_hold.refund_minor, 'refunded:' || v_hold.id, p_ref);
    perform private.ledger_add(v_hold, v_hold.worker_id, 'hold_cancelled', v_hold.worker_share_minor, 'hold_cancelled:' || v_hold.id, null);
    perform private.notify(v_hold.poster_id, 'money_refunded', 'Your money is coming back',
      private.rupees(v_hold.refund_minor) || ' for ' || private.label(v_title) || ' is going back to the card or UPI you paid with.'
        || case when v_hold.refund_minor >= v_hold.charged_minor then ''
                when coalesce(v_hold.release_key, '') like 'dispute:%'
                  then ' The rest pays the worker for the part they did, as our team decided.'
                else ' ' || private.rupees(v_hold.charged_minor - v_hold.refund_minor)
                     || ' went to the worker for the time already spent, because the task was cancelled after it started.'
           end, v_hold.task_id);
  end if;

  if v_hold.status = 'release_asked' then
    update public.task_holds set status = 'released', settled_at = now(), updated_at = now() where id = v_hold.id;
    return 'released';
  elsif v_hold.status = 'refund_asked' then
    update public.task_holds set status = 'refunded', settled_at = now(), updated_at = now() where id = v_hold.id;
    return 'refunded';
  elsif v_hold.release_ref is not null and v_hold.refund_ref is not null then
    update public.task_holds set status = 'split', settled_at = now(), updated_at = now() where id = v_hold.id;
    return 'split';
  end if;
  return v_hold.status;
end;
$$;
revoke all on function public.plan_b_record_move(uuid, text, boolean, text, text) from public, anon, authenticated;
grant execute on function public.plan_b_record_move(uuid, text, boolean, text, text) to service_role;

-- ===================================================================== admin RPCs ===

create or replace function public.admin_worker_payout_queue(p_status text default 'due')
returns table (id uuid, task_id uuid, task_title text, worker_id uuid, worker_name text, amount_minor bigint,
               kind text, rail text, status text, method text, upi text, account_number text, ifsc text,
               holder_name text, utr text, note text, created_at timestamptz, sent_at timestamptz)
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_me uuid := private.assert_money_staff();
  v_status text := coalesce(nullif(p_status, ''), 'due');
begin
  if v_status not in ('due', 'sending', 'sent', 'failed', 'cancelled') then raise exception 'Unknown payout status'; end if;
  insert into public.admin_audit_log (actor, actor_kind, action, target_table, target_id, detail)
  values (v_me, 'admin', 'money.payout_queue_view', 'worker_payouts', v_status, null);
  return query
    select p.id, p.task_id, left(t.title, 120), p.worker_id, pr.display_name, p.amount_minor, p.kind, p.rail, p.status,
           d.method,
           -- Full details only where staff still have to send the money.
           case when p.status in ('due', 'failed') then d.upi
                when d.upi is not null then '••••@' || split_part(d.upi, '@', 2) end,
           case when p.status in ('due', 'failed') then d.account_number
                when d.account_number is not null then '••' || right(d.account_number, 4) end,
           d.ifsc, d.holder_name, p.utr, p.note, p.created_at, p.sent_at
      from public.worker_payouts p
      left join public.tasks t on t.id = p.task_id
      left join public.profiles pr on pr.id = p.worker_id
      left join private.payout_destinations d on d.user_id = p.worker_id
     where p.status = v_status
     order by case when v_status in ('due', 'failed') then p.created_at end asc,
              p.created_at desc
     limit 500;
end;
$$;
revoke all on function public.admin_worker_payout_queue(text) from public, anon;
grant execute on function public.admin_worker_payout_queue(text) to authenticated;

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

create or replace function public.admin_worker_payout_totals()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_me uuid := private.assert_money_staff();
begin
  return (select jsonb_build_object(
    'due_minor', coalesce(sum(amount_minor) filter (where status in ('due', 'sending')), 0),
    'due_count', count(*) filter (where status in ('due', 'sending')),
    'sent_today_minor', coalesce(sum(amount_minor) filter (
       where status = 'sent' and sent_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'), 0),
    'failed_count', count(*) filter (where status = 'failed'))
    from public.worker_payouts);
end;
$$;
revoke all on function public.admin_worker_payout_totals() from public, anon;
grant execute on function public.admin_worker_payout_totals() to authenticated;

-- ============================================================ Inngest run estimate ===

-- Body from 319: the base grows by the money-payouts timer (4 a day) and a RazorpayX payout event counts one run.
create or replace function private.inngest_month_estimate()
returns integer
language sql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
  select ((234 + coalesce(sum(case
              when o.kind = 'user.deleted' then 3
              when o.kind in ('notification.created', 'money.move', 'job.failed', 'support.opened',
                              'withdrawal.requested', 'payout.failed', 'dispute.opened', 'money.mismatch',
                              'money.move_failed', 'money.payout') then 1
              else 0
            end), 0) / 7.0) * 30)::integer
    from private.outbox o
   where o.created_at > now() - interval '7 days';
$fn$;
revoke all on function private.inngest_month_estimate() from public, anon, authenticated, service_role;
