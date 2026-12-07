-- Only the important notices (migration 336, plan 1.38 E):
--   1. a kind that is not important is written but its owner cannot read it, and it is never pushed; an unknown kind is;
--   2. bell-only kinds are readable and not pushed; flash drops follow the "new tasks" switch once chosen;
--   3. one task, one live notice; problem reports, questions and the missing UPI are not closed by mistake;
--   4. one unread work alert at a time, emergencies apart;
--   5. two notices of one event keep one; a receipt for your own action arrives read; a read notice is not pushed.
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/important_notices_336.test.sql

begin;

create or replace function pg_temp.person() returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'notices336+' || v || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v, 'Notices test') on conflict (id) do nothing;
  return v;
end;
$$;

-- One notice, p_min minutes after the first; every step of this test is one transaction, so now() stands still.
create or replace function pg_temp.say(p_user uuid, p_kind text, p_task uuid, p_min integer, p_title text default 'x')
returns uuid language sql as $$
  insert into public.notifications (user_id, kind, title, task_id, created_at)
  values (p_user, p_kind, p_title, p_task, now() - interval '1 day' + make_interval(mins => p_min)) returning id;
$$;

-- The unread kinds of one person, as the bell would count them.
create or replace function pg_temp.unread(p_user uuid, p_task uuid default null) returns text language sql as $$
  select coalesce(string_agg(kind, ',' order by created_at, kind), '') from public.notifications
   where user_id = p_user and read_at is null and (p_task is null or task_id = p_task);
$$;

do $$
declare
  v_a    uuid := pg_temp.person();
  v_b    uuid := pg_temp.person();
  v_task uuid;
  v_two  uuid;
  v_n    uuid;
  v_seen text;
begin
  insert into public.settings (key, value) values ('push_via_inngest', 'true')
  on conflict (key) do update set value = excluded.value;
  insert into public.push_tokens (user_id, token) values (v_b, 'ExponentPushToken[notices336-' || v_b || ']');
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_a, 'services', 'Notices one', 10000, 60) returning id into v_task;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_a, 'services', 'Notices two', 10000, 60) returning id into v_two;
  delete from public.notifications where user_id in (v_a, v_b);

  -- 1. hidden kinds
  perform pg_temp.say(v_b, 'feedback', null, 0);
  perform pg_temp.say(v_b, 'review', null, 1);
  perform pg_temp.say(v_b, 'announcement', null, 2);
  perform pg_temp.say(v_b, 'some_new_kind', null, 3);
  perform set_config('request.jwt.claims', json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  select string_agg(kind, ',' order by created_at) into v_seen from public.notifications;
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  assert v_seen = 'announcement,some_new_kind', 'FAIL: the owner reads: ' || coalesce(v_seen, 'nothing');
  assert not private.push_allowed(v_b, 'promotion_live') and private.push_allowed(v_b, 'some_new_kind')
     and private.push_allowed(v_b, 'promotion_payment_kept') and private.push_allowed(v_b, 'review_reminder'),
    'FAIL: push must follow the list, and an unknown kind is important';
  delete from public.notifications where user_id = v_b;

  -- 2. bell only, and the "new tasks" switch
  assert private.notification_important('offer_not_picked') and not private.push_allowed(v_b, 'offer_not_picked'),
    'FAIL: not picked is in the bell and not on the phone';
  assert private.push_allowed(v_b, 'flash_drop'), 'FAIL: a flash drop is pushed while nothing was chosen';
  insert into public.notification_settings (user_id, alerts_on) values (v_b, false);
  assert not private.push_allowed(v_b, 'flash_drop'), 'FAIL: new tasks switched off still pushes a flash drop';
  perform pg_temp.say(v_b, 'flash_drop', v_task, 0);
  assert pg_temp.unread(v_b) = '', 'FAIL: new tasks switched off still counts a flash drop';
  delete from public.notification_settings where user_id = v_b;
  delete from public.notifications where user_id = v_b;

  -- 3. one task, one live notice (the customer)
  perform pg_temp.say(v_a, 'question', v_task, 0);
  perform pg_temp.say(v_a, 'quote', v_task, 1);
  perform pg_temp.say(v_a, 'quote', v_task, 2);
  perform pg_temp.say(v_a, 'quote', v_two, 3);
  assert pg_temp.unread(v_a, v_task) = 'question,quote', 'FAIL: two offers count as one: ' || pg_temp.unread(v_a, v_task);
  perform pg_temp.say(v_a, 'invite_declined', v_task, 4);
  assert pg_temp.unread(v_a, v_task) like 'question,quote%', 'FAIL: a hidden notice closed an offer';
  delete from public.notifications where user_id = v_a and kind = 'invite_declined';
  perform pg_temp.say(v_a, 'payment_held', v_task, 5);
  perform pg_temp.say(v_a, 'started', v_task, 6);
  perform pg_temp.say(v_a, 'dispute', v_task, 7);
  perform pg_temp.say(v_a, 'cancelled', v_task, 8);
  perform pg_temp.say(v_a, 'money_refunded', v_task, 9);
  assert pg_temp.unread(v_a, v_task) = 'question,dispute,money_refunded',
    'FAIL: progress closes progress, never a problem report: ' || pg_temp.unread(v_a, v_task);
  assert pg_temp.unread(v_a, v_two) = 'quote', 'FAIL: another task was touched';
  perform pg_temp.say(v_a, 'money_refunded', v_two, 10);
  assert pg_temp.unread(v_a, v_two) = 'quote,money_refunded', 'FAIL: a late refund closed a new offer';

  -- ... and the worker
  perform pg_temp.say(v_b, 'picked', v_task, 0);
  perform pg_temp.say(v_b, 'payee_needed', v_task, 1);
  perform pg_temp.say(v_b, 'date_changed', v_task, 2);
  assert pg_temp.unread(v_b) = 'payee_needed,date_changed', 'FAIL: a new date closed the missing UPI: ' || pg_temp.unread(v_b);
  perform pg_temp.say(v_b, 'funded', v_task, 3);
  assert pg_temp.unread(v_b) = 'funded', 'FAIL: paid must close the rest: ' || pg_temp.unread(v_b);
  perform pg_temp.say(v_b, 'message', v_task, 4);
  perform pg_temp.say(v_b, 'message', v_task, 20);
  assert pg_temp.unread(v_b) = 'funded,message', 'FAIL: one unread message notice a chat: ' || pg_temp.unread(v_b);
  perform pg_temp.say(v_b, 'task_invite', v_two, 21);
  perform pg_temp.say(v_b, 'invite_lost', v_two, 22);
  assert not exists (select 1 from public.notifications where user_id = v_b and kind = 'task_invite' and read_at is null),
    'FAIL: an invite somebody else took is still live';
  assert (select count(*) from public.notifications where user_id = v_b) = 8, 'FAIL: a row was deleted';
  delete from public.notifications where user_id = v_b;

  -- 4. work alerts
  perform pg_temp.say(v_b, 'task_alert', v_task, 0, 'Emergency near you');
  perform pg_temp.say(v_b, 'task_alert', v_task, 1, 'New task near you');
  perform pg_temp.say(v_b, 'promoted_task', v_two, 2, 'Promoted task 2 km from you');
  assert pg_temp.unread(v_b) = 'task_alert,promoted_task', 'FAIL: one work alert and the emergency: ' || pg_temp.unread(v_b);
  assert exists (select 1 from public.notifications where user_id = v_b and read_at is null and title like 'Emergency%'),
    'FAIL: the emergency was closed';
  delete from public.notifications where user_id = v_b;

  -- 5. one event, two notices (the same moment), in either order
  perform pg_temp.say(v_b, 'cancel_fine', v_task, 0);
  perform pg_temp.say(v_b, 'cancelled', v_task, 0);
  assert pg_temp.unread(v_b) = 'cancel_fine', 'FAIL: cancelled twice: ' || pg_temp.unread(v_b);
  perform pg_temp.say(v_b, 'cancelled', v_two, 0);
  perform pg_temp.say(v_b, 'admin_cancelled', v_two, 0);
  assert pg_temp.unread(v_b, v_two) = 'admin_cancelled', 'FAIL: cancelled by the team twice: ' || pg_temp.unread(v_b, v_two);
  delete from public.notifications where user_id = v_b;

  -- A closed notice is not pushed; its closer is.
  v_n := pg_temp.say(v_b, 'picked', v_task, 0);
  assert jsonb_array_length(public.push_job_load(v_n)) = 1, 'FAIL: a live notice is pushed';
  perform pg_temp.say(v_b, 'payee_needed', v_task, 0);
  assert jsonb_array_length(public.push_job_load(v_n)) = 0, 'FAIL: a closed notice is still pushed';
  v_n := pg_temp.say(v_b, 'released', v_task, 1);
  perform pg_temp.say(v_b, 'money_released', v_task, 2);
  assert jsonb_array_length(public.push_job_load(v_n)) = 1, 'FAIL: "approved" lost its push to a bell-only notice';

  -- Your own cancel arrives read; the same from someone else does not.
  delete from public.notifications where user_id = v_b;
  perform set_config('request.jwt.claims', json_build_object('sub', v_b)::text, true);
  perform private.notify(v_b, 'cancelled', 'Task cancelled', 'x', v_task);
  assert pg_temp.unread(v_b) = '', 'FAIL: your own cancel is news to you';
  perform set_config('request.jwt.claims', json_build_object('sub', v_a)::text, true);
  perform private.notify(v_b, 'cancelled', 'Task cancelled', 'x', v_two);
  assert pg_temp.unread(v_b) = 'cancelled', 'FAIL: the customer''s cancel must reach the worker';
end;
$$;

rollback;
