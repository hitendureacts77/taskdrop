-- 383: the pay step while money is paused (launch-day answer M1, 11 Dec 2026).
--
-- Production opens with settings.money_paused = true: no real money yet, the app is usable up to the pay step.
-- plan_b_open_hold told a hired worker "You're hired: add your UPI to start", but while money is paused the money
-- function refuses payout set-up, so that notice could never come true. Now it is not sent while money is paused.
--
-- Only change: the notice's condition gains `and not private.money_paused()`. Everything else is migration 292's
-- definition, copied exactly. With money_paused false (staging) nothing changes. No data change.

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
  -- 383: not while money is paused (nothing can be set up then).
  if not private.payee_ready(v_worker) and not private.money_paused() then
    perform private.notify(v_worker, 'payee_needed', 'You''re hired: add your UPI to start',
      'You were chosen for ' || private.label(v_task.title)
        || '. Add your UPI or bank so the poster can pay and you can start. It takes a minute.', p_task_id);
  end if;
  return v_task;
end;
$$;
revoke all on function private.plan_b_open_hold(uuid) from public, anon, authenticated;
