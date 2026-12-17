-- Migration 430: checks when hiring and cancelling.
--
--   1. an invite keeps the total it was paid at;                 2. nobody is hired or invited on a date that passed;
--   3. work that was sent is answered, not cancelled for 5%;     4. the new account limit counts finished jobs only;
--   5. a hidden post takes no offers, hires or promotions;       6. a deleted person cannot be hired.
--
-- The payment company is played by the service-role calls the money function makes. One transaction, rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/hire_and_cancel_430.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_operator() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'postgres', true);
end;
$$;

-- Run p_sql as p_user, then go back to the operator. The error text, or null when it worked.
create or replace function pg_temp.err_as(p_user uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_err text;
begin
  begin
    perform pg_temp.become(p_user);
    execute p_sql;
  exception when others then
    v_err := sqlerrm;
  end;
  perform pg_temp.as_operator();
  return v_err;
end;
$$;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  perform pg_temp.as_operator();
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'hire430+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, p_name) on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_user) on conflict (user_id) do nothing;
  perform public.plan_b_save_payee(v_user, 'simulated', 'acc_' || v_user, 'active', 'upi', 'UPI ••••@okaxis');
  return v_user;
end;
$$;

-- A task; with p_crew it is one spot of a crew.
create or replace function pg_temp.post(p_poster uuid, p_title text, p_crew uuid default null, p_slot int default null, p_size int default null)
returns uuid
language plpgsql as $$
declare
  v_task uuid;
begin
  perform pg_temp.as_operator();
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, crew_id, crew_size, crew_slot)
  values (p_poster, 'services', p_title, 100000, 240, p_crew, p_size, p_slot) returning id into v_task;
  return v_task;
end;
$$;

create or replace function pg_temp.offer(p_task uuid, p_worker uuid, p_price bigint, p_due timestamptz default null) returns uuid
language plpgsql as $$
declare
  v_bid uuid;
begin
  perform pg_temp.as_operator();
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes, proposed_due_at)
  values (p_task, p_worker, p_price, 240, p_due) returning id into v_bid;
  return v_bid;
end;
$$;

create or replace function pg_temp.hire_sql(p_bid uuid) returns text
language sql as $$
  select format('select public.lock_bid(%L, ''one_time'', %s)', b.id, b.price_minor) from public.bids b where b.id = p_bid;
$$;

create or replace function pg_temp.invite_sql(p_task uuid, p_bids uuid[]) returns text
language sql as $$
  select format('select public.plan_b_invite(%L, %L::uuid[], %L::bigint[])', p_task, p_bids,
                (select array_agg(b.price_minor order by array_position(p_bids, b.id)) from public.bids b where b.id = any (p_bids)));
$$;

-- The customer invites these offers and pays the round.
create or replace function pg_temp.paid_round(p_poster uuid, p_task uuid, p_bids uuid[]) returns uuid
language plpgsql as $$
declare
  v_err  text := pg_temp.err_as(p_poster, pg_temp.invite_sql(p_task, p_bids));
  v_fund public.task_funds;
begin
  assert v_err is null, format('inviting should work, got %s', v_err);
  v_fund := private.live_fund(p_task);
  perform public.plan_b_set_fund_order(v_fund.id, 'forder_' || v_fund.id, 'rzp_hosted');
  assert public.plan_b_fund_authorized('forder_' || v_fund.id, 'fpay_' || v_fund.id, v_fund.amount_minor) = 'authorized',
    'the round is paid';
  return v_fund.id;
end;
$$;

-- Hired, paid and started by p_worker.
create or replace function pg_temp.started(p_poster uuid, p_worker uuid, p_title text, p_due timestamptz default null) returns uuid
language plpgsql as $$
declare
  v_task uuid := pg_temp.post(p_poster, p_title);
  v_bid  uuid;
  v_err  text;
  v_hold public.task_holds;
begin
  update public.tasks set due_at = p_due where id = v_task;
  v_bid := pg_temp.offer(v_task, p_worker, 100000);
  v_err := pg_temp.err_as(p_poster, pg_temp.hire_sql(v_bid));
  assert v_err is null, format('hiring should work, got %s', v_err);
  select * into v_hold from public.task_holds where task_id = v_task and status = 'awaiting_payment';
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/' || v_hold.id);
  perform public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor);
  v_err := pg_temp.err_as(p_worker, format('select public.start_task(%L)', v_task));
  assert v_err is null, format('starting should work, got %s', v_err);
  return v_task;
end;
$$;

create or replace function pg_temp.proof(p_task uuid, p_worker uuid, p_at timestamptz default now()) returns void
language sql as $$
  insert into public.task_proofs (task_id, worker_id, summary, created_at) values (p_task, p_worker, 'The work is finished, see the photos', p_at);
$$;

create or replace function pg_temp.cancel_sql(p_task uuid) returns text
language sql as $$ select format('select public.cancel_task(%L)', p_task) $$;

create or replace function pg_temp.hold_of(p_task uuid) returns public.task_holds
language sql as $$ select h from public.task_holds h where h.task_id = p_task order by h.created_at desc limit 1 $$;

do $$
declare
  v_poster uuid := pg_temp.make_user('Hema Customer');
  v_a      uuid := pg_temp.make_user('Asha Worker');
  v_b      uuid := pg_temp.make_user('Bala Worker');
  v_staff  uuid := pg_temp.make_user('Staff');
  v_task   uuid;
  v_bid    uuid;
  v_bid_b  uuid;
  v_err    text;
  v_hold   public.task_holds;
  v_paid   bigint;
  v_promo  uuid;
  v_cap    bigint;
  c_sent   constant text := 'The worker has already sent their work%';
  c_hidden constant text := 'Our team has hidden this task%';
begin
  insert into public.settings (key, value) values ('new_account_days', '0'::jsonb), ('new_account_tasks', '0'::jsonb),
    ('poster_service_fee_pct', '0.03'::jsonb), ('worker_commission_pct', '0.10'::jsonb)
  on conflict (key) do update set value = excluded.value;
  update public.settings set value = to_jsonb('simulated'::text) where key = 'money_provider';
  update public.settings set value = 'false'::jsonb where key = 'money_paused';

  -- ------------------------------------------------------------ 1: the service fee changes after the invite
  foreach v_paid in array array[5, 0] loop -- up to 5%, then down to 0%
    update public.settings set value = '0.03'::jsonb where key = 'poster_service_fee_pct';
    v_task := pg_temp.post(v_poster, 'fee change');
    v_bid := pg_temp.offer(v_task, v_a, 100000);
    perform pg_temp.paid_round(v_poster, v_task, array[v_bid]);
    update public.settings set value = to_jsonb(v_paid / 100.0) where key = 'poster_service_fee_pct';
    v_err := pg_temp.err_as(v_a, format('select public.plan_b_accept_invite(%L)', v_task));
    assert v_err is null, format('1: accepting should work, got %s', v_err);
    v_hold := pg_temp.hold_of(v_task);
    assert v_hold.charged_minor = 103000 and v_hold.fee_minor = 3000 and v_hold.worker_share_minor = 90000,
      format('1: the hold is what was paid, got %s / %s / %s', v_hold.charged_minor, v_hold.fee_minor, v_hold.worker_share_minor);
    assert (select a.escrow_minor from public.assignments a where a.task_id = v_task) = 103000, '1: the hire has the same figure';
  end loop;
  update public.settings set value = '0.03'::jsonb where key = 'poster_service_fee_pct';

  -- ------------------------------------------------------------ 2: a finish date that has passed
  v_task := pg_temp.post(v_poster, 'date passed');
  v_bid := pg_temp.offer(v_task, v_a, 100000);
  v_bid_b := pg_temp.offer(v_task, v_b, 100000, now() + interval '1 day');
  update public.tasks set due_at = now() - interval '1 hour' where id = v_task;
  v_err := pg_temp.err_as(v_poster, pg_temp.hire_sql(v_bid));
  assert v_err = 'The finish date of this task has passed, so pick a new date and then hire.', format('2: hire, got %s', v_err);
  v_err := pg_temp.err_as(v_poster, pg_temp.invite_sql(v_task, array[v_bid]));
  assert v_err like 'The finish date of this task has passed%', format('2: invite, got %s', v_err);
  -- The customer picks a new date, as the message says: the same offer can be hired.
  v_err := pg_temp.err_as(v_poster, format('select public.set_task_due(%L, %L)', v_task, now() + interval '2 days'));
  assert v_err is null, format('2: a new date should work, got %s', v_err);
  v_err := pg_temp.err_as(v_poster, pg_temp.hire_sql(v_bid));
  assert v_err is null, format('2: hiring after a new date should work, got %s', v_err);

  -- The offer's own date counts, not the task's: a later one is fine, a passed one is not.
  v_task := pg_temp.post(v_poster, 'offer date');
  v_bid := pg_temp.offer(v_task, v_a, 100000, now() + interval '1 day');
  v_bid_b := pg_temp.offer(v_task, v_b, 100000, now() - interval '1 minute');
  update public.tasks set due_at = now() - interval '1 hour' where id = v_task;
  v_err := pg_temp.err_as(v_poster, pg_temp.hire_sql(v_bid_b));
  assert v_err like 'The finish date on this offer has passed, so ask the worker%', format('2: offer date, got %s', v_err);
  v_err := pg_temp.err_as(v_poster, pg_temp.hire_sql(v_bid));
  assert v_err is null, format('2: an offer with a later date is hired, got %s', v_err);

  -- The date passes between the invite and the accept.
  v_task := pg_temp.post(v_poster, 'invite date');
  v_bid := pg_temp.offer(v_task, v_a, 100000);
  perform pg_temp.paid_round(v_poster, v_task, array[v_bid]);
  update public.tasks set due_at = now() - interval '1 minute' where id = v_task;
  v_err := pg_temp.err_as(v_a, format('select public.plan_b_accept_invite(%L)', v_task));
  assert v_err = 'The finish date of this task has passed, so ask the customer for a new date.', format('2: accept, got %s', v_err);
  update public.tasks set due_at = now() + interval '1 day' where id = v_task;
  v_err := pg_temp.err_as(v_a, format('select public.plan_b_accept_invite(%L)', v_task));
  assert v_err is null, format('2: accepting after a new date should work, got %s', v_err);

  -- Auto-hire leaves it to the customer, and still hires when the date is ahead.
  v_task := pg_temp.post(v_poster, 'auto passed');
  update public.tasks set assignment_mode = 'auto', due_at = now() - interval '1 hour' where id = v_task;
  perform pg_temp.offer(v_task, v_a, 100000);
  assert (select status from public.tasks where id = v_task) = 'OPEN', '2: no auto-hire on a passed date';
  v_task := pg_temp.post(v_poster, 'auto ahead');
  update public.tasks set assignment_mode = 'auto', due_at = now() + interval '1 day' where id = v_task;
  perform pg_temp.offer(v_task, v_a, 100000);
  assert (select status from public.tasks where id = v_task) = 'LOCKED', '2: auto-hire works as before';

  -- ------------------------------------------------------------ 3: cancelling work that was sent
  v_task := pg_temp.started(v_poster, v_a, 'proof sent');
  perform pg_temp.proof(v_task, v_a);
  v_err := pg_temp.err_as(v_poster, pg_temp.cancel_sql(v_task));
  assert v_err like c_sent, format('3: sent work cannot be cancelled, got %s', v_err);
  assert (pg_temp.hold_of(v_task)).status = 'held', '3: the money stays held';
  v_err := pg_temp.err_as(v_a, format('select public.mark_work_done(%L)', v_task));
  assert v_err is null, format('3: the worker marks it done, got %s', v_err);
  v_err := pg_temp.err_as(v_poster, format('select public.confirm_release(%L)', v_task));
  assert v_err is null, format('3: the customer approves, got %s', v_err);

  -- No proof: 5% as before.
  v_task := pg_temp.started(v_poster, v_a, 'no proof');
  v_err := pg_temp.err_as(v_poster, pg_temp.cancel_sql(v_task));
  v_hold := pg_temp.hold_of(v_task);
  assert v_err is null and v_hold.status = 'split_asked' and v_hold.release_minor = 5000,
    format('3: 5%% without proof, got %s / %s / %s', v_err, v_hold.status, v_hold.release_minor);

  -- Changes asked for after the proof: that proof no longer counts.
  v_task := pg_temp.started(v_poster, v_a, 'changes asked');
  perform pg_temp.proof(v_task, v_a);
  update public.tasks set revision_requested_at = now() + interval '1 second' where id = v_task;
  v_err := pg_temp.err_as(v_poster, pg_temp.cancel_sql(v_task));
  assert v_err is null, format('3: proof from before the changes does not count, got %s', v_err);

  -- A late worker can be cancelled for nothing, also with proof sent (335).
  v_task := pg_temp.started(v_poster, v_a, 'late with proof', now() + interval '1 day');
  perform pg_temp.proof(v_task, v_a);
  alter table public.tasks disable trigger tasks_zz_free_cancel;
  update public.tasks set free_cancel_at = now() - interval '1 minute' where id = v_task;
  alter table public.tasks enable trigger tasks_zz_free_cancel;
  v_err := pg_temp.err_as(v_poster, pg_temp.cancel_sql(v_task));
  assert v_err is null and (pg_temp.hold_of(v_task)).status = 'refund_asked', format('3: late worker, got %s', v_err);

  -- Proof from an earlier hire does not count, the worker can still leave, and another worker's proof means nothing.
  v_task := pg_temp.started(v_poster, v_a, 'earlier hire');
  perform pg_temp.proof(v_task, v_a, now() - interval '3 days');
  perform pg_temp.proof(v_task, v_b);
  v_err := pg_temp.err_as(v_poster, pg_temp.cancel_sql(v_task));
  assert v_err is null, format('3: only proof by this worker for this hire counts, got %s', v_err);
  v_task := pg_temp.started(v_poster, v_a, 'worker leaves');
  perform pg_temp.proof(v_task, v_a);
  v_err := pg_temp.err_as(v_a, pg_temp.cancel_sql(v_task));
  assert v_err is null and (select status from public.tasks where id = v_task) = 'OPEN', format('3: the worker leaves, got %s', v_err);

  -- ------------------------------------------------------------ 4: jobs a worker left do not count as finished
  update public.profiles set created_at = now() - interval '60 days' where id = v_b;
  update public.settings set value = '1'::jsonb where key = 'new_account_tasks';
  v_task := pg_temp.post(v_poster, 'left by B');
  v_bid := pg_temp.offer(v_task, v_b, 100000);
  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, status) values (v_task, v_bid, v_b, 103000, 'refunded');
  alter table public.tasks disable trigger user;
  update public.tasks set status = 'COMPLETED' where id = v_task;
  alter table public.tasks enable trigger user;
  v_cap := private.new_account_cap(v_b, 500000);
  assert v_cap = 500000, format('4: a job B left is not finished, got %s', v_cap);
  update public.assignments set status = 'released' where task_id = v_task and worker_id = v_b;
  v_cap := private.new_account_cap(v_b, 500000);
  assert v_cap is null, format('4: a job B finished counts, got %s', v_cap);
  update public.settings set value = '0'::jsonb where key = 'new_account_tasks';

  -- ------------------------------------------------------------ 5: a hidden post
  v_task := pg_temp.post(v_poster, 'hidden');
  v_bid := pg_temp.offer(v_task, v_a, 100000);
  update public.tasks set loc_lat = 17.4, loc_lng = 78.5 where id = v_task;
  perform pg_temp.paid_round(v_poster, v_task, array[v_bid]);
  assert private.task_open_for_bid(v_task, v_b), '5: open before';
  insert into public.task_promotions (task_id, user_id, amount_minor, days, day_budget_minor, status, starts_at, ends_at)
  values (v_task, v_poster, 10000, 5, 2000, 'active', now() - interval '1 minute', now() + interval '5 days') returning id into v_promo;
  update public.task_promotions set alerted_at = null where id = v_promo;
  assert exists (select 1 from private.promo_candidates(v_b, 'request', 17.4, 78.5, 10, null) c where c.promotion_id = v_promo),
    '5: the promotion shows before';
  insert into public.content_hidden (task_id, hidden_by, reason) values (v_task, v_staff, 'test');

  assert not private.task_open_for_bid(v_task, v_b), '5: no new offers';
  assert not exists (select 1 from private.promo_candidates(v_b, 'request', 17.4, 78.5, 10, null) c where c.promotion_id = v_promo),
    '5: the running promotion stops showing it';
  assert private.promo_alert(v_promo) = 0 and (select alerted_at from public.task_promotions where id = v_promo) is null,
    '5: no alerts, and they can still go out later';
  v_err := pg_temp.err_as(v_a, format('select public.plan_b_accept_invite(%L)', v_task));
  assert v_err = 'This task is not available any more.', format('5: accept, got %s', v_err);
  v_err := pg_temp.err_as(v_poster, pg_temp.invite_sql(v_task, array[v_bid]));
  assert v_err like c_hidden, format('5: invite, got %s', v_err);
  v_err := pg_temp.err_as(v_poster, pg_temp.hire_sql(v_bid));
  assert v_err like c_hidden, format('5: hire, got %s', v_err);
  v_err := pg_temp.err_as(v_poster, format('select public.start_promotion(%L, %s, %s)', v_task, (private.promo_lengths())[1], (private.promo_lengths())[1] * 2000));
  assert v_err like c_hidden, format('5: promote, got %s', v_err);
  delete from public.content_hidden where task_id = v_task;
  v_err := pg_temp.err_as(v_a, format('select public.plan_b_accept_invite(%L)', v_task));
  assert v_err is null, format('5: shown again, accepting works, got %s', v_err);

  -- ------------------------------------------------------------ 6: a deleted person
  v_task := pg_temp.post(v_poster, 'deleted worker');
  v_bid := pg_temp.offer(v_task, v_b, 100000);
  update public.profiles set deleted_at = now() where id = v_b;
  v_err := pg_temp.err_as(v_poster, pg_temp.hire_sql(v_bid));
  assert v_err = 'This worker cannot be hired right now.', format('6: hire, got %s', v_err);
  v_err := pg_temp.err_as(v_poster, pg_temp.invite_sql(v_task, array[v_bid]));
  assert v_err = 'This worker cannot be hired right now.', format('6: invite, got %s', v_err);

  -- ------------------------------------------------------------ grants as before
  assert not has_function_privilege('anon', 'public.cancel_task(uuid, text)', 'execute')
     and not has_function_privilege('authenticated', 'private.promo_candidates(uuid, text, double precision, double precision, numeric, uuid[])', 'execute')
     and not has_function_privilege('authenticated', 'private.new_account_cap(uuid, bigint)', 'execute')
     and has_function_privilege('authenticated', 'private.task_open_for_bid(uuid, uuid)', 'execute')
     and has_function_privilege('authenticated', 'public.plan_b_accept_invite(uuid)', 'execute'), 'grants unchanged';
  raise notice 'hire_and_cancel_430: all checks passed';
end;
$$;

rollback;
