-- Poster flow sweep notices (migration 290, 2 Dec 2026), under Plan B:
--   paying sends the worker ONE "paid" notice and the poster a "payment held" receipt;
--   an automatic approval after 3 days tells the poster, and the worker hears "bank or UPI", not "wallet";
--   a dropped or expired unpaid hire never tells the poster "<worker> left your task", and the worker of an
--   expired hire is told;
--   the "approve within 24 hours" reminder comes again for a new delivery after changes;
--   a worker changing an offer's price tells the poster;
--   a refund after a cancel-after-start says why it is less than what was paid.
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/poster_notices.test.sql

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

create or replace function pg_temp.post_and_offer(p_poster uuid, p_worker uuid, p_price bigint, p_title text) returns uuid
language plpgsql as $$
declare
  v_task uuid;
  v_bid  uuid;
begin
  perform pg_temp.become(p_poster);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (p_poster, 'services', p_title, p_price, 240) returning id into v_task;
  perform pg_temp.become(p_worker);
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, p_worker, p_price, 240) returning id into v_bid;
  return v_bid;
end;
$$;

create or replace function pg_temp.hire(p_poster uuid, p_worker uuid, p_price bigint, p_title text) returns uuid
language plpgsql as $$
declare
  v_bid uuid := pg_temp.post_and_offer(p_poster, p_worker, p_price, p_title);
begin
  perform pg_temp.become(p_poster);
  perform public.lock_bid(v_bid, 'one_time', p_price);
  perform pg_temp.as_operator();
  return (select task_id from public.bids where id = v_bid);
end;
$$;

create or replace function pg_temp.pay(p_task uuid) returns text
language plpgsql as $$
declare
  v_hold public.task_holds;
begin
  perform pg_temp.as_operator();
  select * into v_hold from public.task_holds where task_id = p_task order by created_at desc limit 1;
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/' || v_hold.id);
  return public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor);
end;
$$;

create or replace function pg_temp.notes(p_user uuid, p_task uuid, p_kind text) returns integer
language sql as $$
  select count(*)::integer from public.notifications where user_id = p_user and task_id = p_task and kind = p_kind;
$$;

create or replace function pg_temp.deliver(p_worker uuid, p_task uuid) returns void
language plpgsql as $$
begin
  perform pg_temp.become(p_worker);
  insert into public.task_proofs (task_id, worker_id, summary, files)
  values (p_task, p_worker, 'Finished the work as agreed', '[]'::jsonb);
  perform public.mark_work_done(p_task);
  perform pg_temp.as_operator();
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_worker uuid := gen_random_uuid();
  v_nopay  uuid := gen_random_uuid();
  v_price  constant bigint := 100000;
  v_task   uuid;
  v_bid    uuid;
  v_hold   public.task_holds;
  v_claim  jsonb;
  v_body   text;
begin
  perform pg_temp.as_operator();
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'notices+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_worker), (v_nopay)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_poster, 'Notice Poster'), (v_worker, 'Notice Worker'), (v_nopay, 'Notice Unset')
  on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_poster), (v_worker), (v_nopay) on conflict (user_id) do nothing;
  insert into public.settings (key, value) values ('new_account_days', '0'::jsonb), ('new_account_tasks', '0'::jsonb)
  on conflict (key) do update set value = excluded.value;
  update public.settings set value = to_jsonb('plan_b'::text) where key = 'money_flow';
  update public.settings set value = to_jsonb('simulated'::text) where key = 'money_provider';
  update public.settings set value = 'false'::jsonb where key = 'money_paused';
  perform public.plan_b_save_payee(v_worker, 'simulated', 'acc_notice_worker', 'active', 'upi', 'UPI ••••@okhdfc');

  -- ---- paying: one notice for the worker, a receipt for the poster ---------------------------
  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'notices pay');
  assert pg_temp.pay(v_task) = 'held', 'the payment should hold';
  assert pg_temp.notes(v_worker, v_task, 'funded') + pg_temp.notes(v_worker, v_task, 'task_funded') = 1,
    format('the worker should get exactly one "paid" notice, got funded=%s task_funded=%s',
           pg_temp.notes(v_worker, v_task, 'funded'), pg_temp.notes(v_worker, v_task, 'task_funded'));
  select body into v_body from public.notifications where user_id = v_worker and task_id = v_task and kind = 'funded';
  assert v_body not like '%your payment%', format('the worker''s notice must not say "your payment": %s', v_body);
  assert pg_temp.notes(v_poster, v_task, 'payment_held') = 1, 'the poster should get a "payment held" receipt';

  -- ---- the approval reminder comes again for a new delivery -----------------------------------
  perform pg_temp.become(v_worker);
  perform public.start_task(v_task);
  perform pg_temp.deliver(v_worker, v_task);
  update public.tasks set auto_complete_at = now() + interval '2 hours' where id = v_task;
  perform public.run_task_reminders();
  assert pg_temp.notes(v_poster, v_task, 'review_reminder') = 1, 'the first delivery gets one reminder';
  perform public.run_task_reminders();
  assert pg_temp.notes(v_poster, v_task, 'review_reminder') = 1, 'running the job again sends no second one';
  -- An hour later the poster asks for changes and the worker delivers again (time moved by hand: one transaction).
  update public.notifications set created_at = now() - interval '1 hour'
   where user_id = v_poster and task_id = v_task and kind = 'review_reminder';
  perform pg_temp.become(v_poster);
  perform public.request_revision(v_task, 'Please redo the corner.');
  perform pg_temp.as_operator();
  -- 291: what the poster asked for reaches the worker, in the task's chat.
  assert exists (select 1 from public.messages
                  where task_id = v_task and sender_id = v_poster and body = 'Changes asked: Please redo the corner.'),
    'the change note should be in the task chat';
  perform pg_temp.become(v_worker);
  perform public.mark_work_done(v_task);
  perform pg_temp.as_operator();
  update public.tasks set auto_complete_at = now() + interval '2 hours' where id = v_task;
  perform public.run_task_reminders();
  assert pg_temp.notes(v_poster, v_task, 'review_reminder') = 2, 'the new delivery gets its own reminder';

  -- ---- approved for the poster after 3 days: the poster is told ---------------------------------
  update public.tasks set auto_complete_at = now() - interval '1 minute' where id = v_task;
  perform private.auto_complete_due();
  assert (select status from public.tasks where id = v_task) = 'AUTO_COMPLETED', 'the task auto-completes';
  assert pg_temp.notes(v_poster, v_task, 'auto_completed') = 1, 'the poster is told it was approved for them';
  select body into v_body from public.notifications where user_id = v_worker and task_id = v_task and kind = 'released';
  assert v_body like '%bank or UPI%' and v_body not like '%wallet%',
    format('under Plan B the worker hears "bank or UPI", not "wallet": %s', v_body);

  -- ---- the poster drops an unpaid hire: not "the worker left" ----------------------------------
  v_task := pg_temp.hire(v_poster, v_nopay, v_price, 'notices drop');
  perform pg_temp.become(v_poster);
  perform public.plan_b_drop_unpaid_hire(v_task);
  perform pg_temp.as_operator();
  assert (select status from public.tasks where id = v_task) = 'OPEN', 'the dropped hire reopens the task';
  assert pg_temp.notes(v_poster, v_task, 'reopened') = 0, 'dropping a hire must not tell the poster the worker left';

  -- ---- an unpaid hire expires: not "the worker left"; the worker is told ------------------------
  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'notices expire');
  update public.task_holds set expires_at = now() - interval '1 minute' where task_id = v_task and status = 'awaiting_payment';
  assert public.plan_b_expire_unpaid() >= 1, 'the unpaid hire expires';
  assert pg_temp.notes(v_poster, v_task, 'reopened') = 0, 'an expired hire must not tell the poster the worker left';
  assert pg_temp.notes(v_poster, v_task, 'hire_expired') = 1, 'the poster is told the hire expired';
  assert pg_temp.notes(v_worker, v_task, 'hire_expired') = 1, 'the worker is told the hire ended';

  -- ---- the worker walks away from an unpaid hire: the poster IS told they left ----------------
  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'notices walk away unpaid');
  perform pg_temp.become(v_worker);
  perform public.cancel_task(v_task, 'test');
  perform pg_temp.as_operator();
  assert pg_temp.notes(v_poster, v_task, 'reopened') = 1, 'a worker leaving an unpaid hire still tells the poster';

  -- ---- the worker walks away from a paid hire: the poster IS told they left ---------------------
  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'notices walk away');
  perform pg_temp.pay(v_task);
  perform pg_temp.become(v_worker);
  perform public.cancel_task(v_task, 'test');
  perform pg_temp.as_operator();
  assert pg_temp.notes(v_poster, v_task, 'reopened') = 1, 'a worker walking away still tells the poster';

  -- ---- a worker changes an offer's price: the poster hears the new price ----------------------
  v_bid := pg_temp.post_and_offer(v_poster, v_worker, v_price, 'notices price change');
  v_task := (select task_id from public.bids where id = v_bid);
  perform pg_temp.become(v_worker);
  update public.bids set price_minor = 120000 where id = v_bid;
  perform pg_temp.as_operator();
  assert exists (select 1 from public.notifications
                  where user_id = v_poster and task_id = v_task and kind = 'quote' and title like '%changed their offer%'),
    'the poster should be told the offer''s new price';
  update public.bids set message = 'Same price, new words' where id = v_bid;
  assert (select count(*) from public.notifications
           where user_id = v_poster and task_id = v_task and title like '%changed their offer%') = 1,
    'only a price change sends the notice';

  -- ---- a refund after a cancel after start says why it is smaller ------------------------------
  v_task := pg_temp.hire(v_poster, v_worker, v_price, 'notices late cancel');
  perform pg_temp.pay(v_task);
  perform pg_temp.become(v_worker);
  perform public.start_task(v_task);
  perform pg_temp.become(v_poster);
  perform public.cancel_task(v_task, 'test');
  perform pg_temp.as_operator();
  select * into v_hold from public.task_holds where task_id = v_task order by created_at desc limit 1;
  v_claim := public.plan_b_claim_move(v_hold.id);
  perform public.plan_b_record_move(v_hold.id, v_claim ->> 'part', true, 'ref_test', 'test');
  select body into v_body from public.notifications where user_id = v_poster and task_id = v_task and kind = 'money_refunded';
  assert v_body like '%went to the worker for the time already spent%',
    format('the refund notice should say why it is less than paid: %s', v_body);
end;
$$;

rollback;
