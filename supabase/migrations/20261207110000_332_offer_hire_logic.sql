-- 332: offers and hires (plan 1.36, owner 6 Dec 2026: "I want my app to be logically correct").
--
--   1. Inviting an offer over a new account's limit is refused before anything is paid. Until now the customer paid
--      and no invited worker could accept.
--   2. An invite keeps the finish date the customer paid for, not only the price. A changed date needs a new invite.
--   3. An offer whose invite is over can be withdrawn or declined again. One whose worker was once hired stays.
--   4. A paid invite whose offer goes away (a block, a suspension, a deleted account): when it was the last one the
--      round ends and the customer is told. Until now an empty round blocked hiring.
--   5. "Pick someone else" works on any unpaid hire, not only while the worker has no UPI. A payment that lands late
--      is sent back by plan_b_mark_paid, as for a hire that ran out of time.
--   6. A crew (one task per spot): nobody is hired for two spots at once, and when a spot is filled the other offers
--      move to a spot that is still open instead of being closed.
--   7. A suspended worker's tasks: not started = the task opens again and the customer gets everything back; started =
--      a report is opened, so the money stays held and our team decides. A suspended customer's tasks are left alone.
--
-- Forward-only and additive: two new columns on task_invites; every public function keeps its signature and grants.

-- ---------------------------------------------------------------- crew: who is hired already

-- True when this worker has a live hire on another spot of the same crew.
create or replace function private.crew_hired_elsewhere(p_task_id uuid, p_worker uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.tasks me
      join public.tasks o on o.crew_id = me.crew_id and o.id <> me.id
      join public.assignments a on a.task_id = o.id and a.worker_id = p_worker and a.status in ('assigned', 'started')
     where me.id = p_task_id and me.crew_id is not null
       and o.status not in ('COMPLETED', 'AUTO_COMPLETED', 'CANCELLED'));
$$;
revoke all on function private.crew_hired_elsewhere(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- 1 and 2: invites that can be accepted

alter table public.task_invites add column if not exists proposed_due_at timestamptz;
-- False on invites from before 332: their date was not kept, so it is not checked.
alter table public.task_invites add column if not exists due_saved boolean not null default false;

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
  -- 332: what a new account may have on one task (133). The worker's accept runs into the same limit.
  v_cap   bigint := private.new_account_cap(auth.uid(), private.setting_int('new_account_max_task_minor', 500000));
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
    -- 332: refuse now what could never be accepted, before anything is paid.
    if v_cap is not null and greatest(v_bid.price_minor, coalesce(v_task.benchmark_minor, 0)) > v_cap then
      raise exception 'Your account is new, so for now you can hire for up to % a task. Invite someone with a lower offer. The limit grows as you finish tasks.',
        private.rupees(v_cap);
    end if;
    if private.crew_hired_elsewhere(p_task_id, v_bid.worker_id) then
      raise exception 'This worker is already hired for another spot on this task.';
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
    insert into public.task_invites (fund_id, task_id, bid_id, worker_id, offer_minor, charged_minor, status,
                                     proposed_due_at, due_saved)
    values (v_fund.id, p_task_id, v_bid.id, v_bid.worker_id, v_bid.price_minor, v_amt.charged,
            case when v_fund.status = 'authorized' then 'invited' else 'waiting_payment' end,
            v_bid.proposed_due_at, true)
    on conflict (fund_id, worker_id) do update
      set bid_id = excluded.bid_id, offer_minor = excluded.offer_minor, charged_minor = excluded.charged_minor,
          status = excluded.status, proposed_due_at = excluded.proposed_due_at, due_saved = true, updated_at = now();
    if v_fund.status = 'authorized' then
      perform private.notify(v_bid.worker_id, 'task_invite', 'You''re invited: first to accept gets it',
        'The poster of ' || private.label(v_task.title) || ' paid and invited you. The money is ready. Tap Accept to take the task.',
        p_task_id);
    end if;
  end loop;

  return public.my_task_invites(p_task_id);
end;
$$;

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
  if private.crew_hired_elsewhere(p_task_id, v_me) then
    raise exception 'You are already hired for another spot on this task, so you cannot take this one too.';
  end if;
  -- The offer must still be the one the poster invited, at that price and (332) that finish date.
  if not exists (select 1 from public.bids b where b.id = v_inv.bid_id and b.worker_id = v_me
                    and b.price_minor = v_inv.offer_minor
                    and (not v_inv.due_saved or b.proposed_due_at is not distinct from v_inv.proposed_due_at)) then
    raise exception 'Your offer changed after the invite. Ask the customer to invite you again.';
  end if;

  select * into v_amt from private.plan_b_amounts(v_inv.offer_minor);

  -- 332: the others have lost before the task locks, so on a crew their offers can move to another open spot.
  update public.task_invites set status = 'lost', updated_at = now()
   where fund_id = v_fund.id and status = 'invited' and worker_id <> v_me;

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
    -- An offer that moved to another spot had its own notice.
    select i.worker_id from public.task_invites i join public.bids b on b.id = i.bid_id
     where i.fund_id = v_fund.id and i.status = 'lost' and b.task_id = p_task_id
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

-- ---------------------------------------------------------------- 3: an offer whose invite is over is free again

create or replace function private.offer_removable(p_bid public.bids, p_task public.tasks)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_task.status is distinct from 'OPEN' then
    return 'This task is no longer taking offers.';
  end if;
  if p_bid.is_locked or p_task.locked_bid_id = p_bid.id then
    return 'This offer was accepted, so it cannot be taken back.';
  end if;
  if exists (select 1 from public.assignments a where a.bid_id = p_bid.id)
     or exists (select 1 from public.assignments a where a.task_id = p_task.id and a.worker_id = p_bid.worker_id) then
    return 'This worker was hired on this task, so the offer stays.';
  end if;
  -- 332: only a live invite keeps the offer. An old one goes with it; the round (task_funds) and all money rows stay.
  if exists (select 1 from public.task_invites i join public.task_funds f on f.id = i.fund_id
              where i.bid_id = p_bid.id and i.status in ('waiting_payment', 'invited')
                and f.status in ('awaiting_payment', 'authorized', 'capture_asked')) then
    return 'This offer is part of a hire, so it cannot be removed.';
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------- 4: an invite that went away with its offer

create or replace function private.plan_b_invite_gone()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_fund public.task_funds;
  v_task public.tasks;
begin
  select * into v_fund from public.task_funds
   where id = old.fund_id and status in ('awaiting_payment', 'authorized') for update;
  if not found or exists (select 1 from public.task_invites i
                           where i.fund_id = v_fund.id and i.status in ('waiting_payment', 'invited')) then
    return null;
  end if;
  select * into v_task from public.tasks where id = v_fund.task_id;
  if not found then return null; end if; -- the task itself is being deleted

  update public.task_funds set status = 'cancelled', settled_at = now(), updated_at = now() where id = v_fund.id;
  if v_fund.status = 'authorized' then
    perform private.notify(v_fund.poster_id, 'invites_ended', 'No invites left',
      'Nobody you invited for ' || private.label(v_task.title)
        || ' can take it any more, so nothing was taken. Your money is released back automatically. Invite others any time.',
      v_task.id);
  end if;
  return null;
end;
$$;
revoke all on function private.plan_b_invite_gone() from public, anon, authenticated;

drop trigger if exists task_invites_gone on public.task_invites;
create trigger task_invites_gone
  after delete on public.task_invites
  for each row
  when (old.status in ('waiting_payment', 'invited'))
  execute function private.plan_b_invite_gone();

create or replace function public.block_user(p_user uuid)
returns void
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_user = auth.uid() then raise exception 'You cannot block yourself'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'That person no longer exists'; end if;
  insert into public.blocks (blocker_id, blocked_id) values (auth.uid(), p_user) on conflict do nothing;

  -- 332: the tasks first, in the order every money function locks. Deleting an invited offer can end a paid round.
  perform 1 from public.tasks t
   where t.status = 'OPEN'
     and ((t.poster_id = auth.uid() and exists (select 1 from public.bids b where b.task_id = t.id and b.worker_id = p_user))
       or (t.poster_id = p_user and exists (select 1 from public.bids b where b.task_id = t.id and b.worker_id = auth.uid())))
   order by t.id
     for update of t;

  delete from public.bids b
   using public.tasks t
   where t.id = b.task_id
     and t.status = 'OPEN'
     and not coalesce(b.is_locked, false)
     and ((t.poster_id = auth.uid() and b.worker_id = p_user)
       or (t.poster_id = p_user and b.worker_id = auth.uid()))
     and not exists (select 1 from public.assignments a where a.bid_id = b.id);
end;
$fn$;

-- ---------------------------------------------------------------- 5: drop any unpaid hire

create or replace function public.plan_b_drop_unpaid_hire(p_task_id uuid)
returns public.tasks
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_task public.tasks;
  v_hold public.task_holds;
  v_ready boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into v_task from public.tasks where id = p_task_id for update;
  if not found or v_task.poster_id is distinct from auth.uid() then
    raise exception 'Only the poster can do this.';
  end if;
  select * into v_hold from public.task_holds
   where task_id = p_task_id and status = 'awaiting_payment'
   order by created_at desc limit 1 for update;
  if not found or v_task.status <> 'LOCKED' or v_task.funded_at is not null then
    raise exception 'This hire is not waiting for payment any more.';
  end if;
  -- 332: any unpaid hire, not only one waiting for the worker's UPI. A payment that lands after this finds the
  -- hold 'expired' and plan_b_mark_paid sends all of it back. A hire paid by an invite round is paid already.
  if exists (select 1 from public.task_funds f where f.hold_id = v_hold.id) then
    raise exception 'Your invite payment for this hire is going through. To stop now, cancel the task: before they start you get the full amount back.';
  end if;
  v_ready := private.payee_ready(v_hold.worker_id);

  update public.task_holds set status = 'expired', settled_at = now(), updated_at = now() where id = v_hold.id;
  update public.assignments set status = 'refunded'
   where task_id = p_task_id and worker_id = v_hold.worker_id and status = 'assigned';
  update public.bids set is_locked = false where task_id = p_task_id and worker_id = v_hold.worker_id;
  update public.tasks set status = 'OPEN', locked_bid_id = null, locked_minor = null
   where id = p_task_id
   returning * into v_task;

  if v_ready then
    perform private.notify(v_hold.worker_id, 'hire_dropped', 'The customer is choosing again',
      'They picked you for ' || private.label(v_task.title)
        || ' but had not paid yet, and now want to look at other offers. Your offer is still there.', p_task_id);
  else
    perform private.notify(v_hold.worker_id, 'hire_dropped', 'The customer is choosing again',
      'You were not set up to be paid yet, so ' || private.label(v_task.title)
        || ' is taking offers again. Your offer is still there. Add your UPI or bank so you can be hired next time.',
      p_task_id);
  end if;
  return v_task;
end;
$$;

-- ---------------------------------------------------------------- 6: crews

-- Every way to hire (lock_bid, auto-hire, an accepted invite) writes an assignment, so the rule sits here.
-- Auto-hire catches the refusal and leaves the offer waiting. BEFORE INSERT also runs for a re-hire (on conflict).
create or replace function private.crew_one_spot_each()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_crew uuid;
begin
  select t.crew_id into v_crew from public.tasks t where t.id = new.task_id;
  if v_crew is null or new.status not in ('assigned', 'started') then return new; end if;
  -- One hire at a time per crew, so two at the same moment see each other.
  perform pg_advisory_xact_lock(hashtextextended('crew:' || v_crew::text, 0));
  if private.crew_hired_elsewhere(new.task_id, new.worker_id) then
    raise exception 'This worker is already hired for another spot on this task.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function private.crew_one_spot_each() from public, anon, authenticated;

drop trigger if exists assignments_crew_one_spot_each on public.assignments;
create trigger assignments_crew_one_spot_each
  before insert on public.assignments
  for each row
  execute function private.crew_one_spot_each();

-- Moves the offers nobody picked from a filled spot to the first open spot of the crew where that worker has no
-- offer and was not declined. The offer keeps its id, price, note and date. Nothing here waits for a row someone
-- else holds (skip locked), so two hires on one crew cannot lock each other up; a skipped offer is closed as before.
create or replace function private.crew_move_offers(p_from uuid)
returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_from public.tasks;
  v_bid  public.bids;
  v_to   uuid;
begin
  select * into v_from from public.tasks where id = p_from;
  if not found or v_from.crew_id is null or v_from.status in ('OPEN', 'CANCELLED') then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('crew:' || v_from.crew_id::text, 0));

  for v_bid in
    select b.* from public.bids b
     where b.task_id = p_from and not coalesce(b.is_locked, false) and b.worker_id <> v_from.poster_id
       and b.id is distinct from v_from.locked_bid_id
       -- Anyone once hired on this spot keeps their offer here (re-hire).
       and not exists (select 1 from public.assignments a
                        where a.bid_id = b.id or (a.task_id = p_from and a.worker_id = b.worker_id))
       and not exists (select 1 from public.task_invites i
                        where i.bid_id = b.id and i.status in ('waiting_payment', 'invited'))
       and not exists (select 1 from public.user_suspensions s where s.user_id = b.worker_id and s.lifted_at is null)
       and not private.blocked_between(v_from.poster_id, b.worker_id)
       and not private.crew_hired_elsewhere(p_from, b.worker_id)
     order by b.created_at, b.id
       for update of b skip locked
  loop
    select t.id into v_to from public.tasks t
     where t.crew_id = v_from.crew_id and t.poster_id = v_from.poster_id and t.id <> p_from and t.status = 'OPEN'
       and not private.task_is_hidden(t.id)
       and not exists (select 1 from public.bids x where x.task_id = t.id and x.worker_id = v_bid.worker_id)
       and not exists (select 1 from public.offer_declines d where d.task_id = t.id and d.worker_id = v_bid.worker_id)
     order by t.crew_slot, t.id
     limit 1
       for key share of t skip locked;
    continue when not found;
    begin
      update public.bids set task_id = v_to where id = v_bid.id;
      perform private.notify(v_bid.worker_id, 'offer_open_again', 'Your offer still counts',
        private.label(v_from.title) || ' needs more than one worker. One spot is taken, and your '
          || private.rupees(v_bid.price_minor) || ' offer now counts for another.', v_to);
    exception when unique_violation then
      null; -- they sent an offer on that spot at the same moment
    end;
  end loop;
end;
$$;
revoke all on function private.crew_move_offers(uuid) from public, anon, authenticated;

create or replace function private.tell_offers_not_picked()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_task text := private.label(new.title);
  v_cust text := private.who(new.poster_id, 'The customer');
  v_bid  record;
begin
  -- 332: on a crew, the others' offers first move to a spot that is still open; only the rest are closed.
  begin
    perform private.crew_move_offers(new.id);
  exception when others then
    raise warning 'crew offers of task % did not move: %', new.id, sqlerrm;
  end;

  for v_bid in
    select b.worker_id, b.price_minor from public.bids b
     where b.task_id = new.id and not b.is_locked and b.worker_id <> new.poster_id
       and (new.locked_bid_id is null or b.id <> new.locked_bid_id)
       -- Anyone once hired on it (the hire, or a walk-off) is not "not picked" (W2).
       and not exists (select 1 from public.assignments a where a.task_id = new.id and a.worker_id = b.worker_id)
       -- Once per task: a task that reopens after a walk-off and is hired again does not tell them twice.
       and not exists (select 1 from public.notifications n
                        where n.user_id = b.worker_id and n.task_id = new.id and n.kind = 'offer_not_picked'
                          -- 331: unless they were told since that it opened again.
                          and not exists (select 1 from public.notifications o
                                           where o.user_id = b.worker_id and o.task_id = new.id
                                             and o.kind = 'offer_open_again' and o.created_at > n.created_at))
  loop
    perform private.notify(v_bid.worker_id, 'offer_not_picked', v_cust || ' picked someone else',
      v_task || ' · your ' || private.rupees(v_bid.price_minor) || ' offer is closed. You can offer on other tasks.',
      new.id);
  end loop;
  return new;
exception when others then
  -- Wording must never block a hire.
  return new;
end;
$$;

create or replace function private.tell_offers_open_again()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_task text := private.label(new.title);
  v_bid  record;
begin
  for v_bid in
    select b.worker_id from public.bids b
     where b.task_id = new.id and b.worker_id <> new.poster_id
       and not exists (select 1 from public.assignments a where a.task_id = new.id and a.worker_id = b.worker_id)
       and not private.blocked_between(new.poster_id, b.worker_id)
       and not exists (select 1 from public.user_suspensions s where s.user_id = b.worker_id and s.lifted_at is null)
       -- Only someone whose last word from us was "your offer is closed".
       and (select n.kind from public.notifications n
             where n.user_id = b.worker_id and n.task_id = new.id and n.kind in ('offer_not_picked', 'offer_open_again')
             order by n.created_at desc limit 1) = 'offer_not_picked'
  loop
    perform private.notify(v_bid.worker_id, 'offer_open_again', 'A task you offered on is open again',
      v_task || ': your offer counts again. Change it or take it back if your plans changed.', new.id);
  end loop;

  -- 332: offers left on a filled spot of the same crew count for this one now.
  if new.crew_id is not null then
    begin
      perform private.crew_move_offers(t.id)
         from public.tasks t
        where t.crew_id = new.crew_id and t.poster_id = new.poster_id and t.id <> new.id
          and t.status not in ('OPEN', 'CANCELLED')
        order by t.crew_slot;
    exception when others then
      raise warning 'crew offers did not move to task %: %', new.id, sqlerrm;
    end;
  end if;
  return new;
exception when others then
  -- Wording must never block a task from opening again.
  return new;
end;
$$;

-- ---------------------------------------------------------------- 7: a suspended worker's tasks

-- On the table, so both ways to suspend someone (crm_suspend_user, and the age check in record_birth_date) do it.
create or replace function private.suspended_worker_tasks()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  r        record;
  v_task   public.tasks;
  v_assign public.assignments;
  v_hold   public.task_holds;
  v_planb  boolean;
  v_paid   boolean;
  v_who    text := private.who(new.user_id, 'Your worker');
begin
  -- Invites they can no longer accept; the last one ends its round (trigger task_invites_gone).
  begin
    perform 1 from public.tasks t
     where t.id in (select i.task_id from public.task_invites i
                     where i.worker_id = new.user_id and i.status in ('waiting_payment', 'invited'))
     order by t.id
       for update of t;
    delete from public.task_invites where worker_id = new.user_id and status in ('waiting_payment', 'invited');
  exception when others then
    raise warning 'suspension of %: invites left as they are: %', new.user_id, sqlerrm;
  end;

  for r in
    select a.id, a.task_id from public.assignments a join public.tasks t on t.id = a.task_id
     where a.worker_id = new.user_id and a.status in ('assigned', 'started')
       and t.status in ('LOCKED', 'TASK_STARTED', 'OVERDUE', 'REVISION_REQUESTED')
     order by a.task_id
  loop
    -- One task that fails never stops the suspension or the other tasks.
    begin
      select * into v_task from public.tasks where id = r.task_id for update;
      select * into v_assign from public.assignments where id = r.id for update;
      if v_assign.status in ('assigned', 'started') and private.task_live_worker(v_task.id) = new.user_id then
        -- on_task_changed stays quiet while this is set: its lines ("left your task", "a problem was reported")
        -- would not say what happened. The notices below do.
        perform set_config('taskdrop.hunt_accept', 'suspended', true);

        if v_task.status = 'LOCKED' then
          -- As cancel_task does when the worker walks away before starting.
          v_hold := private.task_hold(v_task.id);
          v_planb := v_hold.id is not null and v_hold.status in ('awaiting_payment', 'held');
          v_paid := v_planb and (v_hold.status = 'held'
            or exists (select 1 from public.task_funds f where f.hold_id = v_hold.id and f.status = 'capture_asked'));
          update public.assignments set status = 'refunded' where id = v_assign.id;
          update public.bids set is_locked = false where id = v_assign.bid_id;
          if v_planb then
            perform private.plan_b_ask_refund(v_task.id, 0);
            update public.tasks
               set status = 'OPEN', locked_bid_id = null, locked_minor = null, started_at = null,
                   funded_at = null, funded_via = null, funded_minor = null
             where id = v_task.id;
          else
            update public.tasks set status = 'OPEN', locked_bid_id = null, locked_minor = null, started_at = null
             where id = v_task.id;
          end if;
          insert into public.cancellations_log
            (task_id, cancelled_by, reason, phase, locked_minor, penalty_or_refund_minor)
          values (v_task.id, 'worker', 'normal', v_task.status::text, v_assign.escrow_minor, 0);
          perform private.notify(v_task.poster_id, 'reopened', v_who || ' can''t do your task any more',
            private.label(v_task.title) || ' is open again, so you can pick someone else.'
              || case when v_paid then ' Your full payment is on its way back to you.' else '' end, v_task.id);

        elsif v_task.status in ('TASK_STARTED', 'OVERDUE', 'REVISION_REQUESTED') then
          update public.tasks set status = 'DISPUTED' where id = v_task.id;
          insert into public.task_disputes (task_id, opened_by, reason)
          values (v_task.id, null, 'TaskDrop opened this report: the worker''s account was suspended, so they cannot finish the task.');
          perform private.notify(v_task.poster_id, 'dispute', v_who || ' can''t finish your task',
            'Their account was suspended. Your money for ' || private.label(v_task.title)
              || ' stays held while our team decides. You do not need to cancel.', v_task.id);
        end if;

        perform set_config('taskdrop.hunt_accept', '', true);
      end if;
    exception when others then
      raise warning 'suspension of %: task % left as it is: %', new.user_id, r.task_id, sqlerrm;
    end;
  end loop;
  return null;
end;
$$;
revoke all on function private.suspended_worker_tasks() from public, anon, authenticated;

drop trigger if exists user_suspensions_worker_tasks on public.user_suspensions;
create trigger user_suspensions_worker_tasks
  after insert on public.user_suspensions
  for each row
  when (new.lifted_at is null)
  execute function private.suspended_worker_tasks();
