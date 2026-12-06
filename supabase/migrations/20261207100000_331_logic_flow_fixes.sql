-- 331: task flow logic (plan 1.36, owner 6 Dec 2026: "I want my app to be logically correct").
--
--   1. A hire can move the task's date (216). When that hire ends (the worker leaves, or it was never paid) the
--      customer's own date now comes back; before, the departed worker's date stayed on the post.
--   2. A no-date task: hours a worker promised ("Estimated time: 5 hours") become a real deadline when they
--      start. Until now only the screen counted, from the post's made-up length, and the server never knew.
--   3. "Give more time": the customer can move a hired task's date later (set_task_due). An OVERDUE task goes
--      back to in progress. The 329 notice already told people to do it, but there was no way.
--   4. A task with no date that started 3 days ago and has nothing sent can be reported by the customer.
--      Until now their only way out was to cancel and pay the silent worker the 5% fine.
--   5. Paid, but the worker never starts: both are told once (the date passed, or 2 days with no date).
--   6. Auto-hire never takes an offer that asks for a later date than the customer's.
--   7. The 24 hours to pay restart when the worker's UPI or bank turns active: the customer could not pay before.
--   8. Workers told "your offer is closed" are told when the task opens again, since their offer counts again.
--   9. A report decided as a refund no longer also sends "Task cancelled" to both people.
--
--  10. The customer changes an open post's date: workers with an offer for the old date are told.
--  11. An Emergency or urgent post whose time passed is not red and on top of the lists for ever.
--
-- Forward-only and additive: one new private table; every public function keeps its signature.

-- ---------------------------------------------------------------- 1 and 2: the customer's own date

create table if not exists private.task_due_before_hire (
  task_id       uuid primary key references public.tasks(id) on delete cascade,
  due_at        timestamptz,
  due_lapsed_at timestamptz
);
alter table private.task_due_before_hire enable row level security;
revoke all on private.task_due_before_hire from public, anon, authenticated;

create or replace function private.bid_due_on_accept()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.task_due_before_hire (task_id, due_at, due_lapsed_at)
  select t.id, t.due_at, t.due_lapsed_at
    from public.tasks t
   where t.id = new.task_id and t.hunt_window is null and t.due_at is distinct from new.proposed_due_at
  on conflict (task_id) do nothing;

  update public.tasks
     set due_at = new.proposed_due_at, due_lapsed_at = null
   where id = new.task_id
     and hunt_window is null
     and due_at is distinct from new.proposed_due_at;
  return new;
end;
$$;
revoke all on function private.bid_due_on_accept() from public, anon, authenticated;

create or replace function private.task_due_back_on_reopen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old private.task_due_before_hire;
begin
  delete from private.task_due_before_hire where task_id = new.id returning * into v_old;
  if v_old.task_id is not null then
    new.due_at := v_old.due_at;
    new.due_lapsed_at := v_old.due_lapsed_at;
  end if;
  return new;
end;
$$;
revoke all on function private.task_due_back_on_reopen() from public, anon, authenticated;

drop trigger if exists tasks_due_back_on_reopen on public.tasks;
create trigger tasks_due_back_on_reopen
  before update of status on public.tasks
  for each row
  when (new.status = 'OPEN' and old.status is distinct from 'OPEN')
  execute function private.task_due_back_on_reopen();

-- The hours a worker promised, counted from the moment they start (lib/offerTiming.ts writes the line).
create or replace function private.task_due_from_hours()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hours integer;
begin
  select (regexp_match(b.message, '(?:^|\n)Estimated time: ([0-9]{1,3}) hours?(?:\n|$)'))[1]::integer
    into v_hours
    from public.bids b
   where b.id = new.locked_bid_id;
  if v_hours between 1 and 168 then
    insert into private.task_due_before_hire (task_id, due_at, due_lapsed_at)
    values (new.id, null, new.due_lapsed_at)
    on conflict (task_id) do nothing;
    new.due_at := now() + make_interval(hours => v_hours);
    new.due_lapsed_at := null;
  end if;
  return new;
end;
$$;
revoke all on function private.task_due_from_hours() from public, anon, authenticated;

drop trigger if exists tasks_due_from_hours on public.tasks;
create trigger tasks_due_from_hours
  before update of status on public.tasks
  for each row
  when (new.status = 'TASK_STARTED' and old.status = 'LOCKED' and new.due_at is null and new.hunt_window is null)
  execute function private.task_due_from_hours();

-- ---------------------------------------------------------------- 3: give more time

create or replace function public.set_task_due(p_task_id uuid, p_due_at timestamptz)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me   uuid := auth.uid();
  v_crew uuid;
  v_task public.tasks;
begin
  if v_me is null then
    raise exception 'Not signed in' using errcode = 'P0001';
  end if;
  if p_due_at is not null
     and (p_due_at < now() - interval '5 minutes' or p_due_at > now() + interval '3 years') then
    raise exception 'Pick a date from now on, within 3 years' using errcode = 'P0001';
  end if;

  -- 331: a hired task. Only later than the agreed date, only this task (a crew's other workers keep theirs).
  select * into v_task from public.tasks t
   where t.id = p_task_id and t.poster_id = v_me and t.hunt_window is null
     and t.status in ('LOCKED', 'TASK_STARTED', 'OVERDUE', 'REVISION_REQUESTED')
   for update;
  if found then
    if v_task.due_at is null then
      raise exception 'This task has no fixed date, so there is nothing to move' using errcode = 'P0001';
    end if;
    if p_due_at is null or p_due_at <= now() or p_due_at <= v_task.due_at then
      raise exception 'You can only give more time: pick a date after the agreed one' using errcode = 'P0001';
    end if;
    -- The customer chose this date, so it stays if the hire ends.
    delete from private.task_due_before_hire where task_id = p_task_id;
    update public.tasks
       set due_at = p_due_at, due_lapsed_at = null,
           status = case when status = 'OVERDUE' then 'TASK_STARTED'::public.task_status else status end
     where id = p_task_id;
    perform private.notify(private.task_live_worker(p_task_id), 'more_time',
      private.who(v_me, 'The customer') || ' gave you more time',
      private.label(v_task.title) || ' is now due ' || to_char(p_due_at at time zone 'Asia/Kolkata', 'FMDD Mon, FMHH12:MI am') || '.',
      p_task_id);
    return p_due_at;
  end if;

  select t.crew_id into v_crew
    from public.tasks t
   where t.id = p_task_id and t.poster_id = v_me and t.status = 'OPEN' and t.hunt_window is null;
  if not found then
    raise exception 'This task can no longer be changed' using errcode = 'P0001';
  end if;

  update public.tasks
     set due_at = p_due_at, due_lapsed_at = null
   where poster_id = v_me
     and status = 'OPEN'
     and hunt_window is null
     and (id = p_task_id or (v_crew is not null and crew_id = v_crew));

  -- 331: an offer was made for the old date, and being hired now means the new one: say so.
  perform private.notify(x.worker_id, 'date_changed',
            private.who(v_me, 'The customer') || ' changed the date',
            private.label(x.title) || case when p_due_at is null then ' has no fixed date now.'
              else ' is now due ' || to_char(p_due_at at time zone 'Asia/Kolkata', 'FMDD Mon, FMHH12:MI am') || '.' end
              || ' Check that your offer still works for you.', x.task_id)
     from (select distinct on (b.worker_id) b.worker_id, b.task_id, t.title
             from public.bids b join public.tasks t on t.id = b.task_id
            where t.poster_id = v_me and t.status = 'OPEN' and t.hunt_window is null and b.worker_id <> v_me
              and (t.id = p_task_id or (v_crew is not null and t.crew_id = v_crew))
              and b.proposed_due_at is null
            order by b.worker_id, b.created_at) x;

  return p_due_at;
end;
$$;

-- ---------------------------------------------------------------- 4: report a started task that has no date

create or replace function public.open_dispute(p_task_id uuid, p_reason text default null)
returns public.tasks
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_me     uuid := auth.uid();
  v_task   public.tasks;
  v_worker uuid;
  v_reason text := left(nullif(btrim(coalesce(p_reason, '')), ''), 1000);
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;

  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then
    raise exception 'Task not found';
  end if;

  select a.worker_id into v_worker
  from public.assignments a
  where a.task_id = p_task_id and a.status in ('started', 'released')
  order by a.created_at desc
  limit 1;

  if v_me <> v_task.poster_id and (v_worker is null or v_me <> v_worker) then
    raise exception 'You were not part of this task';
  end if;
  if v_task.status in ('COMPLETED', 'AUTO_COMPLETED', 'CANCELLED') then
    raise exception 'This task is already closed';
  end if;
  if v_task.status = 'DISPUTED' then
    raise exception 'A dispute is already open on this task';
  end if;
  -- An OVERDUE job stays open to the poster: the helper missed the deadline, so cancelling would cost the poster
  -- the 5% fine for the helper's lateness. Staff decide. (A job just started, with no proof yet, is the poster's to cancel.)
  if v_task.status not in ('WORK_DONE', 'REVISION_REQUESTED', 'OVERDUE')
     and (v_task.status <> 'TASK_STARTED'
          -- 331: with no date a started task never turns OVERDUE, so after 3 silent days the poster may report it too.
          or (v_me = v_task.poster_id
              and not (v_task.due_at is null and coalesce(v_task.started_at, now()) < now() - interval '3 days'))) then
    raise exception 'The work has not been sent yet, so there is nothing to report. To stop this job, cancel it instead.';
  end if;

  update public.tasks set status = 'DISPUTED' where id = p_task_id
  returning * into v_task;

  insert into public.task_disputes (task_id, opened_by, reason)
  values (p_task_id, v_me, coalesce(v_reason, 'No reason given'));

  return v_task;
end;
$function$;

-- ---------------------------------------------------------------- 5: paid but never started

create or replace function public.run_task_reminders()
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  r        record;
  v_review integer := 0;
  v_due    integer := 0;
  v_passed integer := 0;
  v_idle   integer := 0;
begin
  perform private.assert_service_caller();

  -- One run at a time; a second caller simply does nothing.
  if not pg_try_advisory_xact_lock(hashtextextended('run_task_reminders', 0)) then
    return jsonb_build_object('review_reminders', 0, 'due_reminders', 0, 'date_passed', 0, 'skipped', true);
  end if;

  -- Poster: finished work, approved for them within 24 hours if they do nothing.
  for r in
    select t.id, t.poster_id, t.title
      from public.tasks t
     where t.status = 'WORK_DONE'
       and t.funded_at is not null
       and t.auto_complete_at is not null
       and t.auto_complete_at > now()
       and t.auto_complete_at <= now() + interval '24 hours'
       and not exists (select 1 from public.notifications n
                        where n.task_id = t.id and n.user_id = t.poster_id and n.kind = 'review_reminder'
                          -- 290: once per delivery, so work sent again after changes gets its own warning.
                          and n.created_at >= coalesce(t.work_done_at, t.created_at))
     order by t.auto_complete_at
     limit 500
  loop
    perform private.notify(
      r.poster_id, 'review_reminder',
      'Work is waiting for your approval',
      private.label(r.title) || ': approve it or report a problem. If you do nothing, it is approved for you within 24 hours.',
      r.id);
    v_review := v_review + 1;
  end loop;

  -- Worker: a started job that falls due within the hour.
  for r in
    select t.id, t.title, a.worker_id
      from public.tasks t
      join public.assignments a on a.task_id = t.id and a.status = 'started'
     where t.status = 'TASK_STARTED'
       and t.due_at is not null
       and t.due_at > now()
       and t.due_at <= now() + interval '1 hour'
       and not exists (select 1 from public.notifications n
                        where n.task_id = t.id and n.user_id = a.worker_id and n.kind = 'due_reminder'
                          -- 331: once per date, so a task given more time gets its own reminder.
                          and n.created_at >= t.due_at - interval '61 minutes')
     order by t.due_at
     limit 500
  loop
    perform private.notify(
      r.worker_id, 'due_reminder',
      'Due within the hour',
      'Send ' || private.label(r.title) || ' before the deadline.',
      r.id);
    v_due := v_due + 1;
  end loop;

  -- 331: paid, but the worker never started: the date passed, or 2 days with no date. Told once per payment;
  -- payments older than a week are left out, so the first run does not message about old tasks.
  for r in
    select t.id, t.poster_id, t.title, a.worker_id
      from public.tasks t
      join public.assignments a on a.task_id = t.id and a.bid_id = t.locked_bid_id and a.status = 'assigned'
     where t.status = 'LOCKED'
       and t.funded_at is not null
       and t.hunt_window is null
       and (t.due_at < now() or (t.due_at is null and t.funded_at < now() - interval '2 days'))
       and greatest(t.funded_at, coalesce(t.due_at, t.funded_at)) > now() - interval '7 days'
       and not exists (select 1 from public.notifications n
                        where n.task_id = t.id and n.user_id = t.poster_id and n.kind = 'not_started'
                          and n.created_at >= greatest(t.funded_at, coalesce(t.due_at, t.funded_at)))
     order by t.funded_at
     limit 500
  loop
    perform private.notify(
      r.poster_id, 'not_started',
      private.who(r.worker_id, 'Your worker') || ' has not started yet',
      private.label(r.title) || ': message them, or cancel and get all your money back.',
      r.id);
    perform private.notify(
      r.worker_id, 'not_started',
      'You have not started yet',
      private.label(r.title) || ' is paid and waiting. Start it now, or tell the customer you cannot do it.',
      r.id);
    v_idle := v_idle + 1;
  end loop;

  -- Poster (plan 1.19 J, owner 25 Nov): an open post whose date passed with nobody picked switches
  -- to no fixed date and stays open. The old date is kept in due_lapsed_at (the poster's banner).
  -- A crew switches together and its poster is told once. Told only when the date passed in the
  -- last 3 days, so the first run does not message about old posts. A City Hunt's time is fixed,
  -- so it is left out.
  for r in
    select distinct on (coalesce(t.crew_id, t.id)) t.id, t.poster_id, t.title, t.crew_id, t.due_at
      from public.tasks t
     where t.status = 'OPEN'
       and t.hunt_window is null
       and t.due_at is not null
       and t.due_at < now()
     order by coalesce(t.crew_id, t.id), t.due_at
     limit 500
  loop
    update public.tasks
       set due_lapsed_at = due_at, due_at = null,
           -- 331: "needs help now" is no longer true once its time has passed.
           flag = case when flag in ('emergency', 'urgent') then 'none' else flag end
     where status = 'OPEN'
       and hunt_window is null
       and due_at is not null
       and due_at < now()
       and (id = r.id or (r.crew_id is not null and crew_id = r.crew_id));
    -- Someone was picked, or a new date set, since the select: nothing switched, so say nothing.
    if not found then
      continue;
    end if;
    if r.due_at > now() - interval '3 days'
       and not exists (select 1 from public.profiles p where p.id = r.poster_id and p.deleted_at is not null) then
      perform private.notify(
        r.poster_id, 'date_passed',
        'Your date passed: the task is still open',
        private.label(r.title) || ' now has no fixed date. Workers can still offer and tell you when they can finish. Set a new date if you need it by a certain day.',
        r.id);
    end if;
    v_passed := v_passed + 1;
  end loop;

  return jsonb_build_object('review_reminders', v_review, 'due_reminders', v_due, 'date_passed', v_passed, 'not_started', v_idle);
end;
$$;

-- ---------------------------------------------------------------- 6: auto-hire keeps the customer's date

create or replace function private.auto_accept_bid()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_task   public.tasks;
  v_fee    numeric;
  v_escrow bigint;
  v_mode   public.payout_mode;
  v_planb  boolean := private.plan_b_on();
begin
  select * into v_task from public.tasks where id = new.task_id for update;
  if not found
     or v_task.assignment_mode <> 'auto'
     or v_task.status <> 'OPEN'
     or new.price_minor is null
     or new.price_minor <= 0
     or new.price_minor > v_task.benchmark_minor
     -- 331: they ask for a later date than the poster's: the poster decides.
     or new.proposed_due_at > v_task.due_at
     or private.blocked_between(v_task.poster_id, new.worker_id)
     or exists (select 1 from public.user_suspensions s
                 where s.user_id = new.worker_id and s.lifted_at is null)
     or (v_planb and not private.payee_ready(new.worker_id)) then
    return new;
  end if;

  v_fee := private.setting_num('poster_service_fee_pct', 0.03);
  v_escrow := round(new.price_minor * (1 + v_fee));
  v_mode := coalesce(v_task.payout_mode, 'one_time');

  if v_escrow <= 0
     or (not v_planb and v_task.funded_at is not null and private.task_paid_in_minor(v_task.id) < v_escrow) then
    return new;
  end if;

  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, payout_mode)
  values (v_task.id, new.id, new.worker_id, v_escrow, v_mode)
  on conflict (task_id, worker_id) do update
    set escrow_minor = excluded.escrow_minor, status = 'assigned', created_at = now();

  update public.bids set is_locked = true where id = new.id;

  update public.tasks
     set status = 'LOCKED',
         locked_bid_id = new.id,
         locked_minor = new.price_minor,
         payout_mode = v_mode
   where id = v_task.id;

  if v_planb then
    perform private.plan_b_open_hold(v_task.id);
    perform private.notify(v_task.poster_id, 'auto_locked', 'Offer accepted: pay to start',
      private.who(new.worker_id, 'The worker') || ' will do ' || private.label(v_task.title)
        || '. Pay for this task so they can start. The money is held until you approve.', v_task.id);
    return new;
  end if;

  begin
    perform private.fund_task_from_wallet(v_task.id);
    perform private.notify(v_task.poster_id, 'auto_locked', 'Offer accepted automatically',
      private.who(new.worker_id, 'The worker') || ' will do ' || private.label(v_task.title)
        || '. Paid from your wallet, so they can start.', v_task.id);
  exception when others then
    perform private.notify(v_task.poster_id, 'auto_locked', 'Offer accepted: payment needed',
      private.who(new.worker_id, 'The worker') || ' is ready to do ' || private.label(v_task.title)
        || '. Add money to your wallet so they can start.', v_task.id);
  end;
  return new;
exception when others then
  return new;
end;
$$;

-- ---------------------------------------------------------------- 7: the time to pay starts when paying is possible

create or replace function private.plan_b_tell_waiting_posters(p_worker uuid)
returns void
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  r record;
begin
  if p_worker is null or not private.payee_ready(p_worker) then return; end if;
  for r in
    select h.id as hold_id, h.task_id, h.poster_id, t.title
      from public.task_holds h join public.tasks t on t.id = h.task_id
     where h.worker_id = p_worker and h.status = 'awaiting_payment'
       and (h.expires_at is null or h.expires_at > now())
       -- A hire paid by an invite round has nothing more to pay.
       and not exists (select 1 from public.task_funds f where f.hold_id = h.id)
  loop
    -- 331: the poster could not pay until now, so their full time to pay starts here.
    update public.task_holds
       set expires_at = greatest(expires_at, now() + make_interval(hours => private.setting_num('plan_b_unpaid_hours', 24)::int)),
           updated_at = now()
     where id = r.hold_id and status = 'awaiting_payment';
    perform private.notify(r.poster_id, 'payee_ready', 'Ready: pay to start',
      private.who(p_worker, 'Your worker') || ' added their UPI or bank for ' || private.label(r.title)
        || '. Pay now so they can start. The money is held until you approve.', r.task_id);
  end loop;
end;
$$;

-- ---------------------------------------------------------------- 8: told closed, then open again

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
       -- Only someone whose last word from us was "your offer is closed".
       and (select n.kind from public.notifications n
             where n.user_id = b.worker_id and n.task_id = new.id and n.kind in ('offer_not_picked', 'offer_open_again')
             order by n.created_at desc limit 1) = 'offer_not_picked'
  loop
    perform private.notify(v_bid.worker_id, 'offer_open_again', 'A task you offered on is open again',
      v_task || ': your offer counts again. Change it or take it back if your plans changed.', new.id);
  end loop;
  return new;
exception when others then
  -- Wording must never block a task from opening again.
  return new;
end;
$$;
revoke all on function private.tell_offers_open_again() from public, anon, authenticated;

drop trigger if exists tasks_tell_offers_open_again on public.tasks;
create trigger tasks_tell_offers_open_again
  after update of status on public.tasks
  for each row
  when (new.status = 'OPEN' and old.status is distinct from 'OPEN')
  execute function private.tell_offers_open_again();

-- ---------------------------------------------------------------- 9: one notice for a decided report

create or replace function private.on_task_changed()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_worker uuid;
  v_live   uuid;
  v_closer uuid;
  v_task   text;
  v_cust   text;
begin
  if coalesce(current_setting('taskdrop.hunt_accept', true), '') <> '' then return new; end if;
  -- Set here, not in DECLARE: an error there would not be caught by the handler
  -- below, and wording must never block a task from changing state.
  v_task := private.label(new.title);
  v_cust := private.who(new.poster_id, 'The customer');

  if new.status = 'LOCKED' and old.status is distinct from 'LOCKED' then
    select b.worker_id into v_worker from public.bids b where b.id = new.locked_bid_id;
    perform private.notify(v_worker, 'picked', v_cust || ' picked you',
      'For ' || v_task || '. You can start once they have paid.', new.id);
  end if;

  -- 290: the one notice the worker gets for a payment (plan_b_mark_paid no longer sends its own).
  if new.funded_at is not null and old.funded_at is null then
    perform private.notify(private.task_live_worker(new.id), 'funded', v_cust || ' has paid. You can start',
      v_task || ': the payment is held safely until the work is approved.', new.id);
  end if;

  if new.status is distinct from old.status then
    -- W2: notices to the worker go only to a live one. The poster's lines name the live worker,
    -- or the one who just left.
    v_live := private.task_live_worker(new.id);
    v_worker := coalesce(v_live, private.task_worker(new.id));
    -- A task closing tells the worker it had at that moment (their assignment may already be
    -- 'refunded'), and no one if it was already back to OPEN.
    v_closer := coalesce(v_live, case when old.status <> 'OPEN' then private.task_worker(new.id) end);
    case new.status
      when 'TASK_STARTED' then
        -- 331: an OVERDUE task given more time is in progress again; nobody started anything.
        if old.status = 'LOCKED' then
          perform private.notify(new.poster_id, 'started',
            private.who(v_worker, 'Your worker') || ' started your task',
            v_task || ' is now in progress.', new.id);
        end if;
      when 'WORK_DONE' then
        perform private.notify(new.poster_id, 'submitted',
          private.who(v_worker, 'Your worker') || ' sent in the work',
          'For ' || v_task || '. Approve it to pay them, or ask for changes.', new.id);
      when 'REVISION_REQUESTED' then
        perform private.notify(v_live, 'revision', v_cust || ' asked for changes',
          'On ' || v_task || '. Open it to see what to fix, then send it again.', new.id);
      when 'COMPLETED', 'AUTO_COMPLETED' then
        if old.status = 'DISPUTED' then
          -- 256 (B2): TaskDrop decided it, not the poster; the decision sends its own notice to both.
          null;
        elsif new.status = 'AUTO_COMPLETED' then
          perform private.notify(v_live, 'released', 'Your work was approved',
            v_task || ': approved automatically. '
              || case when private.plan_b_on() then 'Your money is being sent to your bank or UPI.'
                      else 'Your earnings will show in your wallet soon.' end, new.id);
          -- 290: the poster did nothing for 3 days; tell them it was approved for them.
          perform private.notify(new.poster_id, 'auto_completed', 'Approved for you after 3 days',
            v_task || ': you did not approve or report a problem in time, so it was approved and '
              || private.who(v_worker, 'your worker') || ' is being paid.', new.id);
        else
          perform private.notify(v_live, 'released', v_cust || ' approved your work',
            v_task || ': ' || case when private.plan_b_on() then 'your money is being sent to your bank or UPI.'
                                  else 'your earnings will show in your wallet soon.' end, new.id);
        end if;
      when 'CANCELLED' then
        -- Whoever did not cancel it is the one who needs telling; both hear it,
        -- which is harmless for the person who pressed the button.
        -- 331: a report TaskDrop decided as a refund sends its own notice to both.
        if old.status = 'DISPUTED' then return new; end if;
        perform private.notify(v_closer, 'cancelled', 'Task cancelled',
          v_task || ' was cancelled. You can offer on other tasks.', new.id);
        perform private.notify(new.poster_id, 'cancelled', 'Task cancelled',
          v_task || ' was cancelled.', new.id);
      when 'DISPUTED' then
        perform private.notify(v_closer, 'dispute', 'A problem was reported',
          'On ' || v_task || '. Our team is looking into it and will update you here.', new.id);
        perform private.notify(new.poster_id, 'dispute', 'A problem was reported',
          'On ' || v_task || '. Our team is looking into it and will update you here.', new.id);
      when 'OPEN' then
        -- 290: a hire that was never paid and ended now because the poster dropped it, or because it waited too
        -- long (the timed job, no signed-in caller), is not "the worker left": those paths send their own notice.
        -- Their hold turns 'expired' in this transaction. A worker walking away from an unpaid hire is still told.
        if old.status in ('LOCKED', 'TASK_STARTED', 'OVERDUE')
           and not ((auth.uid() is null or auth.uid() = new.poster_id)
                    and exists (select 1 from public.task_holds h
                                 where h.task_id = new.id and h.status = 'expired' and h.updated_at = now())) then
          perform private.notify(new.poster_id, 'reopened',
            private.who(private.task_worker(new.id), 'Your worker') || ' left your task',
            v_task || ' is open again, so new offers can come in.', new.id);
        end if;
      else
        null;
    end case;
  end if;
  return new;
exception when others then
  return new;
end;
$$;

-- ---------------------------------------------------------------- the late notice names free ways out

create or replace function public.run_overdue_tasks()
returns integer
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $function$
declare
  v_n integer := 0;
  v_row record;
begin
  perform private.assert_service_caller();
  for v_row in
    update public.tasks
       set status = 'OVERDUE'
     where status = 'TASK_STARTED'
       and due_at is not null
       and due_at < now()
    returning id, poster_id, title
  loop
    v_n := v_n + 1;
    begin
      perform private.notify(v_row.poster_id, 'task_overdue',
        'Date passed: "' || left(v_row.title, 60) || '"',
        'The agreed date has passed and the work is not sent yet. Message the worker, give more time, or report a problem.',
        v_row.id);
      perform private.notify(a.worker_id, 'task_overdue',
        'You are late: "' || left(v_row.title, 60) || '"',
        'The agreed date has passed. Send the work, or message the customer about more time.',
        v_row.id)
        from public.assignments a
       where a.task_id = v_row.id and a.status in ('assigned', 'started');
    exception when others then
      raise warning 'run_overdue_tasks: could not notify for task %: %', v_row.id, sqlerrm;
    end;
  end loop;
  return v_n;
end;
$function$;

-- ---------------------------------------------------------------- push groups for the new kinds

create or replace function private.notification_push_group(p_kind text)
returns text
language sql
immutable
set search_path to 'pg_temp'
as $fn$
  select case
    when p_kind in ('quote', 'invite_accepted', 'invite_declined', 'invite_ended', 'invites_ended', 'invites_expired',
                    'invite_lost', 'hunt_find', 'hunt_ask', 'hunt_accepted', 'hunt_declined', 'hunt_closed',
                    'offer_declined', 'offer_not_picked', 'offer_open_again') then 'offers'
    when p_kind in ('message', 'question') then 'messages'
    when p_kind in ('started', 'submitted', 'revision', 'cancelled', 'reopened', 'auto_completed', 'hire_dropped',
                    'repeat_posted', 'task_shared', 'promotion_started', 'promotion_live', 'promotion_paused',
                    'promotion_ended', 'admin_promo_stopped', 'due_reminder', 'review_reminder', 'task_overdue',
                    'more_time', 'not_started', 'date_changed') then 'updates'
    when p_kind in ('feedback', 'referral') then 'tips'
    when p_kind = 'task_alert' then 'task_alerts'
    else null
  end;
$fn$;
