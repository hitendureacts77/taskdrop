-- 381: staff may cancel an Overdue task with everything back to the customer (plan 1.41, owner decision 1, 9 Dec 2026).
--
-- Since 335 a customer whose worker is late (the agreed date has passed, private.worker_is_late) may cancel a started
-- task and get everything back, no 5% fine. Staff could not do the same for a customer who does not know how:
-- admin_cancel_task_with_refund refused every task past LOCKED. Now it also takes a started task whose worker is late,
-- by the very same rule the customer's cancel uses, and nothing else changes:
--   * the same money path as before: private.plan_b_ask_refund(task, 0), the whole hold (offer + service fee) back to
--     the customer, nothing to the worker; an older wallet task is refunded by the cancellations_log trigger, fine 0;
--   * the same door: private.assert_money_staff() (Admin and Finance with the authenticator code; never Sales,
--     Support or Viewer), a reason, the row locked, an audit row; a second press finds the task closed;
--   * sent work (WORK_DONE / REVISION_REQUESTED, or any proof from the hired worker) or a dispute is refused and sent
--     to Disputes; a started task whose worker is not late keeps the old answer.
--
-- From 195 (the latest copy). Same signature, owner and grants. Forward-only.

create or replace function public.admin_cancel_task_with_refund(p_task_id uuid, p_reason text)
returns public.tasks
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor  uuid := private.assert_money_staff();
  v_task   public.tasks;
  v_assign public.assignments;
  v_phase  text;
  v_promo  uuid;
  v_late   boolean := false;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_reason is null then
    raise exception 'Say why you are cancelling this task';
  end if;

  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then
    raise exception 'That task no longer exists';
  end if;
  if v_task.status in ('COMPLETED', 'AUTO_COMPLETED', 'CANCELLED') then
    raise exception 'This task is already closed';
  end if;

  select * into v_assign from public.assignments
   where task_id = p_task_id and status in ('assigned', 'started')
   order by created_at desc limit 1;

  if v_task.status not in ('OPEN', 'LOCKED') then
    -- 381: sent work or a dispute is decided on the Disputes page, never by a cancel.
    if v_task.status in ('WORK_DONE', 'REVISION_REQUESTED', 'DISPUTED')
       or exists (select 1 from public.task_disputes d where d.task_id = p_task_id)
       or exists (select 1 from public.task_proofs p
                   where p.task_id = p_task_id and p.worker_id = v_assign.worker_id
                     and p.created_at >= v_assign.created_at) then
      raise exception 'The worker has sent the work or there is a dispute. Decide it on the Disputes page.';
    end if;
    -- 381: the customer's own rule (335): only once the worker is late.
    v_late := private.worker_is_late(v_task);
    if not v_late then
      if v_task.due_at is not null and v_task.due_at < now() and v_task.free_cancel_at is not null then
        raise exception 'The worker is not late yet: the customer paid late or moved the date, so the worker has until % (India time).',
          to_char(v_task.free_cancel_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI');
      end if;
      raise exception 'Work on this task has already started. Resolve it as a dispute, or let the poster cancel (a fine may apply).';
    end if;
  end if;

  v_phase := v_task.status::text;

  if v_assign.id is not null then
    update public.assignments set status = 'refunded' where id = v_assign.id;
    update public.bids set is_locked = false where id = v_assign.bid_id;
  end if;

  -- 195: money held at the payment company goes back in full (an unpaid hold just ends). No fine, late worker or not.
  perform private.plan_b_ask_refund(p_task_id, 0);

  -- Any campaign on the task stops with it; settling returns what was not used.
  for v_promo in
    select id from public.task_promotions where task_id = p_task_id and status in ('pending', 'active')
  loop
    update public.task_promotions
       set status = 'cancelled', ends_at = least(coalesce(ends_at, now()), now()), updated_at = now()
     where id = v_promo;
    perform private.settle_campaign(v_promo);
  end loop;

  update public.tasks
     set status = 'CANCELLED', completed_at = now()
   where id = p_task_id
  returning * into v_task;

  -- Fires the wallet refund for wallet-funded tasks. No fine: the worker had not started, or was late (381), and this
  -- was TaskDrop's decision, not the poster's.
  insert into public.cancellations_log
    (task_id, cancelled_by, reason, phase, locked_minor, penalty_or_refund_minor)
  values (p_task_id, 'poster', 'normal', v_phase, v_task.locked_minor, 0);

  perform private.notify(v_task.poster_id, 'admin_cancelled',
    'TaskDrop cancelled your task',
    private.label(v_task.title) || ' was cancelled. Reason: ' || left(v_reason, 200), v_task.id);
  if v_assign.worker_id is not null then
    if v_late then
      perform private.notify(v_assign.worker_id, 'admin_cancelled',
        'TaskDrop cancelled a task you were late on',
        private.label(v_task.title) || ' was cancelled because the agreed date passed. You are not paid for it.', v_task.id);
    else
      perform private.notify(v_assign.worker_id, 'admin_cancelled',
        'TaskDrop cancelled a task you were picked for',
        private.label(v_task.title) || ' was cancelled. You can offer on other tasks.', v_task.id);
    end if;
  end if;

  perform public.admin_log_event(
    'cancel_task_with_refund', p_task_id::text,
    left('phase ' || v_phase || case when v_late then ' (worker late, full refund)' else '' end
         || '; funded via ' || coalesce(v_task.funded_via, 'nothing') || '; ' || v_reason, 500));
  return v_task;
end;
$$;
revoke all on function public.admin_cancel_task_with_refund(uuid, text) from public, anon;
grant execute on function public.admin_cancel_task_with_refund(uuid, text) to authenticated;
