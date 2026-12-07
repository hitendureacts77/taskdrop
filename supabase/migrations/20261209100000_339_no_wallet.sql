-- 339: no wallet (owner, 7 Dec 2026, plan 1.40 C). Pay per task is the only money flow.
--
-- Stops for good: top-ups, paying from a balance, clearing days, withdrawals and RazorpayX payouts.
-- DELETES NO ROWS and drops no table and no function (AGENTS.md rule 2: migrations only add): the old test data is cleared separately, after the owner's yes
-- (docs/design/no-wallet/clear-old-wallet-data.sql).
--
-- Kept on purpose:
--   * cancel_task, confirm_release, auto_complete_due, admin_resolve_dispute, admin_cancel_task_with_refund and the
--     refund trigger on cancellations_log still know a task with no hold. They look at the task, not at the flow, so
--     no new task can get there, and a task paid before pay per task can still be closed by them.
--   * fund_task_from_payment, escrow_refund_due and the refund claim functions: an old Payment Link has no expiry, so
--     one paid late must still be booked or sent back. Promotion refunds use the claim functions too.
--   * Read-only admin totals (admin_payout_queue, admin_payout_totals, admin_wallet_totals, admin_money_position,
--     admin_people_with_money) and reconcile: the admin still calls some of them.
--   * tasks.wallet_refunded_at: pay per task marks its refunds there (327). Only the name is old.

-- ---------------------------------------------------------------- 1: pay per task, always

insert into public.settings (key, value) values ('money_flow', to_jsonb('plan_b'::text))
on conflict (key) do update set value = excluded.value where public.settings.value is distinct from excluded.value;

alter table public.settings drop constraint if exists settings_money_flow_plan_b;
alter table public.settings add constraint settings_money_flow_plan_b
  check (key <> 'money_flow' or value = to_jsonb('plan_b'::text));

-- Functions from 195 to 338 still ask this. It no longer depends on a setting that could be missing.
create or replace function private.plan_b_on()
returns boolean
language sql
immutable
set search_path to ''
as $$
  select true;
$$;

-- ---------------------------------------------------------------- 2: hiring opens a hold, nothing else

-- From 337, without the wallet ending.
create or replace function public.lock_bid(
  p_bid_id uuid,
  p_payout_mode payout_mode,
  p_expected_price_minor bigint,
  p_check_due boolean,
  p_expected_due_at timestamptz
)
returns public.tasks
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_bid    public.bids;
  v_task   public.tasks;
  v_fee    numeric;
  v_escrow bigint;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into v_bid from public.bids where id = p_bid_id;
  if not found then raise exception 'Quote not found'; end if;

  select * into v_task from public.tasks where id = v_bid.task_id for update;
  if v_task.poster_id <> auth.uid() then raise exception 'Only the poster can lock a quote'; end if;
  if v_task.status <> 'OPEN' then raise exception 'This task is no longer open'; end if;

  -- B53: hold the offer still and read its price again, so an edit cannot slip in between.
  select * into v_bid from public.bids where id = p_bid_id for update;
  if not found then raise exception 'Quote not found'; end if;

  if v_bid.price_minor is null or v_bid.price_minor <= 0 then
    raise exception 'That quote has no valid price';
  end if;
  if p_expected_price_minor is not null and v_bid.price_minor <> p_expected_price_minor then
    raise exception 'The offer changed. Please review the new price.';
  end if;
  -- 227: the same for the finish date (read under the same row lock).
  if coalesce(p_check_due, false)
     and date_trunc('second', v_bid.proposed_due_at) is distinct from date_trunc('second', p_expected_due_at) then
    raise exception 'The helper changed their finish time. Please look again.';
  end if;

  -- B61: no hiring across a block, and no hiring a suspended person.
  if private.blocked_between(v_task.poster_id, v_bid.worker_id) then
    raise exception 'You cannot hire this person.';
  end if;
  if exists (select 1 from public.user_suspensions s
              where s.user_id = v_bid.worker_id and s.lifted_at is null) then
    raise exception 'This worker cannot be hired right now.';
  end if;

  -- 337: a Hunt hires only through hunt_accept_find, so a payment always belongs to one find.
  if v_task.hunt_window is not null and coalesce(current_setting('taskdrop.hunt_accept', true), '') = '' then
    raise exception 'This is a Hunt: accept a find instead';
  end if;

  v_fee := private.setting_num('poster_service_fee_pct', 0.03);
  v_escrow := round(v_bid.price_minor * (1 + v_fee));
  if v_escrow <= 0 then raise exception 'That quote has no valid price'; end if;

  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, payout_mode)
  values (v_task.id, v_bid.id, v_bid.worker_id, v_escrow, p_payout_mode)
  on conflict (task_id, worker_id) do update
    set escrow_minor = excluded.escrow_minor, status = 'assigned', created_at = now();

  update public.bids set is_locked = true where id = v_bid.id;

  update public.tasks
     set status = 'LOCKED',
         locked_bid_id = v_bid.id,
         locked_minor = v_bid.price_minor,
         payout_mode = p_payout_mode
   where id = v_task.id;

  -- 195: opens a hold; the poster pays for this task at the payment company next.
  perform private.plan_b_open_hold(v_task.id);
  select * into v_task from public.tasks where id = v_task.id;
  return v_task;
end $function$;

-- From 331, without the wallet ending.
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
     or not private.payee_ready(new.worker_id) then
    return new;
  end if;

  v_fee := private.setting_num('poster_service_fee_pct', 0.03);
  v_escrow := round(new.price_minor * (1 + v_fee));
  v_mode := coalesce(v_task.payout_mode, 'one_time');

  if v_escrow <= 0 then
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

  perform private.plan_b_open_hold(v_task.id);
  perform private.notify(v_task.poster_id, 'auto_locked', 'Offer accepted: pay to start',
    private.who(new.worker_id, 'The worker') || ' will do ' || private.label(v_task.title)
      || '. Pay for this task so they can start. The money is held until you approve.', v_task.id);
  return new;
exception when others then
  return new;
end;
$$;

-- From 337, without the wallet ending.
create or replace function public.hunt_accept_find(p_find uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me       uuid := auth.uid();
  v_task_id  uuid;
  v_task     public.tasks;
  v_find     public.hunt_finds;
  v_bid      uuid;
  v_hold     public.task_holds;
begin
  if v_me is null then
    raise exception 'Not signed in' using errcode = 'P0001';
  end if;
  select f.task_id into v_task_id from public.hunt_finds f where f.id = p_find;
  if v_task_id is null then
    raise exception 'That find is no longer available' using errcode = 'P0001';
  end if;

  -- Task first, then the find: the same order as sending, declining and asking.
  select * into v_task from public.tasks where id = v_task_id for update;
  select * into v_find from public.hunt_finds where id = p_find for update;

  if v_task.poster_id is distinct from v_me then
    raise exception 'Only the person who posted this Hunt can accept a find' using errcode = 'P0001';
  end if;
  if v_task.hunt_window is null then
    raise exception 'This task is not a Hunt' using errcode = 'P0001';
  end if;
  -- 337: accepted already and waiting for the payment. A second tap gets the same answer; if it is paid but the
  -- find did not open (hunt_paid), this opens it. Any other find has to wait for this hire to end.
  if v_task.status = 'LOCKED' and v_find.status = 'pending' then
    if not private.hunt_chosen(v_find) then
      raise exception 'You already accepted another find. Pay for it, or choose again first.' using errcode = 'P0001';
    end if;
    if v_task.funded_at is not null then
      perform private.hunt_open_paid(v_task.id);
    end if;
    select * into v_task from public.tasks where id = v_task.id;
    return jsonb_build_object('taskId', v_task.id, 'findId', p_find, 'status', v_task.status, 'paidMinor', v_task.funded_minor);
  end if;
  if v_task.status <> 'OPEN' then
    raise exception 'This Hunt is closed' using errcode = 'P0001';
  end if;
  if v_find.status <> 'pending' then
    raise exception 'That find was already answered' using errcode = 'P0001';
  end if;
  -- 337: a hire that ended unpaid gives a new day to accept, up to a week after the Hunt.
  if now() > least(greatest(v_task.hunt_until, private.hunt_hire_ended(v_task.id)) + interval '24 hours',
                   v_task.hunt_until + interval '7 days') then
    raise exception 'This Hunt has ended' using errcode = 'P0001';
  end if;
  if private.blocked_between(v_me, v_find.finder_id) then
    raise exception 'You cannot accept this find.' using errcode = 'P0001';
  end if;

  -- Lets exactly this bid past bids_hunt_finds_only, and keeps the normal job notifications quiet.
  perform set_config('taskdrop.hunt_accept', p_find::text, true);

  -- 337: pay per task. Accepting hires the finder; the customer pays next, and the payment opens the find
  -- (tasks_hunt_paid). Until then nothing is shown and the other finds stay as they are.
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes, message)
  values (v_task.id, v_find.finder_id, v_task.benchmark_minor,
          greatest(coalesce(v_task.time_limit_minutes, 60), 1), 'Hunt find')
  on conflict (task_id, worker_id) do update
    set price_minor = excluded.price_minor, time_limit_minutes = excluded.time_limit_minutes,
        message = excluded.message, proposed_due_at = null
  returning id into v_bid;
  perform public.lock_bid(v_bid, 'one_time'::public.payout_mode);

  v_hold := private.task_hold(v_task.id);
  if v_hold.status is distinct from 'awaiting_payment' or v_hold.worker_id is distinct from v_find.finder_id then
    raise exception 'Something went wrong. Please try again.' using errcode = 'P0001';
  end if;
  update public.hunt_finds set hold_id = v_hold.id where id = p_find;
  -- One notice: a finder with no UPI yet already got payee_needed from the hold.
  if private.payee_ready(v_find.finder_id) then
    perform private.notify(v_find.finder_id, 'hunt_accepted', 'Your find was accepted',
      'For ' || private.label(v_task.title) || '. The customer pays next. We tell you when it is paid.', v_task.id);
  end if;
  perform set_config('taskdrop.hunt_accept', '', true);

  select * into v_task from public.tasks where id = v_task.id;
  return jsonb_build_object('taskId', v_task.id, 'findId', p_find, 'status', v_task.status, 'paidMinor', v_task.funded_minor);
end;
$$;

-- ---------------------------------------------------------------- 3: the clearing sweep stops

do $$
begin
  if exists (select 1 from cron.job where jobname = 'settle-cleared-often') then
    perform cron.unschedule('settle-cleared-often');
  end if;
end $$;
-- Its line in the job list stays (no rows are deleted here) but may never again count as late.
update private.cron_jobs set max_gap = interval '100 years' where job = 'settle-cleared-often';

-- From 322, without settle-cleared-often.
create or replace function private.cron_dispatch(p_job text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
begin
  case p_job
    when 'job-watchdog' then
      return private.run_job_watchdog();
    when 'housekeeping' then
      return public.run_housekeeping();
    when 'outbox-prune' then
      return to_jsonb(public.outbox_prune());
    when 'user-sync-repair' then
      return public.user_sync_repair();
    when 'crm-rules' then
      return to_jsonb(public.run_crm_rules());
    when 'overdue-tasks' then
      return to_jsonb(public.run_overdue_tasks());
    when 'task-reminders' then
      return public.run_task_reminders();
    when 'sms-pumping-watch' then
      return public.run_sms_pumping_watch();
    when 'daily-digest' then
      return private.run_daily_digest();
    when 'public-snapshots' then
      return private.run_public_snapshots();
    when 'outbox-watchdog' then
      return public.run_outbox_watchdog();
    -- money sweeps (migration 202)
    when 'auto-complete-due' then
      return jsonb_build_object('completed', private.auto_complete_due());
    when 'settle-finished-campaigns' then
      return jsonb_build_object('settled', public.settle_finished_campaigns());
    -- chat window (migration 215)
    when 'chat-purge' then
      return private.purge_ended_chats(500);
    -- task alerts posted in quiet hours (migration 322)
    when 'task-alerts-morning' then
      return private.run_task_alerts_morning();
    when 'selftest-ok' then
      return jsonb_build_object('ok', true);
    when 'selftest-fail' then
      raise exception 'self-test failure on purpose: %', repeat('x', 400) using errcode = 'P0001';
    else
      raise exception 'cron job % has no case in private.cron_dispatch', p_job using errcode = '22023';
  end case;
end;
$fn$;

-- ---------------------------------------------------------------- 4: the wallet-only functions are switched off
-- The names stay (an older app, the old admin or CI's old-app check still names them) and nothing is behind them:
-- they refuse in plain words, or answer "nothing here" where an older app reads quietly. Who may call them is
-- unchanged, except the staff and server ones of the first block, which nobody may call now.

create or replace function public.cancel_withdrawal(p_payout_id uuid)
returns public.payouts language plpgsql set search_path to '' as $$
begin
  raise exception 'Withdrawals have closed. Each task is paid straight to your UPI or bank.';
end;
$$;
create or replace function public.pay_task_from_wallet(p_task_id uuid)
returns public.tasks language plpgsql set search_path to '' as $$
begin
  raise exception 'There is no wallet any more. Each task is paid straight to the worker’s UPI or bank.';
end;
$$;
create or replace function public.set_default_payout_destination(p_destination_id uuid)
returns public.payout_destinations language plpgsql set search_path to '' as $$
begin
  raise exception 'There is no wallet any more. Each task is paid straight to the worker’s UPI or bank.';
end;
$$;
create or replace function public.save_payout_profile(p_legal_name text, p_pan text)
returns public.payout_profiles language plpgsql set search_path to '' as $$
begin
  raise exception 'There is no wallet any more. Each task is paid straight to the worker’s UPI or bank.';
end;
$$;
create or replace function public.admin_mark_payout(p_payout_id uuid, p_status text, p_note text default null)
returns public.payouts language plpgsql set search_path to '' as $$
begin
  raise exception 'Withdrawals have closed. Each task is paid straight to your UPI or bank.';
end;
$$;
create or replace function public.admin_set_payout_method(p_method text)
returns text language plpgsql set search_path to '' as $$
begin
  raise exception 'Withdrawals have closed. Each task is paid straight to your UPI or bank.';
end;
$$;
create or replace function public.settle_payout(p_payout_id uuid, p_outcome text, p_reference text default null, p_note text default null)
returns public.payouts language plpgsql set search_path to '' as $$
begin
  raise exception 'Withdrawals have closed. Each task is paid straight to your UPI or bank.';
end;
$$;
create or replace function public.settle_my_cleared_earnings()
returns integer language sql set search_path to '' as $$
  select 0;
$$;
create or replace function public.settle_cleared_earnings()
returns integer language sql set search_path to '' as $$
  select 0;
$$;
create or replace function public.my_payout_profile()
returns table (legal_name text, pan_last4 text, updated_at timestamptz) language sql stable set search_path to '' as $$
  select null::text, null::text, null::timestamptz where false;
$$;
create or replace function private.fund_task_from_wallet(p_task_id uuid)
returns public.tasks language plpgsql set search_path to '' as $$
begin
  raise exception 'There is no wallet any more. Each task is paid straight to the worker’s UPI or bank.';
end;
$$;
create or replace function private.move_card_payment_to_wallet(p_task_id uuid)
returns bigint language plpgsql set search_path to '' as $$
begin
  raise exception 'There is no wallet any more. Each task is paid straight to the worker’s UPI or bank.';
end;
$$;
revoke all on function public.settle_payout(uuid, text, text, text), public.settle_cleared_earnings(),
  public.admin_mark_payout(uuid, text, text), public.admin_set_payout_method(text) from public, anon, authenticated, service_role;

create or replace function public.request_withdrawal(p_amount_minor bigint, p_destination text default null, p_destination_id uuid default null)
returns public.payouts language plpgsql set search_path to '' as $$
begin
  raise exception 'Withdrawals have closed. Each task is paid straight to your UPI or bank.';
end;
$$;
create or replace function public.claim_payout_for_sending(p_payout_id uuid)
returns public.payouts language plpgsql set search_path to '' as $$
begin
  raise exception 'Withdrawals have closed. Each task is paid straight to your UPI or bank.';
end;
$$;
create or replace function public.record_payout_sent(p_payout_id uuid, p_provider_id text, p_mode text)
returns void language plpgsql set search_path to '' as $$
begin
  raise exception 'Withdrawals have closed. Each task is paid straight to your UPI or bank.';
end;
$$;
create or replace function public.record_payout_status(p_payout_id uuid, p_provider_id text, p_status text, p_utr text default null, p_fee_minor bigint default null, p_tax_minor bigint default null, p_note text default null)
returns public.payouts language plpgsql set search_path to '' as $$
begin
  raise exception 'Withdrawals have closed. Each task is paid straight to your UPI or bank.';
end;
$$;
create or replace function public.unclaim_payout(p_payout_id uuid, p_note text)
returns void language plpgsql set search_path to '' as $$
begin
  raise exception 'Withdrawals have closed. Each task is paid straight to your UPI or bank.';
end;
$$;
create or replace function public.fail_unsent_payout(p_payout_id uuid, p_note text, p_expected_attempts integer default null, p_quiet_minutes integer default 0)
returns public.payouts language plpgsql set search_path to '' as $$
begin
  raise exception 'Withdrawals have closed. Each task is paid straight to your UPI or bank.';
end;
$$;
create or replace function public.save_payout_fund_account(p_destination_id uuid, p_contact_id text, p_fund_account_id text)
returns void language plpgsql set search_path to '' as $$
begin
  raise exception 'Withdrawals have closed. Each task is paid straight to your UPI or bank.';
end;
$$;
-- Does nothing, as since 195: the razorpay functions report a late top-up so it is sent back.
create or replace function public.credit_topup(p_payment_id uuid)
returns void language sql set search_path to '' as $$
  select null::void;
$$;

-- What the api answers when an older app still asks for the wallet (pay from balance, withdraw, save a UPI for it).
create or replace function public.wallet_closed()
returns void language plpgsql set search_path to '' as $$
begin
  raise exception 'There is no wallet any more. Update TaskDrop: each task is paid straight to the worker’s UPI or bank.';
end;
$$;
revoke all on function public.wallet_closed() from public, anon;
grant execute on function public.wallet_closed() to authenticated;

-- Nobody saves a UPI or bank for withdrawals any more (pay per task keeps its own, at Razorpay: payout_accounts).
revoke insert, update, delete on public.payout_destinations from anon, authenticated;

-- From 119. A saved segment that filters on wallet money now matches nobody (never everybody).
create or replace function private.crm_segment_ids(p_criteria jsonb)
returns setof uuid
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $fn$
declare
  c           jsonb   := coalesce(p_criteria, '{}'::jsonb);
  v_role      text    := coalesce(nullif(c ->> 'role', ''), 'any');
  v_joined    int     := nullif(c ->> 'joined_within_days', '')::int;
  v_inactive  int     := nullif(c ->> 'inactive_days', '')::int;
  v_tag       uuid    := nullif(c ->> 'tag_id', '')::uuid;
  v_min       bigint  := nullif(c ->> 'min_wallet_minor', '')::bigint;
  v_never     boolean := coalesce((c ->> 'never_posted')::boolean, false);
  v_live      boolean := coalesce((c ->> 'available_now')::boolean, false);
  v_susp      boolean := coalesce((c ->> 'include_suspended')::boolean, false);
  v_platform  text    := nullif(c ->> 'platform', '');
  v_below     text    := nullif(btrim(coalesce(c ->> 'app_version_below', '')), '');
begin
  if v_role not in ('any', 'worker', 'poster') then
    raise exception 'role must be any, worker or poster';
  end if;
  if v_platform is not null and v_platform not in ('web', 'android', 'ios') then
    raise exception 'platform must be web, android or ios';
  end if;
  -- version_lt casts each part to int, so refuse anything else before it runs.
  if v_below is not null and v_below !~ '^[0-9]{1,6}(\.[0-9]{1,6}){0,2}$' then
    raise exception 'app_version_below must look like 1.4.0';
  end if;
  return query
    select p.id
      from public.profiles p
     where (v_role = 'any'
            or (v_role = 'worker' and p.worker_onboarded_at is not null)
            or (v_role = 'poster' and p.worker_onboarded_at is null))
       and (v_joined is null or p.created_at >= now() - make_interval(days => v_joined))
       and (v_inactive is null or coalesce(p.last_seen_at, p.created_at) < now() - make_interval(days => v_inactive))
       and (v_tag is null or exists (select 1 from public.crm_user_tags ut where ut.user_id = p.id and ut.tag_id = v_tag))
       and v_min is null -- 339
       and (not v_never or not exists (select 1 from public.tasks t where t.poster_id = p.id))
       and (not v_live or p.live_until > now())
       and (v_susp or not exists (select 1 from public.user_suspensions s where s.user_id = p.id and s.lifted_at is null))
       and ((v_platform is null and v_below is null)
            or exists (
              select 1
                from public.app_devices d
               where d.user_id = p.id
                 and (v_platform is null or d.platform = v_platform)
                 and (v_below is null
                      or (d.app_version is not null
                          and d.app_version ~ '^[0-9]{1,6}(\.[0-9]{1,6}){0,2}$'
                          and private.version_lt(d.app_version, v_below)))));
end;
$fn$;

-- ---------------------------------------------------------------- 5: words people read

-- From 333: "Open Money".
create or replace function private.payee_status_told(p_worker uuid, p_status text)
returns void
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  r record;
begin
  if p_status = 'active' then
    perform private.notify(p_worker, 'payee_status', 'Your UPI or bank is ready',
      'Razorpay checked your details. Customers can pay you now.');
  elsif p_status = 'rejected' then
    perform private.notify(p_worker, 'payee_status', 'Your UPI or bank was not accepted',
      'Razorpay could not accept your details. Open Money to check them and try again. Customers cannot pay you until then.');
    for r in
      select h.task_id, h.poster_id, t.title
        from public.task_holds h join public.tasks t on t.id = h.task_id
       where h.worker_id = p_worker and h.status = 'awaiting_payment'
         and (h.expires_at is null or h.expires_at > now())
         and not exists (select 1 from public.task_funds f where f.hold_id = h.id)
    loop
      perform private.notify(r.poster_id, 'payee_waiting', 'You cannot pay yet',
        'The UPI or bank of ' || private.who(p_worker, 'your worker') || ' was not accepted, so '
          || private.label(r.title) || ' cannot be paid yet. We asked them to fix it. You can wait or pick someone else.',
        r.task_id);
    end loop;
  elsif p_status = 'suspended' then
    perform private.notify(p_worker, 'payee_status', 'Payments to you are paused',
      'Razorpay paused your UPI or bank, so customers cannot pay you for now. Open Money to see more.');
  end if;
end;
$$;

-- From 290: "Your money has an update".
create or replace function private.push_plain_line(p_kind text)
returns text[]
language sql
immutable
set search_path to 'pg_temp'
as $fn$
  select case p_kind
    when 'message'       then array['You have a new message', 'Open taskdrop to read it.']
    when 'question'      then array['You have a new question or answer', 'Open taskdrop to read it.']
    when 'payout_paid'   then array['Your payout update is ready', 'Open taskdrop to see it.']
    when 'payout_failed' then array['Your payout update is ready', 'Open taskdrop to see it.']
    when 'wallet'        then array['Your money has an update', 'Open taskdrop to see it.']
    when 'wallet_refund' then array['Your money has an update', 'Open taskdrop to see it.']
    when 'cancel_fine'   then array['Your money has an update', 'Open taskdrop to see it.']
    when 'money_refunded' then array['Your payment has an update', 'Open taskdrop to see it.']
    when 'money_released' then array['Your payment has an update', 'Open taskdrop to see it.']
    when 'refund_sent'   then array['Your payment has an update', 'Open taskdrop to see it.']
    when 'task_funded'   then array['Your payment has an update', 'Open taskdrop to see it.']
    when 'payment_held'  then array['Your payment has an update', 'Open taskdrop to see it.']
    when 'hire_expired'  then array['Your payment has an update', 'Open taskdrop to see it.']
    when 'support'       then array['You have an update from support', 'Open taskdrop to read it.']
    when 'security'      then array['A security alert on your account', 'Open taskdrop to check your account.']
    when 'admin_warning' then array['You have a notice from taskdrop', 'Open taskdrop to read it.']
    else null
  end;
$fn$;

-- From 314: no withdrawals line in the team's daily digest.
create or replace function private.digest_alert(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path to 'private', 'pg_temp'
as $$
declare
  v_date text := nullif(btrim(coalesce(p ->> 'date', '')), '');
  v_look text[] := private.digest_attention(p);
begin
  return jsonb_build_object(
    'kind',  'digest',
    'title', 'Morning brief, ' || coalesce(v_date, 'today'),
    'body',  concat_ws(E'\n',
      coalesce((p ->> 'new_people')::numeric, 0) || ' new people (' || coalesce((p ->> 'people_total')::numeric, 0) || ' in all)',
      coalesce((p ->> 'jobs_posted')::numeric, 0) || ' jobs posted, ' || coalesce((p ->> 'jobs_finished')::numeric, 0) || ' finished',
      'TaskDrop earned ' || private.inr((p ->> 'earned_rupees')::numeric),
      coalesce((p ->> 'open_disputes')::numeric, 0) || ' open disputes, ' || coalesce((p ->> 'open_help_requests')::numeric, 0) || ' open help requests',
      case when cardinality(v_look) = 0 then 'Nothing needs a look today.'
           else 'Needs a look:' || E'\n' || array_to_string(array(select '• ' || x from unnest(v_look) x), E'\n') end));
end;
$$;

-- From 309: no wallet words, and no "withdraw it first" (nobody can).
create or replace function private.account_deletion_blockers(p_user uuid, p_by_admin boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out     jsonb := '[]'::jsonb;
  v_wallet  public.wallets;
  v_n       integer;
  v_minor   bigint;
  rupees    text;
begin
  if exists (select 1 from public.user_roles where user_id = p_user and role = 'admin') then
    v_out := v_out || jsonb_build_object('code', 'ADMIN',
      'message', 'Admin accounts can’t be deleted from the app. Remove the admin role first.');
  end if;

  if not p_by_admin and exists (select 1 from public.user_suspensions where user_id = p_user and lifted_at is null) then
    v_out := v_out || jsonb_build_object('code', 'SUSPENDED',
      'message', 'This account is suspended. Write to Help & support to close it.');
  end if;

  -- ---------------------------------------------- Plan B: money for a hire --

  -- A move failed. Staff finish it by hand (admin retry), so support is the way.
  if exists (select 1 from public.task_holds
              where (poster_id = p_user or worker_id = p_user) and status = 'failed') then
    v_out := v_out || jsonb_build_object('code', 'HOLD_FAILED',
      'message', 'A payment on one of your jobs didn’t go through and our team is finishing it. Write to Help & support, then delete your account once it’s done.');
  end if;

  -- Money on its way to this person: a release or split to the helper, a refund
  -- or split back to the customer.
  select count(*), coalesce(sum(case when h.worker_id = p_user then coalesce(h.release_minor, 0)
                                     else coalesce(h.refund_minor, 0) end), 0)
    into v_n, v_minor
    from public.task_holds h
   where (h.worker_id = p_user and h.status in ('release_asked', 'split_asked'))
      or (h.poster_id = p_user and h.status in ('refund_asked', 'split_asked'));
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'HOLD_TO_YOU',
      'message', case when v_minor > 0
                      then '₹' || to_char(v_minor / 100.0, 'FM99999999990.00') || ' is on its way to you.'
                      else 'A payment is on its way to you.' end
        || ' Wait until it arrives, then delete your account.');
  end if;

  -- Money moving to the other person on one of this person's jobs.
  if exists (select 1 from public.task_holds h
              where (h.poster_id = p_user and h.status = 'release_asked')
                 or (h.worker_id = p_user and h.status = 'refund_asked')) then
    v_out := v_out || jsonb_build_object('code', 'HOLD_MOVING',
      'message', 'A payment on one of your jobs is still being settled. Try again once it’s done.');
  end if;

  -- Money held for a job that is not settled yet.
  select count(*), coalesce(sum(case when h.poster_id = p_user then h.charged_minor else h.worker_share_minor end), 0)
    into v_n, v_minor
    from public.task_holds h
   where (h.poster_id = p_user or h.worker_id = p_user) and h.status = 'held';
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'HOLD_HELD',
      'message', '₹' || to_char(v_minor / 100.0, 'FM99999999990.00') || ' is held for '
        || case when v_n = 1 then 'a job that isn’t finished.' else v_n || ' jobs that aren’t finished.' end
        || ' Finish or cancel ' || case when v_n = 1 then 'it' else 'them' end || ' first, so the money goes where it should.');
  end if;

  -- A hire payment was started and has not been paid or lapsed yet.
  if exists (select 1 from public.task_holds
              where (poster_id = p_user or worker_id = p_user) and status = 'awaiting_payment') then
    v_out := v_out || jsonb_build_object('code', 'HOLD_PAYING',
      'message', case when exists (select 1 from public.task_holds
                                    where poster_id = p_user and status = 'awaiting_payment')
                      then 'A payment you started to hire someone hasn’t finished.'
                      else 'Someone is paying to hire you.' end
        || ' Try again once it’s paid or has lapsed.');
  end if;

  -- 339: money left from before pay per task. Staff settle it; there is nothing the person can do in the app.
  select * into v_wallet from public.wallets where user_id = p_user;
  if coalesce(v_wallet.balance_minor, 0) <> 0 then
    rupees := to_char(v_wallet.balance_minor / 100.0, 'FM99999999990.00');
    v_out := v_out || jsonb_build_object('code', 'BALANCE',
      'message', case
        when v_wallet.balance_minor < 0 then
          'An older payment leaves your account ₹' || ltrim(rupees, '-') || ' short. Write to Help & support to settle it first.'
        else
          'TaskDrop still has ₹' || rupees || ' of yours from before. Write to Help & support and we’ll send it to you, then delete your account.'
      end);
  end if;
  if coalesce(v_wallet.clearing_minor, 0) > 0 or coalesce(v_wallet.credits_minor, 0) > 0 then
    rupees := to_char((coalesce(v_wallet.clearing_minor, 0) + coalesce(v_wallet.credits_minor, 0)) / 100.0, 'FM99999999990.00');
    v_out := v_out || jsonb_build_object('code', 'CLEARING',
      'message', '₹' || rupees || ' of your older earnings is still with TaskDrop. Write to Help & support and we’ll send it to you, then delete your account.');
  end if;

  if exists (select 1 from public.payouts where user_id = p_user and status in ('requested', 'processing')) then
    v_out := v_out || jsonb_build_object('code', 'PAYOUT',
      'message', 'An older payment to your bank or UPI is not finished. Write to Help & support and we’ll settle it, then delete your account.');
  end if;

  -- ------------------------------------------------------------- tasks --
  select count(*) into v_n from public.tasks
   where poster_id = p_user
     and status in ('LOCKED', 'TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED', 'DISPUTED');
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'TASKS_ACTIVE',
      'message', case when v_n = 1 then 'One of your requests is in progress.' else v_n || ' of your requests are in progress.' end
        || ' Finish or cancel ' || case when v_n = 1 then 'it' else 'them' end || ' first.');
  end if;

  select count(*) into v_n from public.tasks
   where poster_id = p_user and status = 'OPEN'
     and funded_at is not null and wallet_refunded_at is null;
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'TASKS_FUNDED',
      'message', case when v_n = 1 then 'One open request is already paid for.' else v_n || ' open requests are already paid for.' end
        || ' Cancel ' || case when v_n = 1 then 'it' else 'them' end
        || ' so the money comes back to you first.');
  end if;

  select count(*) into v_n from public.assignments where worker_id = p_user and status in ('assigned', 'started');
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'WORK_ACTIVE',
      'message', case when v_n = 1 then 'You have a job in progress.' else 'You have ' || v_n || ' jobs in progress.' end
        || ' Finish it or step off it first.');
  end if;

  if exists (select 1 from public.task_promotions
              where user_id = p_user and status in ('active', 'cancelled') and settled_at is null) then
    v_out := v_out || jsonb_build_object('code', 'PROMOTION',
      'message', 'A promotion is still running or being settled. Delete your account once it ends. Promotion money isn''t refunded.'); -- 309
  end if;

  if exists (select 1 from public.payments
              where user_id = p_user and status = 'created' and created_at > now() - interval '1 hour') then
    v_out := v_out || jsonb_build_object('code', 'PAYMENT_PENDING',
      'message', 'A payment you started is still going through. Try again in an hour.');
  end if;

  return v_out;
end;
$$;
