-- Migration 333 (plan 1.36): the parts around a task.
--
--   1. a repeat keeps its price unit and kind, and never follows a reported problem or a suspended customer;
--   2. an emergency alert goes out at night to people who are awake, and never after its time;
--   3. no new Hunt, find or Hunt promotion under pay per task;   4. a hire does not end a paid promotion;
--   5. a payee change is told once;   7. the worker of a cancelled task still reads the chat;
--   8. a split counts what the worker really got;   9. who a new task may name;   10. Flash Drop skips blocked people.
--
-- The payment company is played by the service-role calls the money function makes. One transaction, rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/around_task_logic_333.test.sql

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

create or replace function pg_temp.person(p_name text, p_lat double precision default null, p_lng double precision default null,
                                          p_skills text[] default '{}') returns uuid
language plpgsql as $$
declare
  v uuid := gen_random_uuid();
begin
  perform pg_temp.as_operator();
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'logic333+' || v || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v, p_name) on conflict (id) do nothing;
  update public.profiles
     set onboarded_at = now(), last_seen_at = now(), loc_lat = p_lat, loc_lng = p_lng, skills = p_skills
   where id = v;
  insert into public.wallets (user_id) values (v) on conflict (user_id) do nothing;
  return v;
end;
$$;

create or replace function pg_temp.task(p_poster uuid, p_title text, p_flag text default 'none', p_category text default null)
returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  perform pg_temp.as_operator();
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, kind, flag, category)
  values (p_poster, 'services', p_title, 100000, 240, 'request', p_flag::public.task_flag, p_category) returning id into v;
  return v;
end;
$$;

-- Offer, hire and pay through the real functions. Returns the hold.
create or replace function pg_temp.hired(p_poster uuid, p_worker uuid, p_task uuid) returns uuid
language plpgsql as $$
declare
  v_bid  uuid;
  v_hold public.task_holds;
begin
  perform pg_temp.as_operator();
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (p_task, p_worker, 100000, 240) returning id into v_bid;
  perform pg_temp.become(p_poster);
  perform public.lock_bid(v_bid, 'one_time', 100000);
  perform pg_temp.as_operator();
  select * into v_hold from public.task_holds where task_id = p_task and status = 'awaiting_payment';
  perform public.plan_b_set_order(v_hold.id, 'order_' || v_hold.id, 'https://checkout.test/' || v_hold.id);
  assert public.plan_b_mark_paid('order_' || v_hold.id, 'pay_' || v_hold.id, 'tr_' || v_hold.id, v_hold.charged_minor) = 'held',
    'the payment is held';
  return v_hold.id;
end;
$$;

do $$
declare
  v_poster uuid;
  v_worker uuid;
  v_other  uuid;
  v_admin  uuid;
  v_task   uuid;
  v_hunt   uuid;
  v_hold   uuid;
  v_next   public.tasks;
  v_promo  public.task_promotions;
  v_got    bigint;
  v_seen   integer;
  v_err    text;
begin
  perform pg_temp.as_operator();
  insert into public.settings (key, value) values ('new_account_days', '0'::jsonb), ('new_account_tasks', '0'::jsonb)
  on conflict (key) do update set value = excluded.value;
  update public.settings set value = 'false'::jsonb where key in ('task_alerts_on', 'money_paused');
  update public.settings set value = to_jsonb('wallet'::text) where key = 'money_flow';
  update public.settings set value = to_jsonb('simulated'::text) where key = 'money_provider';

  v_poster := pg_temp.person('Logic Customer');
  v_worker := pg_temp.person('Asha Logic');
  v_other  := pg_temp.person('Bala Logic');
  v_admin  := pg_temp.person('Logic Admin');
  insert into public.user_roles (user_id, role) values (v_admin, 'admin') on conflict do nothing;

  -- ---- 1. repeat ---------------------------------------------------------------------------------------------------
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, kind, price_unit, price_qty, idea_kind, repeat_every)
  values (v_poster, 'services', 'logic333 weekly', 200000, 240, 'request', 'hour', 4, 'many_hands', 'week') returning id into v_task;
  update public.tasks set status = 'COMPLETED', completed_at = now() where id = v_task;
  select * into v_next from public.tasks where repeated_from = v_task;
  assert v_next.price_unit = 'hour' and v_next.price_qty = 4 and v_next.idea_kind = 'many_hands',
    format('1: the copy keeps its unit, count and kind, got %s %s %s', v_next.price_unit, v_next.price_qty, v_next.idea_kind);
  assert (select body from public.notifications where task_id = v_next.id and user_id = v_poster and kind = 'repeat_posted')
         like '%It is open to everyone.', '1: the notice says it is open to everyone, with no first-10-minutes promise';
  v_err := pg_temp.err_as(v_poster, format('select public.set_task_repeat(%L, null)', v_task));
  assert v_err = 'This task can no longer be changed', format('1: a finished task has no repeat switch, got %s', v_err);

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, kind, repeat_every)
  values (v_poster, 'services', 'logic333 reported', 100000, 240, 'request', 'week') returning id into v_task;
  update public.tasks set status = 'DISPUTED' where id = v_task;
  update public.tasks set status = 'COMPLETED', completed_at = now() where id = v_task;
  assert not exists (select 1 from public.tasks where repeated_from = v_task), '1: no repeat after a reported problem';

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, kind, repeat_every)
  values (v_poster, 'services', 'logic333 suspended', 100000, 240, 'request', 'week') returning id into v_task;
  update auth.users set banned_until = now() + interval '1 day' where id = v_poster;
  update public.tasks set status = 'COMPLETED', completed_at = now() where id = v_task;
  assert not exists (select 1 from public.tasks where repeated_from = v_task), '1: no repeat for a suspended customer';
  update auth.users set banned_until = null where id = v_poster;

  -- ---- 3. Hunts under pay per task ---------------------------------------------------------------------------------
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, hunt_window, hunt_needs)
  values (v_poster, 'local_intel', 'logic333 old hunt', 50000, 120, '2h', array['price']) returning id into v_hunt;
  update public.settings set value = to_jsonb('plan_b'::text) where key = 'money_flow';
  v_err := pg_temp.err_as(v_poster, format(
    'insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, hunt_window, hunt_needs)
     values (%L, ''local_intel'', ''logic333 new hunt'', 50000, 120, ''2h'', array[''price''])', v_poster));
  assert v_err like 'Hunts are paused for now. Post it as a normal task%', format('3: a new Hunt is refused, got %s', v_err);
  v_err := pg_temp.err_as(v_other, format('select public.hunt_send_find(%L, null, null, null, null, ''100'', null)', v_hunt));
  assert v_err = 'Hunts are paused for now, so this one is not taking finds.', format('3: a find is refused, got %s', v_err);
  v_err := pg_temp.err_as(v_poster, format('select public.start_promotion(%L, 3, 24000)', v_hunt));
  assert v_err = 'Hunts are paused for now, so this one cannot be promoted', format('3: promoting a Hunt is refused, got %s', v_err);
  perform pg_temp.become(v_poster);
  select count(*) into v_seen from public.tasks where id = v_hunt;
  perform pg_temp.as_operator();
  assert v_seen = 1, '3: an old Hunt can still be read';

  -- ---- 5. the worker's UPI or bank changed status -------------------------------------------------------------------
  perform public.plan_b_save_payee(v_worker, 'simulated', 'acc_' || v_worker, 'pending', 'upi', 'UPI ••••@okaxis');
  assert not exists (select 1 from public.notifications where user_id = v_worker and kind = 'payee_status'),
    '5: the first set-up is answered on the screen, not by a notification';
  perform public.plan_b_payee_status('simulated', 'acc_' || v_worker, 'active');
  perform public.plan_b_payee_status('simulated', 'acc_' || v_worker, 'active');
  select count(*) into v_seen from public.notifications where user_id = v_worker and kind = 'payee_status';
  assert v_seen = 1, format('5: ready is told once, got %s', v_seen);

  v_task := pg_temp.task(v_poster, 'logic333 unpaid');
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task, v_worker, 100000, 240);
  perform pg_temp.become(v_poster);
  perform public.lock_bid((select id from public.bids where task_id = v_task), 'one_time', 100000);
  perform pg_temp.as_operator();
  perform public.plan_b_payee_status('simulated', 'acc_' || v_worker, 'rejected', 'name mismatch');
  perform public.plan_b_payee_status('simulated', 'acc_' || v_worker, 'rejected', 'name mismatch');
  select count(*) into v_seen from public.notifications where user_id = v_worker and kind = 'payee_status';
  assert v_seen = 2, format('5: not accepted is told once, got %s in all', v_seen);
  select count(*) into v_seen from public.notifications where user_id = v_poster and kind = 'payee_waiting' and task_id = v_task;
  assert v_seen = 1, format('5: the customer waiting to pay is told once, got %s', v_seen);
  perform public.plan_b_payee_status('simulated', 'acc_' || v_worker, 'active');
  perform public.plan_b_save_payee(v_worker, 'simulated', 'acc_' || v_worker, 'active', 'upi', 'UPI ••••@okicici');
  assert (select count(*) from public.notifications where user_id = v_worker and kind = 'payee_status' and title like '%were changed') = 1,
    'FAIL 5: replacing working details must always be told to the account owner';

  -- ---- 4. a hire does not end a paid promotion; 7. the chat of a cancelled task ---------------------------------------
  update public.settings set value = '[1, 3, 7]'::jsonb where key = 'promotion_durations_days';
  v_task := pg_temp.task(v_poster, 'logic333 promoted');
  perform pg_temp.become(v_poster);
  v_promo := public.start_promotion(v_task, 3, 24000);
  perform pg_temp.as_operator();
  update public.task_promotions set status = 'active', starts_at = now(), ends_at = now() + interval '3 days' where id = v_promo.id;
  perform pg_temp.hired(v_poster, v_worker, v_task);
  perform public.settle_finished_campaigns();
  assert (select status from public.task_promotions where id = v_promo.id) = 'active', '4: a hire leaves the promotion running';
  perform pg_temp.become(v_other);
  select count(*) into v_seen from public.promoted_live('request', null, null, 10) where task_id = v_task;
  perform pg_temp.as_operator();
  assert v_seen = 0, '4: a hired task is not shown as promoted';

  perform pg_temp.become(v_worker);
  insert into public.messages (task_id, sender_id, body) values (v_task, v_worker, 'On my way tomorrow');
  perform pg_temp.become(v_poster);
  perform public.cancel_task(v_task);
  perform pg_temp.become(v_worker);
  select count(*) into v_seen from public.messages where task_id = v_task and body = 'On my way tomorrow';
  assert v_seen = 1, format('7: the worker of a cancelled task still reads the chat, saw %s', v_seen);
  perform pg_temp.become(v_other);
  select count(*) into v_seen from public.messages where task_id = v_task and body = 'On my way tomorrow';
  perform pg_temp.as_operator();
  assert v_seen = 0, '7: nobody else does';
  v_err := pg_temp.err_as(v_worker, format('insert into public.messages (task_id, sender_id, body) values (%L, %L, ''Hello?'')', v_task, v_worker));
  assert v_err is not null, '7: and nobody writes in it';
  perform public.settle_finished_campaigns();
  assert (select status from public.task_promotions where id = v_promo.id) = 'cancelled', '4: a cancelled task ends its promotion';

  -- ---- 8. a split counts what the worker really got ------------------------------------------------------------------
  v_task := pg_temp.task(v_poster, 'logic333 split');
  v_hold := pg_temp.hired(v_poster, v_worker, v_task);
  perform pg_temp.become(v_worker);
  perform public.start_task(v_task);
  insert into public.task_proofs (task_id, worker_id, summary, files) values (v_task, v_worker, 'Finished part of the work', '[]'::jsonb);
  perform public.mark_work_done(v_task);
  perform pg_temp.become(v_poster);
  perform public.open_dispute(v_task, 'logic333 test: half done');
  perform pg_temp.become(v_admin);
  perform public.admin_resolve_dispute_split(v_task, 40000, 'logic333 test: half the work was done');
  perform pg_temp.become(v_worker);
  v_got := (public.my_streaks() ->> 'weekEarnedMinor')::bigint;
  assert (public.my_stats('worker') ->> 'earnedMinor')::bigint = v_got, '8: both screens say the same';
  perform pg_temp.as_operator();
  assert v_got = (select release_minor from public.task_holds where id = v_hold),
    format('8: a split counts the worker''s real part, got %s', v_got);

  -- ---- 9. who a new task may name ------------------------------------------------------------------------------------
  assert not private.can_notify_helper(v_poster, v_other), '9: a stranger with no skills is not told';
  update public.profiles set skills = array['plumbing'] where id = v_other;
  assert private.can_notify_helper(v_poster, v_other), '9: a worker with a skill can be sent a new task';
  v_task := pg_temp.task(v_poster, 'logic333 open');
  v_err := pg_temp.err_as(v_poster, format('select public.notify_helper_about_task(%L, %L)', v_task, v_other));
  assert v_err = 'You can notify only someone you hired before', format('9: an open task keeps the old rule, got %s', v_err);
  insert into public.blocks (blocker_id, blocked_id) values (v_other, v_poster);
  assert not private.can_notify_helper(v_poster, v_other), '9: never someone who blocked the customer';
end;
$$;

-- ---- 2. emergency alerts, 10. Flash Drop -----------------------------------------------------------------------------
do $$
declare
  v_poster uuid := pg_temp.person('Alert Customer', 12.97, 77.64);
  v_awake  uuid := pg_temp.person('Alert Awake', 12.975, 77.64, array['plumbing']);
  v_asleep uuid := pg_temp.person('Alert Asleep', 12.975, 77.64, array['plumbing']);
  v_blocked uuid := pg_temp.person('Alert Blocked', 12.975, 77.64, array['plumbing']);
  v_task   uuid;
  v_got    uuid[];
  v_note   public.notifications;
  v_state  text;
begin
  update public.profiles set last_seen_at = now() - interval '3 hours' where id = v_asleep;
  insert into public.notification_settings (user_id, alerts_on) values (v_awake, true), (v_asleep, true), (v_blocked, true);
  insert into public.blocks (blocker_id, blocked_id) values (v_blocked, v_poster);

  -- Night all day, and half of all normal tasks are held back.
  update public.settings set value = 'true'::jsonb where key = 'task_alerts_on';
  update public.settings set value = '50'::jsonb where key = 'task_alerts_holdback_pct';
  update public.settings set value = '50'::jsonb where key = 'task_alerts_per_task';
  update public.settings set value = '0'::jsonb where key = 'task_alerts_quiet_from';
  update public.settings set value = '24'::jsonb where key = 'task_alerts_quiet_to';

  v_task := pg_temp.task(v_poster, 'Burst pipe', 'emergency', 'plumbing');
  select array_agg(user_id) into v_got from public.notifications
   where task_id = v_task and kind = 'task_alert' and user_id in (v_awake, v_asleep, v_blocked);
  assert v_got = array[v_awake], format('2: at night only a worker who is awake is told, got %s', v_got);
  select * into v_note from public.notifications where task_id = v_task and kind = 'task_alert' and user_id = v_awake;
  assert v_note.title = 'Emergency: online task' and v_note.body like '%They need help now%',
    format('2: the words say emergency, got %s / %s', v_note.title, v_note.body);

  -- Nobody awake: it waits, and the morning after its time sends nothing.
  update public.profiles set last_seen_at = now() - interval '3 hours' where last_seen_at > now() - interval '3 hours';
  v_task := pg_temp.task(v_poster, 'Second pipe', 'emergency', 'plumbing');
  select state into v_state from private.task_alert_tasks where task_id = v_task;
  assert v_state = 'waiting', format('2: with nobody awake it waits, got %s', v_state);
  update public.tasks set due_at = now() - interval '1 hour', flag = 'none' where id = v_task;
  update public.settings set value = '0'::jsonb where key = 'task_alerts_quiet_to';
  perform private.task_alerts_run(v_task);
  select state into v_state from private.task_alert_tasks where task_id = v_task;
  assert v_state = 'closed' and not exists (select 1 from public.notifications where task_id = v_task and kind = 'task_alert'),
    format('2: an emergency whose time passed is never sent, got %s', v_state);

  -- 10. Flash Drop near all three.
  update public.profiles set last_seen_at = now() where id in (v_awake, v_blocked);
  perform pg_temp.as_operator();
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, loc_lat, loc_lng, kind, assignment_mode, flash_until)
  values (v_poster, 'services', 'Flash pipe', 45000, 240, 12.97, 77.64, 'request', 'auto', now() + interval '30 minutes') returning id into v_task;
  assert exists (select 1 from public.notifications where task_id = v_task and kind = 'flash_drop' and user_id = v_awake),
    '10: a worker nearby hears about a Flash Drop';
  assert not exists (select 1 from public.notifications where task_id = v_task and kind = 'flash_drop' and user_id = v_blocked),
    '10: a worker who blocked the customer does not';
end;
$$;

rollback;
