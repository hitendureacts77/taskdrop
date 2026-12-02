-- 280: hire before the worker adds where to be paid (owner, 2 Dec 2026).
--
-- Before: under Plan B a worker could send offers without a payout account, but hiring them was refused
-- ("This worker has not set up payments yet") and auto-hire skipped them.
-- Now: the hire goes through and the hold opens as 'awaiting_payment' as before. Only the poster's payment
-- waits: plan_b_checkout_terms still refuses until the worker's payout account is active, because Razorpay
-- Route marks the held money for one activated linked account at the moment of payment. So money is never
-- taken for a worker who cannot receive it, and TaskDrop never holds it in between.
--   * plan_b_open_hold: no payee check; the worker is told "You're hired: add your UPI to start".
--   * auto_accept_bid: auto-hires a worker without a payout account too; the poster is told to wait.
--   * plan_b_checkout_terms: same check, plain words for the poster.
--   * plan_b_save_payee / plan_b_payee_status: when an account turns active, posters waiting on it are told.
--   * my_task_hold: adds payee_ready, so the Pay screen can show "waiting for their UPI" instead of a button.
-- The unpaid hire still expires after plan_b_unpaid_hours (24 h) and the task takes offers again.
-- Undo: re-run the five function bodies from 195 and drop private.plan_b_tell_waiting_posters.
-- Additive only: function bodies replaced, one new private function, no table change.

-- 280: a worker just became payable. Each poster whose unpaid hire waits on them is told.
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
    select h.task_id, h.poster_id, t.title
      from public.task_holds h join public.tasks t on t.id = h.task_id
     where h.worker_id = p_worker and h.status = 'awaiting_payment'
       and (h.expires_at is null or h.expires_at > now())
  loop
    perform private.notify(r.poster_id, 'payee_ready', 'Ready: pay to start',
      private.who(p_worker, 'Your worker') || ' added their UPI or bank for ' || private.label(r.title)
        || '. Pay now so they can start. The money is held until you approve.', r.task_id);
  end loop;
end;
$$;
revoke all on function private.plan_b_tell_waiting_posters(uuid) from public, anon, authenticated;

-- From 195, without the payee check.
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

  -- 280: hired before adding where to be paid. The poster's Pay waits for it; tell the worker now.
  if not private.payee_ready(v_worker) then
    perform private.notify(v_worker, 'payee_needed', 'You''re hired: add your UPI to start',
      'You were chosen for ' || private.label(v_task.title)
        || '. Add your UPI or bank so the poster can pay and you can start. It takes a minute.', p_task_id);
  end if;
  return v_task;
end;
$$;
revoke all on function private.plan_b_open_hold(uuid) from public, anon, authenticated;

-- From 195 (the latest), without the payee condition.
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
     or private.blocked_between(v_task.poster_id, new.worker_id)
     or exists (select 1 from public.user_suspensions s
                 where s.user_id = new.worker_id and s.lifted_at is null) then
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
    if private.payee_ready(new.worker_id) then
      perform private.notify(v_task.poster_id, 'auto_locked', 'Offer accepted: pay to start',
        private.who(new.worker_id, 'The worker') || ' will do ' || private.label(v_task.title)
          || '. Pay for this task so they can start. The money is held until you approve.', v_task.id);
    else
      perform private.notify(v_task.poster_id, 'auto_locked', 'Offer accepted',
        private.who(new.worker_id, 'The worker') || ' will do ' || private.label(v_task.title)
          || '. They are adding their UPI or bank. We''ll tell you when you can pay.', v_task.id);
    end if;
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

-- From 195, plainer words when the worker is not payable yet.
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

-- From 195; tells waiting posters when the account turns active.
create or replace function public.plan_b_save_payee(p_user uuid, p_provider text, p_account_id text,
                                                    p_status text, p_method text, p_hint text, p_note text default null)
returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  perform private.assert_service();
  insert into public.payout_accounts as a (user_id, provider, provider_account_id, status, method, method_hint, status_note)
  values (p_user, p_provider, p_account_id, p_status, p_method, left(p_hint, 24), left(p_note, 200))
  on conflict (user_id) do update
    set provider = excluded.provider, provider_account_id = excluded.provider_account_id,
        status = excluded.status, method = coalesce(excluded.method, a.method),
        method_hint = coalesce(excluded.method_hint, a.method_hint),
        status_note = excluded.status_note, updated_at = now();
  -- 280: posters waiting to pay this worker can pay now.
  if p_status = 'active' then
    perform private.plan_b_tell_waiting_posters(p_user);
  end if;
end;
$$;
revoke all on function public.plan_b_save_payee(uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.plan_b_save_payee(uuid, text, text, text, text, text, text) to service_role;

create or replace function public.plan_b_payee_status(p_provider text, p_account_id text, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  perform private.assert_service();
  if p_status not in ('pending', 'active', 'rejected', 'suspended') then raise exception 'Unknown payee status'; end if;
  update public.payout_accounts
     set status = p_status, status_note = left(p_note, 200), updated_at = now()
   where provider = p_provider and provider_account_id = p_account_id;
  -- 280: posters waiting to pay this worker can pay now.
  if p_status = 'active' then
    perform private.plan_b_tell_waiting_posters(a.user_id)
       from public.payout_accounts a where a.provider = p_provider and a.provider_account_id = p_account_id;
  end if;
end;
$$;
revoke all on function public.plan_b_payee_status(text, text, text, text) from public, anon, authenticated;
grant execute on function public.plan_b_payee_status(text, text, text, text) to service_role;

-- From 195, with payee_ready.
create or replace function public.my_task_hold(p_task_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_hold public.task_holds;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  v_hold := private.task_hold(p_task_id);
  if v_hold.id is null or auth.uid() not in (v_hold.poster_id, v_hold.worker_id) then return null; end if;
  return jsonb_build_object(
    'status', case when v_hold.status = 'failed' then v_hold.failed_from else v_hold.status end,
    'stuck', v_hold.status = 'failed',
    'offer_minor', v_hold.offer_minor, 'charged_minor', v_hold.charged_minor, 'fee_minor', v_hold.fee_minor,
    'worker_share_minor', v_hold.worker_share_minor,
    'release_minor', v_hold.release_minor, 'refund_minor', v_hold.refund_minor,
    'expires_at', v_hold.expires_at, 'paid_at', v_hold.paid_at, 'settled_at', v_hold.settled_at,
    'provider', v_hold.provider, 'mine', case when auth.uid() = v_hold.poster_id then 'poster' else 'worker' end,
    -- 280: false while an unpaid hire waits for the worker to add their UPI or bank.
    'payee_ready', v_hold.status <> 'awaiting_payment' or private.payee_ready(v_hold.worker_id));
end;
$$;
revoke all on function public.my_task_hold(uuid) from public, anon;
grant execute on function public.my_task_hold(uuid) to authenticated;
revoke all on function private.auto_accept_bid() from public, anon, authenticated;
