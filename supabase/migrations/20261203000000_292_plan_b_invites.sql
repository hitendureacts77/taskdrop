-- 292: pay first, invite several, the first to accept gets the task (owner, 2 Dec 2026).
--
-- Plan B so far (195, 282): the poster picks ONE offer, that worker is hired, then the poster pays and Razorpay
-- Route holds the money for that worker. Now the poster can also pick up to 5 offers, pay once, and the first
-- invited worker to tap Accept is hired. The others are told someone else took it. The poster can cancel any
-- invite before it is accepted, and gets the money back when no invite is left.
--
-- How the money stays outside TaskDrop while nobody is chosen yet (Razorpay docs, read 2 Dec 2026):
--   1. The poster pays an Order created with payment.capture = 'manual'. Razorpay only AUTHORISES the payment:
--      it is blocked for the poster, not collected, and not in TaskDrop's balance. Razorpay returns it by
--      itself if it is not collected within manual_expiry_period.
--   2. When a worker accepts, the money function COLLECTS (captures) the payment and at once moves the worker's
--      share into a held transfer to the worker's linked account (POST /v1/payments/:id/transfers, on_hold).
--      From there it is the usual Plan B hold: release on approval, refund on cancel, split on dispute.
--   3. The poster pays for the dearest invited offer. When a cheaper worker accepts, the difference is refunded
--      in the same step.
--   4. Nobody accepts in time, or the poster cancels every invite: nothing is collected, Razorpay returns the
--      authorisation by itself (no fee is lost). S.4 asks Razorpay whether an authorisation can be let go early.
--
-- New tables: task_funds (one payment per invite round) and task_invites (one row per invited worker). Both are
-- read only through my_task_invites(); no direct rights for app roles.
-- New public functions: plan_b_invite, plan_b_cancel_invite, plan_b_decline_invite, plan_b_accept_invite,
-- my_task_invites (people); plan_b_fund_terms, plan_b_set_fund_order, plan_b_fund_authorized,
-- plan_b_claim_capture, plan_b_record_capture, plan_b_captures_due (money function, service role).
-- Changed: plan_b_open_hold refuses a single hire while invites are live; plan_b_expire_unpaid also ends
-- invite rounds past their time; a cancelled task ends its live invite round (trigger).
-- Undo: supabase/undo/292_plan_b_invites.down.sql.

-- ================================================================================ tables ===

create table if not exists public.task_funds (
  id                  uuid primary key default gen_random_uuid(),
  task_id             uuid not null references public.tasks (id) on delete cascade,
  poster_id           uuid not null references auth.users (id),
  provider            text not null check (provider in ('razorpay_route', 'simulated')),
  -- awaiting_payment -> authorized -> capture_asked -> captured
  --                  \-> cancelled / lapsed (nothing collected)          \-> failed (staff)
  status              text not null default 'awaiting_payment' check (status in (
                        'awaiting_payment', 'authorized', 'capture_asked', 'captured', 'cancelled', 'lapsed', 'failed')),
  amount_minor        bigint not null check (amount_minor > 0),
  provider_order_id   text unique,
  provider_payment_id text unique,
  checkout_url        text,
  winner_id           uuid references auth.users (id),
  hold_id             uuid references public.task_holds (id) on delete set null,
  capture_key         text unique,
  transfer_ref        text,
  moving_until        timestamptz,
  attempts            integer not null default 0,
  note                text check (note is null or char_length(note) <= 300),
  -- Before payment: when the unpaid round ends. After: when invites stop being acceptable.
  expires_at          timestamptz not null,
  paid_at             timestamptz,
  settled_at          timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
comment on table public.task_funds is
  'Plan B invites (292): one authorised payment per invite round; captured for the first worker who accepts.';
create unique index if not exists task_funds_one_live_per_task
  on public.task_funds (task_id) where status in ('awaiting_payment', 'authorized', 'capture_asked');
create index if not exists task_funds_due_idx on public.task_funds (status, expires_at)
  where status in ('awaiting_payment', 'authorized', 'capture_asked');

create table if not exists public.task_invites (
  fund_id       uuid not null references public.task_funds (id) on delete cascade,
  task_id       uuid not null references public.tasks (id) on delete cascade,
  bid_id        uuid not null references public.bids (id) on delete cascade,
  worker_id     uuid not null references auth.users (id),
  offer_minor   bigint not null check (offer_minor > 0),
  charged_minor bigint not null check (charged_minor >= offer_minor),
  status        text not null default 'waiting_payment' check (status in (
                  'waiting_payment', 'invited', 'accepted', 'lost', 'cancelled', 'declined', 'expired')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (fund_id, worker_id)
);
comment on table public.task_invites is
  'Plan B invites (292): who a poster invited in one paid round, and what became of each invite.';
create index if not exists task_invites_worker_idx on public.task_invites (worker_id, status);
create index if not exists task_invites_task_idx on public.task_invites (task_id);

alter table public.task_funds enable row level security;
alter table public.task_invites enable row level security;
revoke all on public.task_funds from anon, authenticated;
revoke all on public.task_invites from anon, authenticated;

-- ============================================================================== helpers ===

-- The live invite round for a task, if any.
create or replace function private.live_fund(p_task_id uuid)
returns public.task_funds
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select f.* from public.task_funds f
   where f.task_id = p_task_id and f.status in ('awaiting_payment', 'authorized', 'capture_asked')
   limit 1;
$$;
revoke all on function private.live_fund(uuid) from public, anon, authenticated;

-- ================================================================= what people can read ===

-- The poster sees the round and every invite; an invited worker sees only their own invite.
create or replace function public.my_task_invites(p_task_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_fund public.task_funds;
  v_me   uuid := auth.uid();
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  select f.* into v_fund from public.task_funds f
   where f.task_id = p_task_id
   order by (f.status in ('awaiting_payment', 'authorized', 'capture_asked')) desc, f.created_at desc
   limit 1;
  if v_fund.id is null then return null; end if;

  if v_me = v_fund.poster_id then
    return jsonb_build_object(
      'mine', 'poster', 'status', v_fund.status, 'amount_minor', v_fund.amount_minor,
      'expires_at', v_fund.expires_at, 'paid_at', v_fund.paid_at, 'provider', v_fund.provider,
      'winner_id', v_fund.winner_id,
      'invites', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'worker_id', i.worker_id, 'bid_id', i.bid_id, 'status', i.status,
                 'offer_minor', i.offer_minor, 'charged_minor', i.charged_minor,
                 'name', private.who(i.worker_id, 'Helper'),
                 'payee_ready', private.payee_ready(i.worker_id))
               order by i.charged_minor desc, i.created_at)
          from public.task_invites i
         where i.fund_id = v_fund.id), '[]'::jsonb));
  end if;

  return (
    select jsonb_build_object(
             'mine', 'worker', 'status', i.status, 'round', v_fund.status,
             'offer_minor', i.offer_minor, 'worker_share_minor', (select a.worker_share from private.plan_b_amounts(i.offer_minor) a),
             'expires_at', v_fund.expires_at, 'payee_ready', private.payee_ready(v_me),
             'paid', v_fund.status <> 'awaiting_payment')
      from public.task_invites i
     where i.fund_id = v_fund.id and i.worker_id = v_me
       -- A worker never sees an invite the poster has not paid for yet.
       and (i.status <> 'waiting_payment'));
end;
$$;
revoke all on function public.my_task_invites(uuid) from public, anon;
grant execute on function public.my_task_invites(uuid) to authenticated;

-- ===================================================================== the poster's side ===

-- Invite up to plan_b_max_invites offers on an open task. p_prices are the prices the poster saw (B53): an
-- offer edited since is refused. Before payment a new call replaces the unpaid round. After payment, more
-- offers can be added only if they cost no more than what was paid.
create or replace function public.plan_b_invite(p_task_id uuid, p_bid_ids uuid[], p_prices bigint[])
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_me    uuid := auth.uid();
  v_task  public.tasks;
  v_fund  public.task_funds;
  v_bid   public.bids;
  v_amt   record;
  v_max   integer := greatest(1, least(private.setting_num('plan_b_max_invites', 5)::int, 10));
  v_top   bigint := 0;
  v_n     integer;
  v_live  integer;
  i       integer;
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  if not private.plan_b_on() then raise exception 'Invites need pay-per-task payments, which are not on yet.'; end if;
  if private.money_paused() then
    raise exception 'Payments are paused for a few minutes. Nothing was charged. Please try again soon.';
  end if;
  v_n := coalesce(array_length(p_bid_ids, 1), 0);
  if v_n = 0 then raise exception 'Pick at least one offer to invite.'; end if;
  if v_n <> coalesce(array_length(p_prices, 1), 0) then raise exception 'Each offer needs the price you saw.'; end if;
  if v_n <> (select count(distinct x) from unnest(p_bid_ids) x) then raise exception 'The same offer was picked twice.'; end if;

  select * into v_task from public.tasks where id = p_task_id for update;
  if not found or v_task.poster_id is distinct from v_me then raise exception 'Only the poster can invite helpers.'; end if;
  if v_task.status <> 'OPEN' then raise exception 'This task is no longer open'; end if;
  if exists (select 1 from public.task_holds h where h.task_id = p_task_id and h.status in ('awaiting_payment', 'held')) then
    raise exception 'Someone is already hired on this task.';
  end if;

  v_fund := private.live_fund(p_task_id);
  if v_fund.status = 'capture_asked' then raise exception 'A helper already accepted this task.'; end if;
  if v_fund.status = 'awaiting_payment' then
    -- Nothing paid yet: the new pick replaces the old one.
    update public.task_funds set status = 'cancelled', settled_at = now(), updated_at = now() where id = v_fund.id;
    update public.task_invites set status = 'cancelled', updated_at = now()
     where fund_id = v_fund.id and status = 'waiting_payment';
    select * into v_fund from public.task_funds where false;
  end if;

  -- Check every offer under its row lock, and price it the way lock_bid does.
  for i in 1 .. v_n loop
    select * into v_bid from public.bids where id = p_bid_ids[i] for update;
    if not found or v_bid.task_id <> p_task_id then raise exception 'Quote not found'; end if;
    if v_bid.price_minor is null or v_bid.price_minor <= 0 then raise exception 'That quote has no valid price'; end if;
    if p_prices[i] is null or v_bid.price_minor <> p_prices[i] then
      raise exception 'The offer changed. Please review the new price.';
    end if;
    if v_bid.worker_id = v_me then raise exception 'You cannot invite yourself.'; end if;
    if private.blocked_between(v_me, v_bid.worker_id) then raise exception 'You cannot hire this person.'; end if;
    if exists (select 1 from public.user_suspensions s where s.user_id = v_bid.worker_id and s.lifted_at is null) then
      raise exception 'This worker cannot be hired right now.';
    end if;
    select * into v_amt from private.plan_b_amounts(v_bid.price_minor);
    if v_fund.id is not null and v_amt.charged > v_fund.amount_minor then
      raise exception 'This offer costs more than you paid. Cancel the invites and pay again to invite it.';
    end if;
    v_top := greatest(v_top, v_amt.charged);
  end loop;

  if v_fund.id is null then
    insert into public.task_funds (task_id, poster_id, provider, amount_minor, expires_at)
    values (p_task_id, v_me, private.money_provider(), v_top,
            now() + make_interval(hours => private.setting_num('plan_b_unpaid_hours', 24)::int))
    returning * into v_fund;
  end if;

  select count(*) into v_live from public.task_invites
   where fund_id = v_fund.id and status in ('waiting_payment', 'invited');
  if v_live + v_n > v_max then raise exception 'You can invite up to % helpers at a time.', v_max; end if;

  for i in 1 .. v_n loop
    select * into v_bid from public.bids where id = p_bid_ids[i];
    select * into v_amt from private.plan_b_amounts(v_bid.price_minor);
    insert into public.task_invites (fund_id, task_id, bid_id, worker_id, offer_minor, charged_minor, status)
    values (v_fund.id, p_task_id, v_bid.id, v_bid.worker_id, v_bid.price_minor, v_amt.charged,
            case when v_fund.status = 'authorized' then 'invited' else 'waiting_payment' end)
    on conflict (fund_id, worker_id) do update
      set bid_id = excluded.bid_id, offer_minor = excluded.offer_minor, charged_minor = excluded.charged_minor,
          status = excluded.status, updated_at = now();
    if v_fund.status = 'authorized' then
      perform private.notify(v_bid.worker_id, 'task_invite', 'You''re invited: first to accept gets it',
        'The poster of ' || private.label(v_task.title) || ' paid and invited you. The money is ready. Tap Accept to take the task.',
        p_task_id);
    end if;
  end loop;

  return public.my_task_invites(p_task_id);
end;
$$;
revoke all on function public.plan_b_invite(uuid, uuid[], bigint[]) from public, anon;
grant execute on function public.plan_b_invite(uuid, uuid[], bigint[]) to authenticated;

-- The poster takes back one invite (p_worker) or all of them (p_worker null) before anyone accepts. When no
-- invite is left the round ends: nothing was collected, and Razorpay gives the poster's money back by itself.
create or replace function public.plan_b_cancel_invite(p_task_id uuid, p_worker uuid default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_me    uuid := auth.uid();
  v_task  public.tasks;
  v_fund  public.task_funds;
  r       record;
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  select * into v_task from public.tasks where id = p_task_id for update;
  if not found or v_task.poster_id is distinct from v_me then raise exception 'Only the poster can do this.'; end if;
  select * into v_fund from public.task_funds
   where task_id = p_task_id and status in ('awaiting_payment', 'authorized', 'capture_asked') for update;
  if not found then raise exception 'There are no open invites on this task.'; end if;
  if v_fund.status = 'capture_asked' then
    raise exception 'A helper already accepted. To stop now, cancel the task: before they start you get the full amount back.';
  end if;

  for r in
    update public.task_invites set status = 'cancelled', updated_at = now()
     where fund_id = v_fund.id and status in ('waiting_payment', 'invited')
       and (p_worker is null or worker_id = p_worker)
    returning worker_id, (v_fund.status = 'authorized') as saw_it
  loop
    if r.saw_it then
      perform private.notify(r.worker_id, 'invite_ended', 'Invite closed',
        'The poster closed your invite for ' || private.label(v_task.title) || '.', p_task_id);
    end if;
  end loop;
  if not found and p_worker is not null then raise exception 'That invite is not open any more.'; end if;

  if not exists (select 1 from public.task_invites where fund_id = v_fund.id and status in ('waiting_payment', 'invited')) then
    update public.task_funds set status = 'cancelled', settled_at = now(), updated_at = now() where id = v_fund.id;
  end if;
  return public.my_task_invites(p_task_id);
end;
$$;
revoke all on function public.plan_b_cancel_invite(uuid, uuid) from public, anon;
grant execute on function public.plan_b_cancel_invite(uuid, uuid) to authenticated;

-- ===================================================================== the worker's side ===

-- An invited worker says no. When no invite is left, the round ends as for a cancel.
create or replace function public.plan_b_decline_invite(p_task_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_me   uuid := auth.uid();
  v_task public.tasks;
  v_fund public.task_funds;
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then raise exception 'That task no longer exists'; end if;
  select * into v_fund from public.task_funds
   where task_id = p_task_id and status = 'authorized' for update;
  update public.task_invites set status = 'declined', updated_at = now()
   where fund_id = v_fund.id and worker_id = v_me and status = 'invited';
  if v_fund.id is null or not found then raise exception 'This invite is not open any more.'; end if;

  perform private.notify(v_task.poster_id, 'invite_declined', 'A helper said no',
    private.who(v_me, 'A helper') || ' passed on ' || private.label(v_task.title) || '.', p_task_id);
  if not exists (select 1 from public.task_invites where fund_id = v_fund.id and status = 'invited') then
    update public.task_funds set status = 'cancelled', settled_at = now(), updated_at = now() where id = v_fund.id;
    perform private.notify(v_task.poster_id, 'invites_ended', 'No invites left',
      'Everyone you invited for ' || private.label(v_task.title)
        || ' said no, so nothing was taken. Your money is released back automatically. Invite others any time.', p_task_id);
  end if;
  return public.my_task_invites(p_task_id);
end;
$$;
revoke all on function public.plan_b_decline_invite(uuid) from public, anon;
grant execute on function public.plan_b_decline_invite(uuid) to authenticated;

-- First to accept gets the task. Runs under the task's row lock, so two taps at the same moment cannot both
-- win. The hire is made here; the money function then collects the payment and holds the worker's share
-- (plan_b_claim_capture / plan_b_record_capture).
create or replace function public.plan_b_accept_invite(p_task_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_me     uuid := auth.uid();
  v_task   public.tasks;
  v_fund   public.task_funds;
  v_inv    public.task_invites;
  v_amt    record;
  v_hold   uuid;
  r        record;
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then raise exception 'That task no longer exists'; end if;
  select * into v_fund from public.task_funds
   where task_id = p_task_id and status in ('authorized', 'capture_asked') for update;
  select * into v_inv from public.task_invites where fund_id = v_fund.id and worker_id = v_me for update;
  if v_inv.fund_id is null then raise exception 'This invite is not open any more.'; end if;
  if v_fund.status = 'capture_asked' or v_inv.status = 'lost' then
    raise exception 'Someone else accepted first. Keep an eye out for the next one.';
  end if;
  if v_inv.status <> 'invited' then raise exception 'This invite is not open any more.'; end if;
  if v_fund.expires_at <= now() then raise exception 'This invite has ended.'; end if;
  if v_task.status <> 'OPEN' then raise exception 'This task is no longer open'; end if;
  if private.money_paused() then
    raise exception 'Payments are paused for a few minutes. Please try again soon.';
  end if;
  if not private.payee_ready(v_me) then
    raise exception 'Add your UPI or bank first, then accept.'
      using hint = 'The money goes to your account, so it has to be set up before you can take the task.';
  end if;
  if private.blocked_between(v_task.poster_id, v_me) then raise exception 'You cannot take this task.'; end if;
  if exists (select 1 from public.user_suspensions s where s.user_id = v_me and s.lifted_at is null) then
    raise exception 'Your account cannot take tasks right now.';
  end if;
  -- The offer must still be the one the poster invited at that price.
  if not exists (select 1 from public.bids b where b.id = v_inv.bid_id and b.worker_id = v_me
                    and b.price_minor = v_inv.offer_minor) then
    raise exception 'Your offer changed after the invite. Ask the poster to invite you again.';
  end if;

  select * into v_amt from private.plan_b_amounts(v_inv.offer_minor);

  -- The hire, as lock_bid makes it.
  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, payout_mode)
  values (p_task_id, v_inv.bid_id, v_me, v_amt.charged, coalesce(v_task.payout_mode, 'one_time'))
  on conflict (task_id, worker_id) do update
    set escrow_minor = excluded.escrow_minor, status = 'assigned', created_at = now();
  update public.bids set is_locked = true where id = v_inv.bid_id;
  update public.tasks
     set status = 'LOCKED', locked_bid_id = v_inv.bid_id, locked_minor = v_inv.offer_minor,
         payout_mode = coalesce(v_task.payout_mode, 'one_time')
   where id = p_task_id;

  -- Its hold waits for the capture. No expiry: the round's own clock covers it. It gets the order id only
  -- when the capture is recorded, so Razorpay's own "captured" message cannot mark it paid before the
  -- worker's held transfer exists (plan_b_mark_paid answers 'unknown' for the round's order until then).
  insert into public.task_holds (task_id, poster_id, worker_id, provider, offer_minor, charged_minor,
                                 fee_minor, commission_minor, worker_share_minor)
  values (p_task_id, v_task.poster_id, v_me, v_fund.provider, v_inv.offer_minor, v_amt.charged,
          v_amt.fee, v_amt.commission, v_amt.worker_share)
  returning id into v_hold;

  update public.task_funds
     set status = 'capture_asked', winner_id = v_me, hold_id = v_hold, capture_key = 'capture:' || id,
         updated_at = now()
   where id = v_fund.id;
  update public.task_invites set status = 'accepted', updated_at = now() where fund_id = v_fund.id and worker_id = v_me;

  for r in
    update public.task_invites set status = 'lost', updated_at = now()
     where fund_id = v_fund.id and status = 'invited'
    returning worker_id
  loop
    perform private.notify(r.worker_id, 'invite_lost', 'Someone else took it',
      'Another helper accepted ' || private.label(v_task.title) || ' first. Keep an eye out for the next one.', p_task_id);
  end loop;

  perform private.notify(v_task.poster_id, 'invite_accepted', 'Accepted: your helper is on it',
    private.who(v_me, 'A helper') || ' accepted ' || private.label(v_task.title)
      || '. Your payment is now held safely until you approve the work.', p_task_id);
  perform private.emit_event('money.move', jsonb_build_object('fund_id', v_fund.id, 'task_id', p_task_id, 'move', 'capture'));
  return jsonb_build_object('ok', true, 'status', 'accepted', 'fund_id', v_fund.id, 'hold_id', v_hold);
end;
$$;
revoke all on function public.plan_b_accept_invite(uuid) from public, anon;
grant execute on function public.plan_b_accept_invite(uuid) to authenticated;

-- ================================================================ the money function's side ===

-- What to put in the Razorpay order for this round. accept_minutes sets Razorpay's own give-back clock:
-- the accept window plus two hours, so a capture never races Razorpay's auto-refund.
create or replace function public.plan_b_fund_terms(p_task_id uuid, p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_fund public.task_funds;
  v_task public.tasks;
  v_hours integer := least(greatest(private.setting_num('plan_b_invite_hours', 24)::int, 1), 96);
begin
  perform private.assert_service();
  select * into v_task from public.tasks where id = p_task_id;
  if not found then raise exception 'That task no longer exists'; end if;
  if v_task.poster_id <> p_user then raise exception 'Only the poster pays for a task'; end if;
  if private.money_paused() then
    raise exception 'Payments are paused for a few minutes. Nothing was charged. Please try again soon.';
  end if;
  v_fund := private.live_fund(p_task_id);
  if v_fund.id is null then raise exception 'Invite at least one helper first, then pay.'; end if;
  if v_fund.status <> 'awaiting_payment' then
    return jsonb_build_object('fund_id', v_fund.id, 'status', v_fund.status);
  end if;
  if v_fund.expires_at < now() then raise exception 'These invites waited too long for payment. Pick the offers again.'; end if;
  if not exists (select 1 from public.task_invites where fund_id = v_fund.id and status = 'waiting_payment') then
    raise exception 'Invite at least one helper first, then pay.';
  end if;
  return jsonb_build_object(
    'fund_id', v_fund.id, 'status', v_fund.status, 'provider', v_fund.provider, 'task_id', p_task_id,
    'task_title', left(coalesce(v_task.title, 'TaskDrop task'), 60), 'amount_minor', v_fund.amount_minor,
    'provider_order_id', v_fund.provider_order_id, 'checkout_url', v_fund.checkout_url,
    'accept_minutes', v_hours * 60 + 120);
end;
$$;
revoke all on function public.plan_b_fund_terms(uuid, uuid) from public, anon, authenticated;
grant execute on function public.plan_b_fund_terms(uuid, uuid) to service_role;

-- The first order kept for a round wins, so two taps never show two orders to pay.
create or replace function public.plan_b_set_fund_order(p_fund_id uuid, p_order_id text, p_checkout_url text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_fund public.task_funds;
begin
  perform private.assert_service();
  update public.task_funds
     set provider_order_id = p_order_id, checkout_url = left(p_checkout_url, 1000), updated_at = now()
   where id = p_fund_id and provider_order_id is null and status = 'awaiting_payment';
  select * into v_fund from public.task_funds where id = p_fund_id;
  return jsonb_build_object('order_id', v_fund.provider_order_id, 'checkout_url', v_fund.checkout_url, 'status', v_fund.status);
end;
$$;
revoke all on function public.plan_b_set_fund_order(uuid, text, text) from public, anon, authenticated;
grant execute on function public.plan_b_set_fund_order(uuid, text, text) to service_role;

-- Razorpay says the poster's payment is authorised (webhook payment.authorized, or the app's sync).
-- 'unknown' = not an invite round's order; 'already'; 'amount_mismatch' (kept for staff, never captured);
-- 'ended' = the round ended before the money came: nothing is collected and Razorpay gives it back;
-- 'authorized' = the invites go out now.
create or replace function public.plan_b_fund_authorized(p_order_id text, p_payment_id text, p_amount_minor bigint)
returns text
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_fund    public.task_funds;
  v_task    public.tasks;
  v_task_id uuid;
  v_hours   integer := least(greatest(private.setting_num('plan_b_invite_hours', 24)::int, 1), 96);
  r         record;
begin
  perform private.assert_service();
  select f.task_id into v_task_id from public.task_funds f where f.provider_order_id = p_order_id;
  if v_task_id is null then return 'unknown'; end if;
  -- Task first, then the round: the same order every other money function locks in.
  select * into v_task from public.tasks where id = v_task_id for update;
  select * into v_fund from public.task_funds where provider_order_id = p_order_id for update;
  if v_fund.provider_payment_id is not null then return 'already'; end if;

  if p_amount_minor is distinct from v_fund.amount_minor then
    update public.task_funds set provider_payment_id = p_payment_id,
           note = 'amount_mismatch: paid ' || coalesce(p_amount_minor::text, 'null'), updated_at = now()
     where id = v_fund.id;
    return 'amount_mismatch';
  end if;

  if v_fund.status <> 'awaiting_payment' or v_task.status <> 'OPEN'
     or not exists (select 1 from public.task_invites where fund_id = v_fund.id and status = 'waiting_payment') then
    update public.task_funds set provider_payment_id = p_payment_id, paid_at = now(),
           note = 'paid after the round ended: left to Razorpay to give back', updated_at = now()
     where id = v_fund.id;
    if v_fund.status = 'awaiting_payment' then
      update public.task_funds set status = 'cancelled', settled_at = now() where id = v_fund.id;
    end if;
    return 'ended';
  end if;

  update public.task_funds
     set status = 'authorized', provider_payment_id = p_payment_id, paid_at = now(),
         expires_at = now() + make_interval(hours => v_hours), updated_at = now()
   where id = v_fund.id;
  for r in
    update public.task_invites set status = 'invited', updated_at = now()
     where fund_id = v_fund.id and status = 'waiting_payment'
    returning worker_id
  loop
    perform private.notify(r.worker_id, 'task_invite', 'You''re invited: first to accept gets it',
      'The poster of ' || private.label(v_task.title) || ' paid and invited you. The money is ready. Tap Accept to take the task.',
      v_task.id);
  end loop;
  return 'authorized';
end;
$$;
revoke all on function public.plan_b_fund_authorized(text, text, bigint) from public, anon, authenticated;
grant execute on function public.plan_b_fund_authorized(text, text, bigint) to service_role;

-- Claim the capture for ten minutes. Null when there is nothing to do or someone else has it. Runs even
-- while the money stop is on: it only moves the poster's money into a HELD transfer, nothing is released.
create or replace function public.plan_b_claim_capture(p_fund_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_fund public.task_funds;
  v_hold public.task_holds;
  v_acc  public.payout_accounts;
begin
  perform private.assert_service();
  select * into v_fund from public.task_funds where id = p_fund_id for update skip locked;
  if not found or v_fund.status <> 'capture_asked' then return null; end if;
  if v_fund.moving_until is not null and v_fund.moving_until > now() then return null; end if;
  select * into v_hold from public.task_holds where id = v_fund.hold_id;
  select * into v_acc from public.payout_accounts where user_id = v_fund.winner_id;
  update public.task_funds set moving_until = now() + interval '10 minutes', attempts = attempts + 1, updated_at = now()
   where id = v_fund.id;
  return jsonb_build_object(
    'fund_id', v_fund.id, 'hold_id', v_hold.id, 'provider', v_fund.provider, 'key', v_fund.capture_key,
    'provider_order_id', v_fund.provider_order_id, 'provider_payment_id', v_fund.provider_payment_id,
    'amount_minor', v_fund.amount_minor, 'charged_minor', v_hold.charged_minor,
    'worker_share_minor', v_hold.worker_share_minor, 'payee_account_id', v_acc.provider_account_id);
end;
$$;
revoke all on function public.plan_b_claim_capture(uuid) from public, anon, authenticated;
grant execute on function public.plan_b_claim_capture(uuid) to service_role;

-- What the capture did. p_collected (with p_ok false): Razorpay collected the money but refused the held
-- transfer, so the whole payment is refunded through the winner's hold (a normal refund move) and the hire is
-- undone. ok: the round is captured and the winner's hold goes through plan_b_mark_paid, which
-- holds it (or sends it all back if the task was cancelled meanwhile). The difference paid for a dearer
-- invite was refunded by the same capture step; it is written in the ledger as paid and refunded, so the
-- nightly match with Razorpay still adds up. When Razorpay refused that refund (p_extra_refunded false) it is
-- written only as paid, kept in the round's note, and staff are told to send it: it is never booked as refunded
-- while the poster has not got it. Refused: the hire is undone and the task opens again; Razorpay
-- gives the uncollected money back by itself.
-- An earlier draft of this migration had no p_extra_refunded; drop that shape so the two never clash.
drop function if exists public.plan_b_record_capture(uuid, boolean, text, text, boolean);
create or replace function public.plan_b_record_capture(p_fund_id uuid, p_ok boolean, p_transfer_id text, p_note text default null,
                                                        p_collected boolean default false,
                                                        p_extra_refunded boolean default true)
returns text
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_fund  public.task_funds;
  v_hold  public.task_holds;
  v_task  public.tasks;
  v_extra bigint;
  v_res   text;
begin
  perform private.assert_service();
  select f.* into v_fund from public.task_funds f where f.id = p_fund_id;
  if not found then return 'unknown'; end if;
  select * into v_task from public.tasks where id = v_fund.task_id for update;
  select * into v_fund from public.task_funds where id = p_fund_id for update;
  if v_fund.status <> 'capture_asked' then return 'already'; end if;
  select * into v_hold from public.task_holds where id = v_fund.hold_id for update;

  if not coalesce(p_ok, false) then
    update public.task_funds set status = 'failed', moving_until = null, note = left(coalesce(p_note, 'capture refused'), 300),
           settled_at = now(), updated_at = now()
     where id = v_fund.id;
    if coalesce(p_collected, false) then
      -- The money was taken but could not be held for the worker: all of it goes back to the poster.
      update public.task_holds
         set status = 'refund_asked', provider_order_id = v_fund.provider_order_id,
             provider_payment_id = v_fund.provider_payment_id, paid_at = now(), note = 'collected, transfer refused',
             release_minor = 0, refund_minor = v_fund.amount_minor, refund_key = 'refund:' || id,
             asked_at = now(), settled_at = null, updated_at = now()
       -- 'expired' too: the hire was dropped or the task cancelled while the capture ran (as plan_b_mark_paid does).
       where id = v_hold.id and status in ('awaiting_payment', 'expired')
      returning * into v_hold;
      if found then
        perform private.ledger_add(v_hold, v_hold.poster_id, 'paid', v_fund.amount_minor, 'paid:' || v_hold.id, v_fund.provider_payment_id);
        perform private.emit_event('money.move', jsonb_build_object('hold_id', v_hold.id, 'task_id', v_hold.task_id, 'move', 'refund'));
      else
        perform private.notify_staff('money', 'Refund an invite payment by hand',
          'Razorpay collected an invite payment of ' || private.rupees(v_fund.amount_minor)
            || ' but refused the held transfer, and the hold could not carry the refund. Refund it in Razorpay.');
      end if;
    else
      update public.task_holds set status = 'expired', note = 'capture refused', settled_at = now(), updated_at = now()
       where id = v_hold.id and status = 'awaiting_payment';
    end if;
    update public.assignments set status = 'refunded'
     where task_id = v_fund.task_id and worker_id = v_fund.winner_id and status = 'assigned';
    update public.bids set is_locked = false where task_id = v_fund.task_id and worker_id = v_fund.winner_id;
    update public.tasks set status = 'OPEN', locked_bid_id = null, locked_minor = null
     where id = v_fund.task_id and status = 'LOCKED' and funded_at is null;
    if coalesce(p_collected, false) then
      perform private.notify(v_fund.poster_id, 'invite_failed', 'Your money is coming back',
        'Razorpay took the payment for ' || private.label(v_task.title)
          || ' but could not hold it for your helper, so all of it is being refunded and the task is open again.', v_fund.task_id);
    else
      perform private.notify(v_fund.poster_id, 'invite_failed', 'The payment could not be taken',
        'Razorpay did not let us take the payment for ' || private.label(v_task.title)
          || ', so nothing was charged and the task is open again. Your money is released back automatically.', v_fund.task_id);
    end if;
    perform private.notify(v_fund.winner_id, 'invite_failed', 'This task fell through',
      'The payment for ' || private.label(v_task.title) || ' could not be taken, so the task is open again. Sorry about that.', v_fund.task_id);
    perform private.notify_staff('money', 'An invite payment could not be captured',
      'Razorpay refused to capture an invite round. Open Money to check it. Note: ' || left(coalesce(p_note, ''), 120));
    return case when coalesce(p_collected, false) then 'refund' else 'failed' end;
  end if;

  update public.task_funds set status = 'captured', transfer_ref = p_transfer_id, moving_until = null,
         settled_at = now(), updated_at = now()
   where id = v_fund.id;

  v_extra := v_fund.amount_minor - v_hold.charged_minor;
  if v_extra > 0 then
    perform private.ledger_add(v_hold, v_hold.poster_id, 'paid', v_extra, 'paid_extra:' || v_fund.id, v_fund.provider_payment_id);
    if coalesce(p_extra_refunded, true) then
      perform private.ledger_add(v_hold, v_hold.poster_id, 'refunded', v_extra, 'refund_extra:' || v_fund.id, v_fund.capture_key || ':extra');
    else
      update public.task_funds
         set note = left('extra_refund_due: ' || v_extra || ' not refunded; ' || coalesce(p_note, ''), 300)
       where id = v_fund.id;
      perform private.notify_staff('money', 'Refund an invite difference by hand',
        'A cheaper helper accepted an invite round, but Razorpay refused to refund the difference of '
          || private.rupees(v_extra) || ' to the poster. Refund it from the payment in Razorpay. Note: '
          || left(coalesce(p_note, ''), 120));
    end if;
  end if;

  update public.task_holds set provider_order_id = v_fund.provider_order_id, updated_at = now() where id = v_hold.id;
  v_res := public.plan_b_mark_paid(v_fund.provider_order_id, v_fund.provider_payment_id, p_transfer_id, v_hold.charged_minor);
  return v_res;
end;
$$;
revoke all on function public.plan_b_record_capture(uuid, boolean, text, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.plan_b_record_capture(uuid, boolean, text, text, boolean, boolean) to service_role;

-- Rounds whose capture is waiting (the hourly safety net, like plan_b_moves_due).
create or replace function public.plan_b_captures_due(p_limit integer default 50)
returns setof uuid
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  perform private.assert_service();
  return query
    select f.id from public.task_funds f
     where f.status = 'capture_asked' and (f.moving_until is null or f.moving_until < now())
     order by f.updated_at
     limit greatest(1, least(coalesce(p_limit, 50), 200));
end;
$$;
revoke all on function public.plan_b_captures_due(integer) from public, anon, authenticated;
grant execute on function public.plan_b_captures_due(integer) to service_role;

-- ======================================================================= changed functions ===

-- From 282: a single hire is refused while an invite round is live (paid or not), so the task never has
-- two ways to be hired at once. auto_accept_bid calls lock_bid inside its own exception block, so auto-hire
-- simply skips such a task.
create or replace function private.plan_b_open_hold(p_task_id uuid)
returns public.tasks
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_task   public.tasks;
  v_worker uuid;
  v_amt    record;
begin
  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then raise exception 'That task no longer exists'; end if;
  -- 292: invites first.
  if (private.live_fund(p_task_id)).id is not null then
    raise exception 'You have invited helpers for this task. Cancel the invites first, or wait for one to accept.';
  end if;
  select a.worker_id into v_worker from public.assignments a
   where a.task_id = p_task_id and a.status = 'assigned'
   order by a.created_at desc limit 1;
  if v_worker is null then raise exception 'No offer has been chosen on this task yet'; end if;

  -- An unpaid hold left from an earlier hire ends here.
  update public.task_holds set status = 'expired', updated_at = now(), settled_at = now()
   where task_id = p_task_id and status = 'awaiting_payment';

  select * into v_amt from private.plan_b_amounts(v_task.locked_minor);
  insert into public.task_holds (task_id, poster_id, worker_id, provider, offer_minor, charged_minor,
                                 fee_minor, commission_minor, worker_share_minor, expires_at)
  values (p_task_id, v_task.poster_id, v_worker, private.money_provider(), v_task.locked_minor,
          v_amt.charged, v_amt.fee, v_amt.commission, v_amt.worker_share,
          now() + make_interval(hours => private.setting_num('plan_b_unpaid_hours', 24)::int));

  -- The worker's assignment carries the same figure lock_bid priced.
  update public.assignments set escrow_minor = v_amt.charged
   where task_id = p_task_id and worker_id = v_worker;

  -- 282: hired before adding where to be paid. The poster's Pay waits for it; tell the worker now.
  if not private.payee_ready(v_worker) then
    perform private.notify(v_worker, 'payee_needed', 'You''re hired: add your UPI to start',
      'You were chosen for ' || private.label(v_task.title)
        || '. Add your UPI or bank so the poster can pay and you can start. It takes a minute.', p_task_id);
  end if;
  return v_task;
end;
$$;
revoke all on function private.plan_b_open_hold(uuid) from public, anon, authenticated;

-- From 282: a hold that an invite round pays for is never paid again through the single-hire checkout.
create or replace function public.plan_b_checkout_terms(p_task_id uuid, p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_hold public.task_holds;
  v_acc  public.payout_accounts;
  v_task public.tasks;
begin
  perform private.assert_service();
  select * into v_task from public.tasks where id = p_task_id;
  if not found then raise exception 'That task no longer exists'; end if;
  if v_task.poster_id <> p_user then raise exception 'Only the poster pays for a task'; end if;
  if private.money_paused() then
    raise exception 'Payments are paused for a few minutes. Nothing was charged. Please try again soon.';
  end if;
  select * into v_hold from public.task_holds where task_id = p_task_id and status in ('awaiting_payment', 'held')
   order by created_at desc limit 1;
  if not found then raise exception 'Hire someone first, then pay for the task'; end if;
  if v_hold.status = 'held' then
    return jsonb_build_object('hold_id', v_hold.id, 'status', 'held');
  end if;
  -- 292: a hold made by an accepted invite is paid by the invite payment, never by a second checkout.
  if exists (select 1 from public.task_funds f where f.hold_id = v_hold.id) then
    raise exception 'This task is paid by your invite payment. There is nothing more to pay.';
  end if;
  if v_hold.expires_at is not null and v_hold.expires_at < now() then
    raise exception 'This hire waited too long for payment. Choose the offer again.';
  end if;
  select * into v_acc from public.payout_accounts where user_id = v_hold.worker_id;
  if v_acc.status is distinct from 'active' or v_acc.provider <> v_hold.provider then
    raise exception 'Waiting for the worker to add their UPI or bank. You can pay as soon as they do.';
  end if;
  return jsonb_build_object(
    'hold_id', v_hold.id, 'status', v_hold.status, 'provider', v_hold.provider,
    'task_id', v_hold.task_id, 'task_title', left(coalesce(v_task.title, 'TaskDrop task'), 60),
    'charged_minor', v_hold.charged_minor, 'worker_share_minor', v_hold.worker_share_minor,
    'payee_account_id', v_acc.provider_account_id,
    'provider_order_id', v_hold.provider_order_id, 'checkout_url', v_hold.checkout_url,
    'hold_until', (now() + interval '45 days'));
end;
$$;
revoke all on function public.plan_b_checkout_terms(uuid, uuid) from public, anon, authenticated;
grant execute on function public.plan_b_checkout_terms(uuid, uuid) to service_role;

-- From 290 (body from 195, the worker told too), plus invite rounds past their time: unpaid ones end quietly, paid ones lapse (nobody accepted,
-- nothing collected, Razorpay gives the money back) and the poster is told.
create or replace function public.plan_b_expire_unpaid()
returns integer
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_hold  record;
  v_fund  record;
  v_count integer := 0;
begin
  perform private.assert_service();
  for v_hold in
    select h.id, h.task_id, h.worker_id, h.poster_id from public.task_holds h
     where h.status = 'awaiting_payment' and h.expires_at < now()
     for update skip locked
  loop
    update public.task_holds set status = 'expired', settled_at = now(), updated_at = now() where id = v_hold.id;
    update public.assignments set status = 'refunded'
     where task_id = v_hold.task_id and worker_id = v_hold.worker_id and status = 'assigned';
    update public.bids set is_locked = false where task_id = v_hold.task_id and worker_id = v_hold.worker_id;
    update public.tasks set status = 'OPEN', locked_bid_id = null, locked_minor = null
     where id = v_hold.task_id and status = 'LOCKED' and funded_at is null;
    perform private.notify(v_hold.poster_id, 'hire_expired', 'Your hire waited too long',
      'This hire was not paid within a day, so the task is open for offers again.', v_hold.task_id);
    -- 290: until now the worker was never told; their offer stays on the task.
    perform private.notify(v_hold.worker_id, 'hire_expired', 'That hire has ended',
      'It was not paid within a day, so the task is taking offers again. Your offer is still there.',
      v_hold.task_id);
    v_count := v_count + 1;
  end loop;

  -- 292: invite rounds.
  for v_fund in
    select f.id, f.status, f.task_id, f.poster_id from public.task_funds f
     where f.status in ('awaiting_payment', 'authorized') and f.expires_at < now()
     for update skip locked
  loop
    if v_fund.status = 'awaiting_payment' then
      update public.task_funds set status = 'cancelled', settled_at = now(), updated_at = now() where id = v_fund.id;
      update public.task_invites set status = 'expired', updated_at = now()
       where fund_id = v_fund.id and status = 'waiting_payment';
    else
      update public.task_funds set status = 'lapsed', settled_at = now(), updated_at = now() where id = v_fund.id;
      update public.task_invites set status = 'expired', updated_at = now()
       where fund_id = v_fund.id and status = 'invited';
      perform private.notify(v_fund.poster_id, 'invites_expired', 'Nobody accepted in time',
        'None of the helpers you invited accepted, so nothing was taken. Your money is released back automatically. You can invite others.',
        v_fund.task_id);
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.plan_b_expire_unpaid() from public, anon, authenticated;
grant execute on function public.plan_b_expire_unpaid() to service_role;

-- A cancelled task ends its live invite round (paid or not). A round already accepted is left alone: its hold
-- is handled by cancel_task, and a capture that still runs is sent straight back by plan_b_mark_paid.
create or replace function private.plan_b_task_cancelled_ends_invites()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_fund public.task_funds;
begin
  select * into v_fund from public.task_funds
   where task_id = new.id and status in ('awaiting_payment', 'authorized') for update;
  if found then
    update public.task_funds set status = 'cancelled', settled_at = now(), updated_at = now() where id = v_fund.id;
    update public.task_invites set status = 'cancelled', updated_at = now()
     where fund_id = v_fund.id and status in ('waiting_payment', 'invited');
  end if;
  return new;
end;
$$;
revoke all on function private.plan_b_task_cancelled_ends_invites() from public, anon, authenticated;

drop trigger if exists task_cancelled_ends_invites on public.tasks;
create trigger task_cancelled_ends_invites
  after update of status on public.tasks
  for each row when (new.status = 'CANCELLED' and old.status is distinct from 'CANCELLED')
  execute function private.plan_b_task_cancelled_ends_invites();
