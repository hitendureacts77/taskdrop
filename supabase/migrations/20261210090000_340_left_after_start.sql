-- 340: how many times a worker left a task after starting it (plan 1.40 F; owner, 7 Dec 2026: no fine, just a count
-- customers can see).
--
-- cancellations_log already says that a worker left and in which state the task was, but not which worker. It gains
-- `left_by`, written only by cancel_task, when the hired worker themselves leaves. A customer's cancel, a report, staff
-- action, a suspension (332) and an invite or Hunt that ends never set it. App users cannot read or write the table
-- (073), so nobody can change or reset a count.
--
-- Past leaves are filled in where the records name the worker for certain:
--   1. the assignment, or the payment hold, that was closed in the same transaction (same timestamp);
--   2. else the only worker the task ever had, if hired before that leave (before 161 a leaver could delete their own row).
-- A past leave that fits neither stays without a name and is not counted.
--
-- public_profile_stats (latest 296) gains one number, `leftAfterStart`: no task, customer or date.
-- cancel_task is copied from 335 with only `left_by` added to the worker's log line. Same signatures, owner and
-- grants. Moves no money. Forward-only.

alter table public.cancellations_log
  add column if not exists left_by uuid references auth.users(id) on delete set null;
comment on column public.cancellations_log.left_by is
  'The worker who chose to leave the task (cancel_task by the hired worker). Null for every other ending.';
create index if not exists cancel_log_left_by_idx on public.cancellations_log (left_by) where left_by is not null;

-- A suspension also logs 'worker', but only for a task that had not started (332), so it is never in these rows.
update public.cancellations_log l
   set left_by = coalesce(
         (select a.worker_id from public.assignments a
           where a.task_id = l.task_id and a.status = 'refunded' and a.updated_at = l.created_at limit 1),
         (select h.worker_id from public.task_holds h
           where h.task_id = l.task_id and h.asked_at = l.created_at limit 1),
         (select min(a.worker_id::text)::uuid from public.assignments a
           where a.task_id = l.task_id having count(*) = 1 and min(a.created_at) <= l.created_at))
 where l.left_by is null and l.cancelled_by = 'worker' and l.phase in ('TASK_STARTED', 'OVERDUE');

create or replace function public.cancel_task(p_task_id uuid, p_reason text default null)
returns public.tasks
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me        uuid := auth.uid();
  v_task      public.tasks;
  v_assign    public.assignments;
  v_is_poster boolean;
  v_phase     text;
  v_fine      bigint := 0;
  v_hold      public.task_holds;
  v_planb     boolean;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;

  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then
    raise exception 'Task not found';
  end if;

  if v_task.status in ('COMPLETED', 'AUTO_COMPLETED', 'CANCELLED') then
    raise exception 'This task is already closed';
  end if;
  if v_task.status in ('WORK_DONE', 'REVISION_REQUESTED', 'DISPUTED') then
    raise exception 'The work is already submitted — open a dispute instead';
  end if;

  select * into v_assign
  from public.assignments
  where task_id = p_task_id and status in ('assigned', 'started')
  order by created_at desc
  limit 1;

  v_is_poster := (v_me = v_task.poster_id);
  if not v_is_poster and (v_assign.worker_id is null or v_assign.worker_id <> v_me) then
    raise exception 'You were not part of this task';
  end if;

  v_phase := v_task.status::text;
  v_hold := private.task_hold(p_task_id);
  v_planb := v_hold.id is not null and v_hold.status in ('awaiting_payment', 'held');

  -- ---- worker walks away: hand the task back to the market --------------
  if not v_is_poster then
    update public.assignments set status = 'refunded' where id = v_assign.id;
    update public.bids set is_locked = false where id = v_assign.bid_id;

    if v_planb then
      perform private.plan_b_ask_refund(p_task_id, 0);
      update public.tasks
         set status = 'OPEN', locked_bid_id = null, locked_minor = null, started_at = null,
             funded_at = null, funded_via = null, funded_minor = null
       where id = p_task_id
      returning * into v_task;
    else
      update public.tasks
         set status = 'OPEN',
             locked_bid_id = null,
             locked_minor = null,
             started_at = null
       where id = p_task_id
      returning * into v_task;
    end if;

    insert into public.cancellations_log
      (task_id, cancelled_by, reason, phase, locked_minor, penalty_or_refund_minor, left_by)
    values (p_task_id, 'worker', 'normal', v_phase, v_assign.escrow_minor, 0, v_me);

    return v_task;
  end if;

  -- ---- poster cancels ----------------------------------------------------
  if v_assign.id is not null then
    -- Only once the worker has actually started does the fine apply, and it
    -- never exceeds what was paid in.
    -- 335: and not when the worker is late: then the customer gets everything back.
    if v_task.status in ('TASK_STARTED', 'OVERDUE') and v_task.funded_at is not null
       and not private.worker_is_late(v_task) then
      v_fine := round(coalesce(v_task.locked_minor, 0)
                      * private.setting_num('post_start_cancel_penalty_pct', 0.05))::bigint;
      v_fine := least(greatest(v_fine, 0), coalesce(v_task.funded_minor, v_assign.escrow_minor, 0));
      if v_fine > 0 and not v_planb then
        insert into public.wallets (user_id) values (v_assign.worker_id) on conflict (user_id) do nothing;
        update public.wallets
           set balance_minor = balance_minor + v_fine, updated_at = now()
         where user_id = v_assign.worker_id;
        perform private.notify(
          v_assign.worker_id, 'cancel_fine',
          private.who(v_task.poster_id, 'The customer') || ' cancelled after you started',
          'You were paid ' || private.rupees(v_fine) || ' for your time on '
            || private.label(v_task.title) || '. It is in your wallet.',
          v_task.id);
      elsif v_fine > 0 then
        perform private.notify(
          v_assign.worker_id, 'cancel_fine',
          private.who(v_task.poster_id, 'The customer') || ' cancelled after you started',
          'You get ' || private.rupees(v_fine) || ' for your time on '
            || private.label(v_task.title) || '. It is being sent to your bank or UPI.',
          v_task.id);
      end if;
    end if;

    update public.assignments set status = 'refunded' where id = v_assign.id;
    update public.bids set is_locked = false where id = v_assign.bid_id;
  end if;

  if v_planb then
    v_fine := private.plan_b_ask_refund(p_task_id, v_fine);
  end if;

  update public.tasks
     set status = 'CANCELLED',
         completed_at = now()
   where id = p_task_id
  returning * into v_task;

  -- The wallet refund trigger reads penalty_or_refund_minor and returns the
  -- escrow less the fine (wallet-paid tasks only; it ignores Plan B ones).
  insert into public.cancellations_log
    (task_id, cancelled_by, reason, phase, locked_minor, penalty_or_refund_minor)
  values (p_task_id, 'poster', 'normal', v_phase, v_task.locked_minor, v_fine);

  return v_task;
end;
$$;

create or replace function public.public_profile_stats(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select jsonb_build_object(
    'jobsDone', (select count(*) from public.assignments a
                   join public.tasks t on t.id = a.task_id
                  where a.worker_id = p_user and a.status = 'released'
                    and t.status in ('COMPLETED', 'AUTO_COMPLETED')),
    'tasksPosted', (select count(*) from public.tasks t where t.poster_id = p_user),
    'tasksCompletedAsPoster', (select count(*) from public.tasks t
                                where t.poster_id = p_user
                                  and t.status in ('COMPLETED', 'AUTO_COMPLETED')),
    'verified', exists (select 1 from public.payout_accounts pa
                         where pa.user_id = p_user and pa.status = 'active')
                and not exists (select 1 from public.profiles pr
                                 where pr.id = p_user and pr.deleted_at is not null),
    'leftAfterStart', (select count(*) from public.cancellations_log l
                        where l.left_by = p_user and l.cancelled_by = 'worker'
                          and l.phase in ('TASK_STARTED', 'OVERDUE'))
  )
$$;

revoke all on function public.public_profile_stats(uuid) from public, anon;
grant execute on function public.public_profile_stats(uuid) to authenticated;
