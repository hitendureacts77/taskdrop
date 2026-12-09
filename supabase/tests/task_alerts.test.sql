-- Notification settings and task alerts (migration 322, review fixes B12 and I13).
--
--   1. Push switches: a switched-off kind is not pushed, money and safety always are, tips are off until
--      switched on; push_job_load leaves a switched-off notification out.
--   2. notification_settings_set refuses bad numbers and keeps each person to their own row.
--   3. Task alerts: a worker who finished that kind of task nearby and was active is told; the customer, a
--      worker too far away, one inactive for 10 days, one who switched off, one paused, a worker who never
--      finished a task (default off) are not; an online task goes by kind only; the push text has no price
--      and no customer name; one per task; the daily cap holds; held back and quiet-hour tasks send nothing.
--   4. The private helpers cannot be called by the app roles; the admin numbers need a full admin.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/task_alerts.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.person(p_lat double precision, p_lng double precision, p_skills text[] default '{}')
returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'alerts322+' || v || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v, 'Alerts test') on conflict (id) do nothing;
  update public.profiles set last_seen_at = now(), loc_lat = p_lat, loc_lng = p_lng, skills = p_skills where id = v;
  return v;
end;
$$;

create or replace function pg_temp.task(p_poster uuid, p_title text, p_cat text, p_lat double precision, p_lng double precision)
returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, loc_lat, loc_lng, loc_label, kind, category)
  values (p_poster, 'services', p_title, 45000, 240, p_lat, p_lng, 'Indiranagar', 'request', p_cat) returning id into v;
  -- 377: the post only queues the task; the every-minute job sends the alerts. Run it now, as that job would.
  if not exists (select 1 from private.task_alert_queue where task_id = v) then
    raise exception 'alerts: a posted task was not queued';
  end if;
  if exists (select 1 from public.notifications where task_id = v and kind = 'task_alert') then
    raise exception 'alerts: a normal task alerted inside the post';
  end if;
  perform private.run_task_alert_queue();
  if exists (select 1 from private.task_alert_queue where task_id = v) then
    raise exception 'alerts: the queue job left the task behind';
  end if;
  return v;
end;
$$;

-- A finished task of this kind for the worker.
create or replace function pg_temp.finished(p_poster uuid, p_worker uuid, p_cat text) returns void
language plpgsql as $$
declare v_task uuid; v_bid uuid;
begin
  v_task := pg_temp.task(p_poster, 'Old ' || p_cat || ' task', p_cat, null, null);
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task, p_worker, 45000, 120)
  returning id into v_bid;
  insert into public.assignments (task_id, bid_id, worker_id, status, escrow_minor)
  values (v_task, v_bid, p_worker, 'released'::public.assignment_status, 45000);
end;
$$;

-- ------------------------------------------------------------------ 1. push switches --
do $$
declare
  v_me uuid := pg_temp.person(null, null);
  v_got jsonb;
begin
  if not private.push_allowed(v_me, 'quote') or not private.push_allowed(v_me, 'message')
     or not private.push_allowed(v_me, 'started') then
    raise exception 'push: offers, messages and updates are on by default';
  end if;
  if private.push_allowed(v_me, 'feedback') then
    raise exception 'push: an idea board notice is pushed';
  end if;

  perform pg_temp.become(v_me);
  v_got := public.notification_settings_set(p_offers => false, p_messages => false, p_updates => false, p_tips => true);
  if (v_got ->> 'offers')::boolean or not (v_got ->> 'tips')::boolean then
    raise exception 'push: set did not answer with the new settings: %', v_got;
  end if;
  begin
    perform public.notification_settings_set(p_alerts_per_day => 4);
    raise exception 'push: 4 alerts a day was accepted';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform public.notification_settings_set(p_pause_days => 3);
    raise exception 'push: a 3 day pause was accepted';
  exception when sqlstate '22023' then null;
  end;
  perform set_config('role', 'postgres', true);

  if private.push_allowed(v_me, 'quote') or private.push_allowed(v_me, 'message') or private.push_allowed(v_me, 'cancelled') then
    raise exception 'push: a switched-off kind is still pushed';
  end if;
  if private.push_allowed(v_me, 'feedback') then
    raise exception 'push: a kind that is not important is pushed because tips are on (336)';
  end if;
  -- Money and safety, and kinds not listed, are always pushed.
  if not private.push_allowed(v_me, 'released') or not private.push_allowed(v_me, 'payment_held')
     or not private.push_allowed(v_me, 'support') or not private.push_allowed(v_me, 'security')
     or not private.push_allowed(v_me, 'some_new_kind') then
    raise exception 'push: money and safety must always be pushed';
  end if;
end;
$$;

-- push_job_load leaves out a switched-off notification.
do $$
declare
  v_me uuid := pg_temp.person(null, null);
  v_n  uuid;
begin
  insert into public.push_tokens (user_id, token) values (v_me, 'ExponentPushToken[alerts322-' || v_me || ']');
  insert into public.notifications (user_id, kind, title, body) values (v_me, 'quote', 'Offer', 'x') returning id into v_n;
  if jsonb_array_length(public.push_job_load(v_n)) <> 1 then
    raise exception 'push_job_load: an allowed push is missing';
  end if;
  insert into public.notification_settings (user_id, push_offers) values (v_me, false);
  if jsonb_array_length(public.push_job_load(v_n)) <> 0 then
    raise exception 'push_job_load: a switched-off push is still loaded';
  end if;
end;
$$;

-- Nobody reads or writes someone else's settings directly.
do $$
declare
  v_a uuid := pg_temp.person(null, null);
  v_b uuid := pg_temp.person(null, null);
  v_n integer;
begin
  insert into public.notification_settings (user_id) values (v_a), (v_b);
  perform pg_temp.become(v_a);
  select count(*) into v_n from public.notification_settings;
  if v_n <> 1 then raise exception 'settings: a person sees % rows, not only their own', v_n; end if;
  begin
    update public.notification_settings set push_offers = false where user_id = v_b;
    raise exception 'settings: a direct write was allowed';
  exception when insufficient_privilege then null;
  end;
  perform set_config('role', 'postgres', true);
end;
$$;

-- ------------------------------------------------------------------ 3. task alerts --
do $$
declare
  v_customer uuid;
  v_near     uuid;  -- finished plumbing, 2 km away, active: told
  v_far      uuid;  -- finished plumbing, 50 km away
  v_asleep   uuid;  -- finished plumbing, last seen 10 days ago
  v_off      uuid;  -- finished plumbing, switched off
  v_paused   uuid;  -- finished plumbing, paused
  v_new      uuid;  -- never finished a task, has the skill: off by default
  v_optin    uuid;  -- never finished a task, has the skill, switched on: told
  v_other    uuid;  -- finished cleaning only, near
  v_task     uuid;
  v_ids      uuid[];
  v_got      uuid[];
  n          public.notifications;
  v_state    text;
begin
  update public.settings set value = '0'::jsonb where key in ('task_alerts_holdback_pct', 'task_alerts_quiet_from', 'task_alerts_quiet_to');
  -- Off while the history is made, so the old tasks alert nobody.
  update public.settings set value = 'false'::jsonb where key = 'task_alerts_on';

  v_customer := pg_temp.person(12.97, 77.64);
  v_near   := pg_temp.person(12.985, 77.64);
  v_far    := pg_temp.person(13.40, 77.64);
  v_asleep := pg_temp.person(12.975, 77.64);
  v_off    := pg_temp.person(12.975, 77.64);
  v_paused := pg_temp.person(12.975, 77.64);
  v_new    := pg_temp.person(12.975, 77.64, array['plumbing']);
  v_optin  := pg_temp.person(12.975, 77.64, array['plumbing']);
  v_other  := pg_temp.person(12.975, 77.64);
  perform pg_temp.finished(v_customer, w, 'plumbing') from unnest(array[v_near, v_far, v_asleep, v_off, v_paused]) w;
  perform pg_temp.finished(v_customer, v_other, 'cleaning');
  update public.profiles set last_seen_at = now() - interval '10 days' where id = v_asleep;
  insert into public.notification_settings (user_id, alerts_on) values (v_off, false), (v_optin, true);
  insert into public.notification_settings (user_id, alerts_paused_until) values (v_paused, now() + interval '1 day');

  update public.settings set value = 'true'::jsonb where key = 'task_alerts_on';
  if not private.task_alerts_on_for(v_near) or private.task_alerts_on_for(v_new) then
    raise exception 'alerts: default should be on after a finished task and off before';
  end if;

  v_task := pg_temp.task(v_customer, 'Fix a leaking kitchen tap', 'plumbing', 12.97, 77.64);
  select array_agg(user_id order by user_id) into v_got from public.notifications where task_id = v_task and kind = 'task_alert';
  if v_got is distinct from (select array_agg(x order by x) from unnest(array[v_near, v_optin]) x) then
    raise exception 'alerts: wrong people told: %', v_got;
  end if;
  select state into v_state from private.task_alert_tasks where task_id = v_task;
  if v_state <> 'sent' then raise exception 'alerts: task state is %, not sent', v_state; end if;

  select * into n from public.notifications where task_id = v_task and user_id = v_near and kind = 'task_alert';
  if n.title <> 'New task near you' then raise exception 'alerts: title is %', n.title; end if;
  if n.body !~ '^"Fix a leaking kitchen tap" in Indiranagar, 2 km away\. Open it to send your offer\.$' then
    raise exception 'alerts: body is %', n.body;
  end if;
  if n.body ~ '₹|Alerts test' then raise exception 'alerts: body shows a price or a name'; end if;

  -- Never twice for one task.
  v_ids := private.task_alerts_run(v_task);
  if cardinality(v_ids) <> 0 then raise exception 'alerts: a task was alerted twice'; end if;

  -- Online task: kind only, no distance. The far worker is told now.
  v_task := pg_temp.task(v_customer, 'Fix a tap over video', 'plumbing', null, null);
  select * into n from public.notifications where task_id = v_task and user_id = v_far and kind = 'task_alert';
  if not found or n.title <> 'New online task for you' or n.body <> '"Fix a tap over video". Open it to send your offer.' then
    raise exception 'alerts: online task wrong: % / %', n.title, n.body;
  end if;

  -- Daily cap: the opt-in worker chose 1 a day and already had one.
  update public.notification_settings set alerts_per_day = 1 where user_id = v_optin;
  v_task := pg_temp.task(v_customer, 'Another tap', 'plumbing', 12.97, 77.64);
  if exists (select 1 from public.notifications where task_id = v_task and user_id = v_optin) then
    raise exception 'alerts: the daily cap of 1 was passed';
  end if;
  if not exists (select 1 from public.notifications where task_id = v_task and user_id = v_near) then
    raise exception 'alerts: the near worker (cap 3) should still be told';
  end if;

  -- Held back: nothing sent, the task is in the fair-test group.
  update public.settings set value = '50'::jsonb where key = 'task_alerts_holdback_pct';
  perform setseed(0.5);
  for i in 1..8 loop
    v_task := pg_temp.task(v_customer, 'Held ' || i, 'cleaning', 12.97, 77.64);
    select state into v_state from private.task_alert_tasks where task_id = v_task;
    if v_state = 'held_back' and exists (select 1 from public.notifications where task_id = v_task and kind = 'task_alert') then
      raise exception 'alerts: a held back task sent alerts';
    end if;
  end loop;
  if not exists (select 1 from private.task_alert_tasks t join public.tasks k on k.id = t.task_id
                  where k.poster_id = v_customer and t.state = 'held_back') then
    raise exception 'alerts: no task was held back at 50%%';
  end if;
  update public.settings set value = '0'::jsonb where key = 'task_alerts_holdback_pct';

  -- Quiet hours all day: the task waits and nothing is sent.
  update public.settings set value = '0'::jsonb where key = 'task_alerts_quiet_from';
  update public.settings set value = '24'::jsonb where key = 'task_alerts_quiet_to';
  insert into public.notification_settings (user_id, alerts_per_day) values (v_near, 5);
  v_task := pg_temp.task(v_customer, 'Night tap', 'plumbing', 12.97, 77.64);
  select state into v_state from private.task_alert_tasks where task_id = v_task;
  if v_state <> 'waiting' or exists (select 1 from public.notifications where task_id = v_task and kind = 'task_alert') then
    raise exception 'alerts: quiet hours did not hold the task (%)', v_state;
  end if;
  -- Morning: quiet hours over, the waiting task is sent.
  update public.settings set value = '0'::jsonb where key = 'task_alerts_quiet_to';
  perform private.run_task_alerts_morning();
  select state into v_state from private.task_alert_tasks where task_id = v_task;
  if v_state <> 'sent' then raise exception 'alerts: the morning run left the task %', v_state; end if;

  -- Kill switch.
  update public.settings set value = 'false'::jsonb where key = 'task_alerts_on';
  v_task := pg_temp.task(v_customer, 'Switched off tap', 'plumbing', 12.97, 77.64);
  if exists (select 1 from public.notifications where task_id = v_task and kind = 'task_alert') then
    raise exception 'alerts: the kill switch did not stop alerts';
  end if;
end;
$$;

-- ------------------------------------------------------------------ 4. who may call what --
do $$
declare
  v_me uuid := pg_temp.person(null, null);
  f text;
begin
  foreach f in array array['private.task_alerts_run(uuid)', 'private.task_alerts_pick(uuid)', 'private.push_allowed(uuid, text)',
                           'private.run_task_alerts_morning()', 'private.task_alerts_emit(uuid[])'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception 'access: % is callable by the app', f;
    end if;
  end loop;
  if has_table_privilege('authenticated', 'private.task_alert_log', 'select') then
    raise exception 'access: the alert log is readable';
  end if;
  perform pg_temp.become(v_me);
  begin
    perform public.admin_task_alerts();
    raise exception 'access: a non-admin read the task alert numbers';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_set_task_alerts(false, 'test');
    raise exception 'access: a non-admin turned task alerts off';
  exception when insufficient_privilege then null;
  end;
  perform set_config('role', 'postgres', true);
end;
$$;

rollback;
