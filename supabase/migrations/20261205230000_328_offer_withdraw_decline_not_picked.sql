-- 328 -- task 1.31 owner call (3), approved 5 Dec from the "Four owner calls" mockups: withdraw an offer, decline an
-- offer, and a "not picked" notice.
--
-- 1. A worker can take back their own offer while the task is still open and nobody is hired from it
--    (public.withdraw_offer). Migration 161 made an offer impossible to take back; this is the one way back, through
--    an owner function, so bids_keep_sent still refuses a direct delete through the data API. The offer row is
--    removed, so every list, count and hire path forgets it with no change of its own. The worker may send a new
--    offer later (the usual offer limits apply to it).
-- 2. A customer can decline an offer on their open task (public.decline_offer). The offer row is removed, the
--    decline is kept in public.offer_declines, and that worker cannot offer on the same task again
--    (bids_refuse_declined). The worker gets one notice; no reason is given.
-- 3. When a task is hired (OPEN to any status but CANCELLED), every worker whose offer was not picked gets one notice
--    (once per task, so a task that reopens after a walk-off and is hired again does not tell them twice). The
--    hired worker and anyone once hired on the task (walk-off rule W2) are left out. Closing the task already tells
--    them (migration 327).
--
-- Money guard: an offer that a Plan B invite points at (task_invites.bid_id, any status) is never removed: deleting
-- it would cascade away the invite and its money history. Same for an offer a job (assignments) or the task's locked
-- offer points at.
--
-- Adds only (one table, three functions for the app, two trigger functions, two triggers, one replaced kinds-to-groups
-- function with two kinds added). Undo: supabase/undo/328_offer_withdraw_decline_not_picked.down.sql.

-- ------------------------------------------------------------------ declines --

create table if not exists public.offer_declines (
  task_id     uuid not null references public.tasks(id) on delete cascade,
  worker_id   uuid not null references auth.users(id) on delete cascade,
  declined_at timestamptz not null default now(),
  primary key (task_id, worker_id)
);
create index if not exists offer_declines_worker_idx on public.offer_declines (worker_id);
alter table public.offer_declines enable row level security;
-- The worker reads their own declines (the "can I offer on this?" check); the customer reads the ones on their tasks.
drop policy if exists offer_declines_read on public.offer_declines;
create policy offer_declines_read on public.offer_declines for select to authenticated
  using (worker_id = (select auth.uid())
         or exists (select 1 from public.tasks t where t.id = task_id and t.poster_id = (select auth.uid())));
revoke all on public.offer_declines from public, anon, authenticated;
grant select on public.offer_declines to authenticated;

-- An offer this function may remove: unlocked, on an open task, nobody hired from it, no invite and no job on it.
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
  if exists (select 1 from public.task_invites i where i.bid_id = p_bid.id) then
    return 'This offer is part of a hire, so it cannot be removed.';
  end if;
  return null;
end;
$$;
revoke all on function private.offer_removable(public.bids, public.tasks) from public, anon, authenticated;

-- ------------------------------------------------------------------ withdraw --

create or replace function public.withdraw_offer(p_task_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me   uuid := auth.uid();
  v_task public.tasks;
  v_bid  public.bids;
  v_why  text;
begin
  if v_me is null then raise exception 'Sign in first' using errcode = 'P0001'; end if;
  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then raise exception 'That task no longer exists' using errcode = 'P0001'; end if;
  select * into v_bid from public.bids where task_id = p_task_id and worker_id = v_me for update;
  if not found then raise exception 'You have no offer on this task.' using errcode = 'P0001'; end if;
  v_why := private.offer_removable(v_bid, v_task);
  if v_why is not null then raise exception '%', v_why using errcode = 'P0001'; end if;
  delete from public.bids where id = v_bid.id;
end;
$$;
revoke all on function public.withdraw_offer(uuid) from public, anon;
grant execute on function public.withdraw_offer(uuid) to authenticated;

-- ------------------------------------------------------------------ decline --

create or replace function public.decline_offer(p_bid_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me   uuid := auth.uid();
  v_bid  public.bids;
  v_task public.tasks;
  v_why  text;
begin
  if v_me is null then raise exception 'Sign in first' using errcode = 'P0001'; end if;
  select * into v_bid from public.bids where id = p_bid_id;
  if not found then raise exception 'That offer is no longer there.' using errcode = 'P0001'; end if;
  select * into v_task from public.tasks where id = v_bid.task_id for update;
  if not found or v_task.poster_id is distinct from v_me then
    raise exception 'Only the customer can decline an offer on this task.' using errcode = 'P0001';
  end if;
  select * into v_bid from public.bids where id = p_bid_id for update;
  if not found then raise exception 'That offer is no longer there.' using errcode = 'P0001'; end if;
  v_why := private.offer_removable(v_bid, v_task);
  if v_why is not null then raise exception '%', v_why using errcode = 'P0001'; end if;

  insert into public.offer_declines (task_id, worker_id) values (v_task.id, v_bid.worker_id)
  on conflict (task_id, worker_id) do update set declined_at = now();
  delete from public.bids where id = v_bid.id;
  perform private.notify(v_bid.worker_id, 'offer_declined',
    private.who(v_me, 'The customer') || ' did not pick your offer',
    private.label(v_task.title) || ' · your ' || private.rupees(v_bid.price_minor)
      || ' offer is closed. You can offer on other tasks.', v_task.id);
end;
$$;
revoke all on function public.decline_offer(uuid) from public, anon;
grant execute on function public.decline_offer(uuid) to authenticated;

-- A declined worker cannot offer on the same task again. Runs for everyone, owner functions included.
create or replace function private.bids_refuse_declined()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from public.offer_declines d where d.task_id = new.task_id and d.worker_id = new.worker_id) then
    raise exception 'The customer passed on your offer for this task. You can offer on other tasks.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function private.bids_refuse_declined() from public, anon, authenticated;

drop trigger if exists bids_refuse_declined on public.bids;
create trigger bids_refuse_declined
  before insert on public.bids
  for each row execute function private.bids_refuse_declined();

-- ------------------------------------------------------------------ not picked --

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
  for v_bid in
    select b.worker_id, b.price_minor from public.bids b
     where b.task_id = new.id and not b.is_locked and b.worker_id <> new.poster_id
       and (new.locked_bid_id is null or b.id <> new.locked_bid_id)
       -- Anyone once hired on it (the hire, or a walk-off) is not "not picked" (W2).
       and not exists (select 1 from public.assignments a where a.task_id = new.id and a.worker_id = b.worker_id)
       -- Once per task: a task that reopens after a walk-off and is hired again does not tell them twice.
       and not exists (select 1 from public.notifications n
                        where n.user_id = b.worker_id and n.task_id = new.id and n.kind = 'offer_not_picked')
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
revoke all on function private.tell_offers_not_picked() from public, anon, authenticated;

drop trigger if exists tasks_tell_offers_not_picked on public.tasks;
create trigger tasks_tell_offers_not_picked
  after update of status on public.tasks
  for each row
  when (old.status = 'OPEN' and new.status not in ('OPEN', 'CANCELLED'))
  execute function private.tell_offers_not_picked();

-- ------------------------------------------------------------------ kinds to groups --
-- Migration 322's body with the two new kinds in the offers group.

create or replace function private.notification_push_group(p_kind text)
returns text
language sql
immutable
set search_path to 'pg_temp'
as $fn$
  select case
    when p_kind in ('quote', 'invite_accepted', 'invite_declined', 'invite_ended', 'invites_ended', 'invites_expired',
                    'invite_lost', 'hunt_find', 'hunt_ask', 'hunt_accepted', 'hunt_declined', 'hunt_closed',
                    'offer_declined', 'offer_not_picked') then 'offers'
    when p_kind in ('message', 'question') then 'messages'
    when p_kind in ('started', 'submitted', 'revision', 'cancelled', 'reopened', 'auto_completed', 'hire_dropped',
                    'repeat_posted', 'task_shared', 'promotion_started', 'promotion_live', 'promotion_paused',
                    'promotion_ended', 'admin_promo_stopped', 'due_reminder', 'review_reminder') then 'updates'
    when p_kind in ('feedback', 'referral') then 'tips'
    when p_kind = 'task_alert' then 'task_alerts'
    else null
  end;
$fn$;
revoke all on function private.notification_push_group(text) from public, anon, authenticated;
