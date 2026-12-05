-- 327 -- task 1.31 row F (every task flow, both sides): two server gaps found by e2e/flows131.spec.ts on staging.
--
-- 1. Plan B refunds were never marked on the task. The customer's closed card reads tasks.wallet_refunded_at to say
--    "₹103 refunded to you" (or "... less the 5% fine"); until then it says "Closed · your refund is being
--    processed". Under Plan B the refund is carried out on the hold (task_holds 'refunded' or 'split'), and nothing
--    set the task's mark, so every cancelled Plan B task said "being processed" for ever (staging: all 270 of them).
--    Now: when a hold on a CANCELLED task ends 'refunded' or 'split', the task's wallet_refunded_at is set (once).
--    The column keeps its old meaning for the wallet path (the wallet trigger only reads funded_via = 'wallet'
--    tasks); the account-deletion check reads it only for OPEN tasks, which this never touches. Old cancelled
--    tasks are marked once below.
--
-- 2. Cancelling an open task told nobody who had sent an offer. on_task_changed tells the hired worker; with
--    nobody hired yet, the workers waiting on their offers heard nothing (their My work card did turn "Closed").
--    Now each worker with an offer still out on it gets one notice (not a worker once hired on it who walked off
--    or was dropped: the walk-off rule W2 keeps them out of the task's notices).
--
-- Adds only (three trigger functions, three triggers, one backfill of a timestamp). Undo:
-- supabase/undo/327_flow_fixes_refund_mark_and_offer_close_notice.down.sql.

create or replace function private.plan_b_mark_task_refunded()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.tasks
     set wallet_refunded_at = coalesce(new.settled_at, now())
   where id = new.task_id
     and status = 'CANCELLED'
     and wallet_refunded_at is null;
  return new;
end;
$$;

revoke all on function private.plan_b_mark_task_refunded() from public, anon, authenticated;

drop trigger if exists task_holds_mark_task_refunded on public.task_holds;
create trigger task_holds_mark_task_refunded
  after update of status on public.task_holds
  for each row
  when (new.status in ('refunded', 'split') and old.status is distinct from new.status)
  execute function private.plan_b_mark_task_refunded();

-- The other order: the hold had already ended refunded/split when the task turned CANCELLED (no flow does that
-- today: cancel_task only asks for the refund, the move is recorded later; covered so the mark can never be missed).
create or replace function private.plan_b_mark_cancelled_task()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_hold public.task_holds;
begin
  v_hold := private.task_hold(new.id);
  if v_hold.id is not null and v_hold.status in ('refunded', 'split') then
    update public.tasks
       set wallet_refunded_at = coalesce(v_hold.settled_at, now())
     where id = new.id and wallet_refunded_at is null;
  end if;
  return new;
end;
$$;

revoke all on function private.plan_b_mark_cancelled_task() from public, anon, authenticated;

drop trigger if exists tasks_mark_refunded_on_cancel on public.tasks;
create trigger tasks_mark_refunded_on_cancel
  after update of status on public.tasks
  for each row
  when (new.status = 'CANCELLED' and old.status is distinct from 'CANCELLED')
  execute function private.plan_b_mark_cancelled_task();

-- The cancelled Plan B tasks whose refund already went through.
update public.tasks t
   set wallet_refunded_at = coalesce(h.settled_at, h.updated_at)
  from public.task_holds h
 where h.task_id = t.id
   and h.status in ('refunded', 'split')
   and t.status = 'CANCELLED'
   and t.wallet_refunded_at is null;

create or replace function private.tell_offers_task_closed()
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
  for v_bid in
    select distinct b.worker_id from public.bids b
     where b.task_id = new.id and not b.is_locked and b.worker_id <> new.poster_id
       -- Anyone once hired on it (walked off, or an unpaid hire the customer dropped) is not "waiting on an
       -- offer": the walk-off rules (W2) keep them out of this task's notices, and they had their own notice.
       and not exists (select 1 from public.assignments a where a.task_id = new.id and a.worker_id = b.worker_id)
  loop
    perform private.notify(v_bid.worker_id, 'cancelled', v_cust || ' closed a task you offered on',
      v_task || ' was closed before anyone was picked. You can offer on other tasks.', new.id);
  end loop;
  return new;
exception when others then
  -- Wording must never block a task from closing.
  return new;
end;
$$;

revoke all on function private.tell_offers_task_closed() from public, anon, authenticated;

drop trigger if exists tasks_tell_offers_closed on public.tasks;
create trigger tasks_tell_offers_closed
  after update of status on public.tasks
  for each row
  when (old.status = 'OPEN' and new.status = 'CANCELLED')
  execute function private.tell_offers_task_closed();
