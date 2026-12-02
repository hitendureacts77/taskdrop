-- Undo for 20261202180000_284_plan_b_invites.sql.
-- Revert the PR first (the app stops showing invites, the money function stops paying invite rounds), then run
-- this. Check first that no invite round is live: select status, count(*) from public.task_funds group by 1;
-- an 'authorized' round is money Razorpay will give back by itself; a 'capture_asked' one must finish first.
-- Puts plan_b_open_hold back as 282 left it and plan_b_expire_unpaid as 195 left it, and removes the rest.

drop trigger if exists task_cancelled_ends_invites on public.tasks;
drop function if exists private.plan_b_task_cancelled_ends_invites();
drop function if exists public.plan_b_captures_due(integer);
drop function if exists public.plan_b_record_capture(uuid, boolean, text, text);
drop function if exists public.plan_b_claim_capture(uuid);
drop function if exists public.plan_b_fund_authorized(text, text, bigint);
drop function if exists public.plan_b_set_fund_order(uuid, text, text);
drop function if exists public.plan_b_fund_terms(uuid, uuid);
drop function if exists public.plan_b_accept_invite(uuid);
drop function if exists public.plan_b_decline_invite(uuid);
drop function if exists public.plan_b_cancel_invite(uuid, uuid);
drop function if exists public.plan_b_invite(uuid, uuid[], bigint[]);
drop function if exists public.my_task_invites(uuid);

-- From 282.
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

-- From 195.
create or replace function public.plan_b_expire_unpaid()
returns integer
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_hold  record;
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
      'Nobody paid for this task within a day, so it is open for offers again.', v_hold.task_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.plan_b_expire_unpaid() from public, anon, authenticated;
grant execute on function public.plan_b_expire_unpaid() to service_role;

drop function if exists private.live_fund(uuid);
drop table if exists public.task_invites;
drop table if exists public.task_funds;
