-- Cancellation rules.
--
-- A marketplace where a poster cannot withdraw a request, or a worker cannot
-- step off a job, does not work. This asserts who may cancel when, and that the
-- post-start fine actually reaches the worker. Pay per task: the money is a hold at the payment company, so the
-- fine and the refund are read off the hold. Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/cancel_rules.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

-- The payment company takes the money for a task's unpaid hold (the worker has a payee account).
create or replace function pg_temp.pay(p_task uuid) returns void
language plpgsql as $$
declare
  v_hold public.task_holds;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'postgres', true);
  select * into v_hold from public.task_holds where task_id = p_task and status = 'awaiting_payment';
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/' || v_hold.id);
  perform public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor);
end;
$$;

create or replace function pg_temp.hold_of(p_task uuid) returns public.task_holds
language plpgsql as $$
declare
  v_hold public.task_holds;
begin
  perform set_config('role', 'postgres', true);
  select * into v_hold from public.task_holds where task_id = p_task order by created_at desc limit 1;
  return v_hold;
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_worker uuid := gen_random_uuid();
  v_task   uuid;
  v_bid    uuid;
  v_status text;
  v_hold   public.task_holds;
  v_fine   bigint;
  v_failed boolean;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'cancel+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_worker)) as u(id);

  insert into public.profiles (id, display_name)
  values (v_poster, 'Cancel Poster'), (v_worker, 'Cancel Worker')
  on conflict (id) do nothing;

  insert into public.wallets (user_id) values (v_poster), (v_worker)
  on conflict (user_id) do nothing;

  -- Hiring opens a hold; the worker needs a payee account before the customer can pay.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.plan_b_save_payee(v_worker, 'simulated', 'acc_cancel_worker', 'active', 'upi', 'UPI ••••@okaxis');
  perform set_config('request.jwt.claims', '', true);

  -- ---- an OPEN task costs nothing to withdraw ---------------------------
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'open cancel', 100000, 240) returning id into v_task;

  perform pg_temp.become(v_poster);
  perform public.cancel_task(v_task);
  select status into v_status from public.tasks where id = v_task;
  if v_status <> 'CANCELLED' then
    raise exception 'FAIL: an open task should cancel, got %', v_status;
  end if;

  -- ---- somebody with no stake cannot cancel -----------------------------
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'guard', 100000, 240) returning id into v_task;

  perform pg_temp.become(v_worker);
  v_failed := false;
  begin
    perform public.cancel_task(v_task);
  exception when others then v_failed := true;
  end;
  if not v_failed then
    raise exception 'FAIL: a non-participant cancelled a task';
  end if;

  -- ---- cancelling after the worker started pays them the 5% fine --------
  perform pg_temp.become(v_worker);
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, v_worker, 200000, 240) returning id into v_bid;

  perform pg_temp.become(v_poster);
  perform public.lock_bid(v_bid);
  perform pg_temp.pay(v_task);
  perform pg_temp.become(v_worker);
  perform public.start_task(v_task);
  perform pg_temp.become(v_poster);
  perform public.cancel_task(v_task);

  -- The worker is paid the post-start fine (settings.post_start_cancel_penalty_pct
  -- of the locked 200000) out of the hold...
  v_fine := round(200000 * private.setting_num('post_start_cancel_penalty_pct', 0.05))::bigint;
  v_hold := pg_temp.hold_of(v_task);
  if v_hold.status <> 'split_asked' or v_hold.release_minor <> v_fine then
    raise exception 'FAIL: the worker was to be paid the % fine, the hold says % / %', v_fine, v_hold.status, v_hold.release_minor;
  end if;

  -- ...and money is conserved: the poster gets back everything else.
  if v_hold.refund_minor <> v_hold.charged_minor - v_fine then
    raise exception 'FAIL: the poster gets back %, expected % (everything but the fine)', v_hold.refund_minor, v_hold.charged_minor - v_fine;
  end if;
  if (select penalty_or_refund_minor from public.cancellations_log where task_id = v_task and cancelled_by = 'poster') <> v_fine then
    raise exception 'FAIL: the cancellation log does not record the fine';
  end if;

  -- ---- a late worker gets no fine: the customer gets everything back (335) -----
  foreach v_status in array array['TASK_STARTED', 'OVERDUE', 'PAID_LATE', 'DATE_MOVED'] loop
    perform set_config('role', 'postgres', true);
    insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
    values (v_poster, 'services', 'late ' || v_status, 100000, 240) returning id into v_task;
    perform pg_temp.become(v_worker);
    insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
    values (v_task, v_worker, 200000, 240) returning id into v_bid;
    if v_status = 'DATE_MOVED' then
      -- The customer moves the date to "in 3 minutes" after the offer, then hires.
      perform set_config('role', 'postgres', true);
      update public.bids set created_at = now() - interval '1 day' where id = v_bid;
      update public.tasks set due_at = now() + interval '3 minutes' where id = v_task;
    end if;
    perform pg_temp.become(v_poster);
    perform public.lock_bid(v_bid);
    -- Paid two days after the hire: it could be paid from two days ago, and was paid now.
    if v_status = 'PAID_LATE' then
      perform set_config('role', 'postgres', true);
      update public.assignments set created_at = now() - interval '2 days' where task_id = v_task;
      update public.task_holds set expires_at = now() - interval '1 day' where task_id = v_task;
    end if;
    perform pg_temp.pay(v_task);
    perform pg_temp.become(v_worker);
    perform public.start_task(v_task);
    perform set_config('role', 'postgres', true);
    perform set_config('request.jwt.claims', '', true);
    update public.tasks
       set due_at = now() - interval '1 hour',
           funded_at = case when v_status in ('PAID_LATE', 'DATE_MOVED') then funded_at else now() - interval '2 days' end,
           status = case when v_status = 'TASK_STARTED' then 'TASK_STARTED' else 'OVERDUE' end::public.task_status
     where id = v_task;
    perform pg_temp.become(v_poster);
    perform public.cancel_task(v_task);
    -- A customer who paid late or moved the date made the delay: the fine stays.
    v_fine := case when v_status in ('PAID_LATE', 'DATE_MOVED')
                   then round(200000 * private.setting_num('post_start_cancel_penalty_pct', 0.05))::bigint else 0 end;
    v_hold := pg_temp.hold_of(v_task);
    if coalesce(v_hold.release_minor, 0) <> v_fine or v_hold.refund_minor <> v_hold.charged_minor - v_fine
       or v_hold.status <> (case when v_fine = 0 then 'refund_asked' else 'split_asked' end) then
      raise exception 'FAIL: % cancelled late: the worker gets %, the customer %, expected a fine of % (%)', v_status,
        coalesce(v_hold.release_minor, 0), v_hold.refund_minor, v_fine, v_hold.status;
    end if;
  end loop;

  -- ---- a worker stepping off hands the task back to the market ----------
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'worker quits', 100000, 240) returning id into v_task;

  perform pg_temp.become(v_worker);
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, v_worker, 100000, 240) returning id into v_bid;

  perform pg_temp.become(v_poster);
  perform public.lock_bid(v_bid);
  perform pg_temp.pay(v_task);
  perform pg_temp.become(v_worker);
  perform public.start_task(v_task);
  perform public.cancel_task(v_task);

  select status into v_status from public.tasks where id = v_task;
  if v_status <> 'OPEN' then
    raise exception 'FAIL: the task should return to OPEN, got %', v_status;
  end if;
  v_hold := pg_temp.hold_of(v_task);
  if v_hold.status <> 'refund_asked' or v_hold.refund_minor <> v_hold.charged_minor or coalesce(v_hold.release_minor, 0) <> 0 then
    raise exception 'FAIL: a worker stepping off should send everything back, the hold says % / %', v_hold.status, v_hold.refund_minor;
  end if;

  -- ---- submitted work is a dispute, not a cancellation ------------------
  perform pg_temp.become(v_poster);
  perform public.lock_bid(v_bid);
  perform pg_temp.pay(v_task);
  perform pg_temp.become(v_worker);
  perform public.start_task(v_task);
  -- Proof of work is required before a task can be marked done (migration 057).
  insert into public.task_proofs (task_id, worker_id, summary, files)
  values (v_task, v_worker, 'Finished the work exactly as agreed', '[]'::jsonb);
  perform public.mark_work_done(v_task);

  perform pg_temp.become(v_poster);
  v_failed := false;
  begin
    perform public.cancel_task(v_task);
  exception when others then v_failed := true;
  end;
  if not v_failed then
    raise exception 'FAIL: submitted work was cancelled';
  end if;

  raise notice 'ALL CANCEL RULE TESTS PASSED';
end;
$$;

rollback;
