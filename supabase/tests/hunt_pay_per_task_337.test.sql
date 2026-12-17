-- Migration 337 (plan 1.38 C): Hunts with pay per task.
--
--   1. post, find and accept cost nothing; the find stays hidden;   2. double tap, a second find, declining, hiring
--   directly;   3. the payment opens the find, once;   4. approve releases;   5. a hire that ends unpaid;
--   6. the last day to accept;   7. a find that cannot open never loses the payment;   8. a suspended finder;
--   9. promoting.
--
-- The payment company is played by the service-role calls the money function makes. One transaction, rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/hunt_pay_per_task_337.test.sql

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

create or replace function pg_temp.person(p_name text, p_payee boolean default true) returns uuid
language plpgsql as $$
declare
  v uuid := gen_random_uuid();
begin
  perform pg_temp.as_operator();
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'hunt337+' || v || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v, p_name) on conflict (id) do nothing;
  update public.profiles set onboarded_at = now() where id = v;
  insert into public.age_checks (user_id, birth_date, passed, min_age) values (v, date '1990-01-01', true, 18)
  on conflict (user_id) do update set passed = true;
  insert into public.wallets (user_id) values (v) on conflict (user_id) do nothing;
  if p_payee then
    perform public.plan_b_save_payee(v, 'simulated', 'acc_' || v, 'active', 'upi', 'UPI ••••@okaxis');
  end if;
  return v;
end;
$$;

-- A Hunt, posted as the customer.
create or replace function pg_temp.hunt(p_poster uuid, p_title text) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  perform pg_temp.become(p_poster);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, loc_lat, loc_lng, hunt_window, hunt_needs)
  values (p_poster, 'local_intel', p_title, 50000, 120, 17.448312, 78.391544, '2h', array['place']) returning id into v;
  perform pg_temp.as_operator();
  return v;
end;
$$;

create or replace function pg_temp.find(p_finder uuid, p_task uuid, p_place text) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  perform pg_temp.become(p_finder);
  select f.id into v from public.hunt_send_find(p_task, null, p_place, 17.45, 78.39, '₹120', null) f;
  perform pg_temp.as_operator();
  return v;
end;
$$;

create or replace function pg_temp.accept_sql(p_find uuid) returns text
language sql as $$ select format('select public.hunt_accept_find(%L)', p_find); $$;

-- What the customer's app is sent for one find.
create or replace function pg_temp.seen(p_user uuid, p_task uuid, p_find uuid) returns jsonb
language plpgsql as $$
declare
  v jsonb;
begin
  perform pg_temp.become(p_user);
  select to_jsonb(f) into v from public.hunt_finds_for_task(p_task) f where f.id = p_find;
  perform pg_temp.as_operator();
  return v;
end;
$$;

-- The payment company reports the money for the task's unpaid hold.
create or replace function pg_temp.pay(p_task uuid) returns text
language plpgsql as $$
declare
  v_hold public.task_holds;
begin
  perform pg_temp.as_operator();
  select * into v_hold from public.task_holds where task_id = p_task and status = 'awaiting_payment';
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/' || v_hold.id);
  return public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor);
end;
$$;

create or replace function pg_temp.note(p_user uuid, p_task uuid, p_kind text) returns text
language sql as $$
  select string_agg(title || ' / ' || body, ' || ') from public.notifications
   where user_id = p_user and task_id = p_task and kind = p_kind;
$$;

do $$
declare
  v_cust  uuid;
  v_f1    uuid;
  v_f2    uuid;
  v_noupi uuid;
  v_task  uuid;
  v_a     uuid;
  v_b     uuid;
  v_hold  public.task_holds;
  v_row   public.tasks;
  v_seen  jsonb;
  v_err   text;
  v_n     integer;
begin
  perform pg_temp.as_operator();
  insert into public.settings (key, value) values ('new_account_days', '0'::jsonb), ('new_account_tasks', '0'::jsonb)
  on conflict (key) do update set value = excluded.value;
  update public.settings set value = 'false'::jsonb where key in ('task_alerts_on', 'money_paused');
  update public.settings set value = to_jsonb('plan_b'::text) where key = 'money_flow';
  update public.settings set value = to_jsonb('simulated'::text) where key = 'money_provider';

  v_cust  := pg_temp.person('Hunt Customer');
  v_f1    := pg_temp.person('Finder One');
  v_f2    := pg_temp.person('Finder Two');
  v_noupi := pg_temp.person('Finder NoUpi', false);

  -- ---- 1. post, find, accept ------------------------------------------------------------------------
  v_task := pg_temp.hunt(v_cust, 'hunt337 one');
  v_a := pg_temp.find(v_f1, v_task, 'Apollo Pharmacy');
  v_b := pg_temp.find(v_f2, v_task, 'MedPlus');
  assert not exists (select 1 from public.task_holds where task_id = v_task), '1: nothing is owed for posting or finding';
  v_err := pg_temp.err_as(v_f1, pg_temp.accept_sql(v_a));
  assert v_err like 'Only the person who posted%', format('1: a finder cannot accept, got %s', v_err);
  v_err := pg_temp.err_as(v_cust, pg_temp.accept_sql(v_a));
  assert v_err is null, format('1: accepting works, got %s', v_err);
  select * into v_row from public.tasks where id = v_task;
  select * into v_hold from public.task_holds where task_id = v_task;
  assert v_row.status = 'LOCKED' and v_row.funded_at is null, format('1: hired, not paid, got %s', v_row.status);
  assert v_hold.status = 'awaiting_payment' and v_hold.offer_minor = 50000 and v_hold.worker_id = v_f1,
    '1: the normal hold at the reward, for this finder';
  v_seen := pg_temp.seen(v_cust, v_task, v_a);
  assert v_seen ->> 'status' = 'waiting' and not (v_seen ->> 'unlocked')::boolean and v_seen ->> 'place_name' is null
     and v_seen ->> 'lat' is null and v_seen ->> 'price_note' is null, format('1: the find is still hidden, got %s', v_seen);
  assert pg_temp.seen(v_cust, v_task, v_b) ->> 'status' = 'pending', '1: the other find stays pending';
  assert not exists (select 1 from public.task_proofs where task_id = v_task), '1: no proof before the payment';
  assert pg_temp.note(v_f1, v_task, 'hunt_accepted') like 'Your find was chosen! / % chose your find for % at %. Waiting for the customer to pay.', '1: the finder is told once, in the win words (338)';
  assert pg_temp.note(v_f1, v_task, 'picked') is null and pg_temp.note(v_cust, v_task, 'quote') is null,
    '1: no offer or hire notices on a Hunt';

  -- ---- 2. double tap, second find, declining, hiring directly ----------------------------------------
  v_err := pg_temp.err_as(v_cust, pg_temp.accept_sql(v_a));
  assert v_err is null, format('2: a second tap is the same answer, got %s', v_err);
  select count(*) into v_n from public.task_holds where task_id = v_task;
  assert v_n = 1, format('2: one hold, got %s', v_n);
  v_err := pg_temp.err_as(v_cust, pg_temp.accept_sql(v_b));
  assert v_err like 'You already accepted another find.%', format('2: one find at a time, got %s', v_err);
  v_err := pg_temp.err_as(v_cust, format('select public.hunt_decline_find(%L, ''not_it'')', v_a));
  assert v_err like 'You accepted this find.%', format('2: the accepted find cannot be declined, got %s', v_err);

  -- ---- 3. the payment opens the find ----------------------------------------------------------------
  assert pg_temp.pay(v_task) = 'held', '3: the payment is held';
  select * into v_row from public.tasks where id = v_task;
  assert v_row.status = 'WORK_DONE' and v_row.auto_complete_at > now() + interval '1 day' and v_row.funded_minor = v_hold.charged_minor,
    format('3: paid and waiting for approval, got %s', v_row.status);
  v_seen := pg_temp.seen(v_cust, v_task, v_a);
  assert v_seen ->> 'status' = 'accepted' and v_seen ->> 'place_name' = 'Apollo Pharmacy' and v_seen ->> 'lat' is not null,
    format('3: the find is open, got %s', v_seen);
  v_seen := pg_temp.seen(v_cust, v_task, v_b);
  assert v_seen ->> 'status' = 'closed' and v_seen ->> 'place_name' is null, '3: the other find closed, still hidden';
  assert (select summary from public.task_proofs where task_id = v_task and worker_id = v_f1) like 'Hunt find: Apollo Pharmacy%Pin: 17.45%',
    '3: the find is the proof of work';
  assert pg_temp.note(v_f2, v_task, 'hunt_closed') is not null, '3: the other finder is told';
  assert pg_temp.note(v_f1, v_task, 'funded') like '%paid for your find / %TaskDrop holds your money%',
    format('3: the finder is told it is paid, got %s', pg_temp.note(v_f1, v_task, 'funded'));
  assert pg_temp.note(v_cust, v_task, 'payment_held') like 'Paid. Your find is open / %',
    format('3: the customer is told it is open, got %s', pg_temp.note(v_cust, v_task, 'payment_held'));
  assert pg_temp.note(v_cust, v_task, 'started') is null and pg_temp.note(v_cust, v_task, 'submitted') is null, '3: no work notices';
  assert current_setting('request.jwt.claims', true)::jsonb ->> 'role' = 'service_role'
     and coalesce(current_setting('taskdrop.hunt_accept', true), '') = '', '3: the caller is itself again';
  assert public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor) = 'already',
    '3: the same payment again changes nothing';
  assert not private.hunt_open_paid(v_task), '3: opening again does nothing';
  assert (select status from public.task_holds where id = v_hold.id) = 'held', '3: nothing is released yet';
  assert not private.user_working_task(v_task, v_f1), '3: a finder never gets the exact address';
  v_err := pg_temp.err_as(v_cust, format('select public.request_revision(%L, ''again'')', v_task));
  assert v_err like 'A find cannot be sent back.%', format('3: no changes on a find, got %s', v_err);
  v_err := pg_temp.err_as(v_cust, format('select public.cancel_task(%L)', v_task));
  assert v_err is not null, '3: no cancelling for a refund once the find is open';

  -- ---- 4. approve -----------------------------------------------------------------------------------
  v_err := pg_temp.err_as(v_cust, format('select public.confirm_release(%L)', v_task));
  assert v_err is null, format('4: approving works, got %s', v_err);
  assert (select status from public.tasks where id = v_task) = 'COMPLETED'
     and (select status from public.task_holds where id = v_hold.id) = 'release_asked', '4: the money is released the normal way';

  -- ---- 5. a hire that ends unpaid -------------------------------------------------------------------
  v_task := pg_temp.hunt(v_cust, 'hunt337 two');
  v_a := pg_temp.find(v_noupi, v_task, 'Apollo Pharmacy');
  v_b := pg_temp.find(v_f2, v_task, 'MedPlus');
  v_err := pg_temp.err_as(v_cust, pg_temp.accept_sql(v_a));
  assert v_err is null, format('5: a finder with no UPI can be accepted, got %s', v_err);
  assert pg_temp.note(v_noupi, v_task, 'payee_needed') like 'Your find was chosen! / % chose your find for % at %. Add your UPI or bank so they can pay you.'
     and pg_temp.note(v_noupi, v_task, 'hunt_accepted') is null, '5: one notice, about the UPI';
  select * into v_hold from public.task_holds where task_id = v_task;
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/late');
  v_err := pg_temp.err_as(v_cust, format('select public.plan_b_drop_unpaid_hire(%L)', v_task));
  assert v_err is null, format('5: choosing again works, got %s', v_err);
  assert (select status from public.tasks where id = v_task) = 'OPEN'
     and not exists (select 1 from public.bids where task_id = v_task)
     and not exists (select 1 from public.assignments where task_id = v_task), '5: open again, with no offer left on it';
  assert pg_temp.note(v_noupi, v_task, 'hire_dropped') like '%want to look at the other finds%', '5: told in a Hunt''s words';
  v_seen := pg_temp.seen(v_cust, v_task, v_a);
  assert v_seen ->> 'status' = 'pending' and v_seen ->> 'decided_at' is not null and v_seen ->> 'place_name' is null,
    format('5: the find is pending again and hidden, got %s', v_seen);
  assert public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor) = 'refund',
    '5: a late payment goes back';
  assert (select status from public.hunt_finds where id = v_a) = 'pending', '5: and opens nothing';

  -- The same find again, then the day passes without a payment.
  v_err := pg_temp.err_as(v_cust, pg_temp.accept_sql(v_a));
  assert v_err is null, format('5: the same find can be accepted again, got %s', v_err);
  update public.task_holds set expires_at = now() - interval '1 minute' where task_id = v_task and status = 'awaiting_payment';
  -- 408: the late payment above is still on its way back, and no timer touches a task with money on it.
  perform public.plan_b_expire_unpaid();
  assert (select status from public.tasks where id = v_task) = 'LOCKED', '5: not reopened while a refund is on its way';
  assert public.plan_b_record_move(v_hold.id, 'refund', true, 'ref_late', 'test') = 'refunded', '5: the late payment is back';
  perform public.plan_b_expire_unpaid();
  assert (select status from public.tasks where id = v_task) = 'OPEN', '5: expired, open again';
  assert pg_temp.note(v_cust, v_task, 'hire_expired') like 'The find was not paid for / %'
     and pg_temp.note(v_noupi, v_task, 'hire_expired') like 'Your find was not paid for / %', '5: both told in a Hunt''s words';

  -- The finder leaves; the customer takes the other find and pays for it.
  v_err := pg_temp.err_as(v_cust, pg_temp.accept_sql(v_a));
  assert v_err is null, format('5: accepted a third time, got %s', v_err);
  v_err := pg_temp.err_as(v_noupi, format('select public.cancel_task(%L)', v_task));
  assert v_err is null, format('5: the finder can leave, got %s', v_err);
  assert pg_temp.note(v_cust, v_task, 'reopened') like '%so you can accept another find%',
    format('5: the customer is told, got %s', pg_temp.note(v_cust, v_task, 'reopened'));
  v_err := pg_temp.err_as(v_cust, pg_temp.accept_sql(v_b));
  assert v_err is null and pg_temp.pay(v_task) = 'held', format('5: the other find is paid, got %s', v_err);
  assert (select status from public.hunt_finds where id = v_b) = 'accepted'
     and (select status from public.hunt_finds where id = v_a) = 'closed', '5: the paid find opens, the first one closes';

  -- ---- 6. the last day to accept --------------------------------------------------------------------
  v_task := pg_temp.hunt(v_cust, 'hunt337 three');
  v_a := pg_temp.find(v_f1, v_task, 'Apollo Pharmacy');
  update public.tasks set hunt_until = now() - interval '25 hours', due_at = now() - interval '25 hours' where id = v_task;
  v_err := pg_temp.err_as(v_cust, pg_temp.accept_sql(v_a));
  assert v_err = 'This Hunt has ended', format('6: a day after the end it is over, got %s', v_err);
  update public.tasks set hunt_until = now() - interval '23 hours', due_at = now() - interval '23 hours' where id = v_task;
  v_err := pg_temp.err_as(v_cust, pg_temp.accept_sql(v_a));
  assert v_err is null, format('6: within the day it works, got %s', v_err);
  v_err := pg_temp.err_as(v_cust, format('select public.plan_b_drop_unpaid_hire(%L)', v_task));
  update public.tasks set hunt_until = now() - interval '47 hours', due_at = now() - interval '47 hours' where id = v_task;
  v_err := coalesce(v_err, pg_temp.err_as(v_cust, pg_temp.accept_sql(v_a)));
  assert v_err is null, format('6: an unpaid hire gives a new day, got %s', v_err);
  v_err := pg_temp.err_as(v_cust, format('select public.plan_b_drop_unpaid_hire(%L)', v_task));
  update public.tasks set hunt_until = now() - interval '8 days', due_at = now() - interval '8 days' where id = v_task;
  v_err := coalesce(v_err, pg_temp.err_as(v_cust, pg_temp.accept_sql(v_a)));
  assert v_err = 'This Hunt has ended', format('6: but never more than a week, got %s', v_err);

  -- ---- 7. a find that cannot open never loses the payment -------------------------------------------
  v_task := pg_temp.hunt(v_cust, 'hunt337 four');
  v_a := pg_temp.find(v_f1, v_task, 'Apollo Pharmacy');
  v_err := pg_temp.err_as(v_cust, pg_temp.accept_sql(v_a));
  assert v_err is null, format('7: accepted, got %s', v_err);
  update public.hunt_finds set finder_id = v_f2 where id = v_a;  -- broken on purpose
  assert pg_temp.pay(v_task) = 'held', '7: the payment is recorded all the same';
  select * into v_row from public.tasks where id = v_task;
  assert v_row.status = 'LOCKED' and v_row.funded_at is not null, '7: paid, not open';
  assert pg_temp.note(v_cust, v_task, 'payment_held') like '%Open the find%', '7: the customer is told what to do';
  update public.hunt_finds set finder_id = v_f1 where id = v_a;
  v_err := pg_temp.err_as(v_cust, pg_temp.accept_sql(v_a));
  assert v_err is null and (select status from public.tasks where id = v_task) = 'WORK_DONE'
     and (select status from public.hunt_finds where id = v_a) = 'accepted', format('7: "Open the find" opens it, got %s', v_err);

  -- ---- 8. a suspended finder, and hiring around the finds -------------------------------------------
  v_task := pg_temp.hunt(v_cust, 'hunt337 five');
  v_a := pg_temp.find(v_f2, v_task, 'MedPlus');
  v_err := pg_temp.err_as(v_cust, pg_temp.accept_sql(v_a));
  assert v_err is null, format('8: accepted, got %s', v_err);
  insert into public.user_suspensions (user_id, reason) values (v_f2, 'hunt337');
  assert (select status from public.tasks where id = v_task) = 'OPEN', '8: open again';
  v_err := pg_temp.err_as(v_cust, pg_temp.accept_sql(v_a));
  assert v_err = 'This worker cannot be hired right now.', format('8: a suspended finder cannot be accepted, got %s', v_err);
  v_err := pg_temp.err_as(v_f1, format(
    'insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (%L, %L, 50000, 60)', v_task, v_f1));
  assert v_err is not null, format('8: a Hunt takes no offers, got %s', v_err);

  -- ---- 9. promoting ---------------------------------------------------------------------------------
  v_err := pg_temp.err_as(v_cust, format('select public.start_promotion(%L, 3, 24000)', v_task));
  assert v_err is null, format('9: a running Hunt can be promoted, got %s', v_err);
  v_task := pg_temp.hunt(v_cust, 'hunt337 six');
  update public.tasks set hunt_until = now() - interval '1 hour' where id = v_task;
  v_err := pg_temp.err_as(v_cust, format('select public.start_promotion(%L, 3, 24000)', v_task));
  assert v_err = 'This Hunt has ended, so it cannot be promoted', format('9: an ended one cannot, got %s', v_err);

  raise notice 'hunt_pay_per_task_337: all good';
end $$;

rollback;
