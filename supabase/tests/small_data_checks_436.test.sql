-- Migration 436: six small checks in the database.
--
-- What is asserted:
--   1. A hidden repeating task is not posted again and the customer is told; one that is not hidden still is.
--   2. Deleting an account removes its learned skills, and a later correction of an old task does not bring them back.
--   3. A new account with no name is "New user"; a name given at sign-up is kept.
--   4. Clicks from people a promotion was never shown to do not lift it; a click right after a showing does.
--   5. 50 devices and 30 notification addresses are kept for one person, the newest ones, and no call is refused.
--   6. The photos the customer asked for are needed to mark the work done; the app's own proofs pass, an older app's too,
--      and a Hunt is left alone.
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/small_data_checks_436.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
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

create or replace function pg_temp.person(p_meta jsonb, p_mail text default null) returns uuid
language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          coalesce(p_mail, 't436-' || v || '@example.test'), '', now(), p_meta, now(), now());
  return v;
end;
$$;

-- A task the worker has started, with one proof holding these files: what mark_work_done says ('ok', or the refusal).
create or replace function pg_temp.done_with(p_poster uuid, p_worker uuid, p_photos boolean, p_live boolean, p_files jsonb,
                                             p_hunt boolean default false) returns text
language plpgsql as $$
declare
  v_task uuid;
  v_bid  uuid;
  v_out  text := 'ok';
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, want_photos, live_answer)
  values (p_poster, 'services', 't436 photos', 20000, 240, p_photos, p_live) returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task, p_worker, 20000, 240) returning id into v_bid;
  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, status) values (v_task, v_bid, p_worker, 20000, 'started');
  set local session_replication_role = replica; -- only to put the task straight into the state under test
  update public.tasks set status = 'TASK_STARTED', started_at = now(), hunt_window = case when p_hunt then 'today' end,
         hunt_until = case when p_hunt then now() + interval '1 day' end, hunt_needs = case when p_hunt then array['place'] end where id = v_task;
  set local session_replication_role = origin;
  insert into public.task_proofs (task_id, worker_id, summary, files) values (v_task, p_worker, 'Did all of the work', p_files);
  perform pg_temp.become(p_worker);
  begin
    perform public.mark_work_done(v_task);
  exception when others then
    v_out := sqlerrm;
  end;
  perform pg_temp.as_operator();
  if v_out = 'ok' and (select status from public.tasks where id = v_task) <> 'WORK_DONE' then v_out := 'not done'; end if;
  return v_out;
end;
$$;

do $$
declare
  v_poster uuid;
  v_worker uuid;
  v_who    uuid;
  v_task   uuid;
  v_taskb  uuid; -- in 2, the bid
  v_promoa uuid;
  v_promob uuid;
  v_n      integer;
  r        record;
  c_need   constant text := 'Add the before photo and the after photo first';
begin
  perform pg_temp.as_operator();
  insert into public.settings (key, value) values ('new_account_days', '0'::jsonb), ('new_account_tasks', '0'::jsonb)
  on conflict (key) do update set value = excluded.value;
  update public.settings set value = 'false'::jsonb where key in ('task_alerts_on', 'money_paused');

  -- ---- 3. names
  v_who := pg_temp.person('{}', 't436.asha@example.test');
  assert (select display_name from public.profiles where id = v_who) = 'New user', '3: no part of the address';
  v_poster := pg_temp.person('{"full_name": " Asha Rao "}');
  v_worker := pg_temp.person('{"display_name": "Ravi K"}');
  assert (select display_name from public.profiles where id = v_poster) = 'Asha Rao', '3: a Google name is kept';
  assert (select display_name from public.profiles where id = v_worker) = 'Ravi K', '3: a typed name is kept';
  assert (select count(*) from public.user_roles where user_id = v_worker) = 2
     and exists (select 1 from public.wallets where user_id = v_worker), '3: roles and wallet are still made';

  -- ---- 1. repeating tasks
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, repeat_every)
  values (v_poster, 'services', 't436 weekly', 20000, 240, 'week') returning id into v_task;
  update public.tasks set status = 'COMPLETED', completed_at = now() where id = v_task;
  assert (select count(*) from public.tasks where repeated_from = v_task) = 1, '1: an ordinary repeat is posted again';

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, repeat_every)
  values (v_poster, 'services', 't436 hidden', 20000, 240, 'week') returning id into v_task;
  insert into public.content_hidden (task_id, reason) values (v_task, 'test');
  update public.tasks set status = 'COMPLETED', completed_at = now() where id = v_task;
  assert (select status from public.tasks where id = v_task) = 'COMPLETED', '1: finishing it still works';
  assert not exists (select 1 from public.tasks where repeated_from = v_task), '1: a hidden task is not posted again';
  assert (select count(*) from public.notifications
           where user_id = v_poster and task_id = v_task and kind = 'repeat_posted' and title like 'Not posted again%') = 1,
    '1: the customer is told once';

  -- ---- 6. photos asked for
  assert pg_temp.done_with(v_poster, v_worker, false, false, '[]') = 'ok', '6: a task that asked for none is as before';
  assert pg_temp.done_with(v_poster, v_worker, true, false, '[]') = c_need, '6: no photos';
  assert pg_temp.done_with(v_poster, v_worker, true, false, jsonb_build_array(
    jsonb_build_object('path', v_worker || '/a.jpg', 'kind', 'image', 'name', 'After', 'label', 'after'),
    jsonb_build_object('path', v_worker || '/b.jpg', 'kind', 'image', 'name', 'Photo'))) = c_need, '6: the before photo is missing';
  assert pg_temp.done_with(v_poster, v_worker, true, false, jsonb_build_array(
    jsonb_build_object('path', v_worker || '/a.pdf', 'kind', 'file', 'label', 'before'),
    jsonb_build_object('path', v_worker || '/b.pdf', 'kind', 'file', 'label', 'after'))) = c_need, '6: documents are not photos';
  assert pg_temp.done_with(v_poster, v_worker, true, false, jsonb_build_array(
    jsonb_build_object('path', v_worker || '/a.jpg', 'kind', 'image', 'name', 'Before', 'label', 'before'),
    jsonb_build_object('path', v_worker || '/b.jpg', 'kind', 'image', 'name', 'After', 'label', 'after'))) = 'ok', '6: what the app sends';
  assert pg_temp.done_with(v_poster, v_worker, true, false, jsonb_build_array(
    jsonb_build_object('path', v_worker || '/a.jpg', 'kind', 'image', 'name', 'Photo'),
    jsonb_build_object('path', v_worker || '/b.jpg', 'kind', 'image', 'name', 'Photo'))) = 'ok', '6: an app without the labels';
  assert pg_temp.done_with(v_poster, v_worker, true, false, jsonb_build_array(
    jsonb_build_object('path', v_worker || '/a.jpg', 'kind', 'image'),
    jsonb_build_object('path', v_worker || '/a.jpg', 'kind', 'image'))) = c_need, '6: one picture twice is one picture';
  assert pg_temp.done_with(v_poster, v_worker, false, true, jsonb_build_array(
    jsonb_build_object('path', v_worker || '/a.pdf', 'kind', 'file'))) = 'Add a live photo first', '6: a live answer needs a photo';
  assert pg_temp.done_with(v_poster, v_worker, false, true, jsonb_build_array(
    jsonb_build_object('path', v_worker || '/a.jpg', 'kind', 'image', 'name', 'Live photo · 4:10 pm'))) = 'ok', '6: a live photo passes';
  assert pg_temp.done_with(v_poster, v_worker, true, false, '[]', true) = 'ok', '6: a Hunt is proved by its find';

  -- ---- 5. devices and notification addresses
  perform pg_temp.become(v_worker);
  for i in 1..50 loop
    perform public.record_device('t436-install-' || lpad(i::text, 3, '0'), 'android', '1.0.0');
  end loop;
  for i in 1..30 loop
    perform public.register_push_token('ExponentPushToken[t436-' || lpad(i::text, 3, '0') || ']', 'android');
  end loop;
  perform pg_temp.as_operator();
  assert (select count(*) from public.app_devices where user_id = v_worker) = 50, '5: 50 devices are kept';
  assert (select count(*) from public.push_tokens where user_id = v_worker) = 30, '5: 30 addresses are kept';
  update public.app_devices set last_seen_at = now() - make_interval(days => 100 - right(install_id, 3)::int) where user_id = v_worker;
  alter table public.push_tokens disable trigger user;
  update public.push_tokens set updated_at = now() - make_interval(days => 100 - substr(token, 24, 3)::int) where user_id = v_worker;
  alter table public.push_tokens enable trigger user;
  perform pg_temp.become(v_worker);
  perform public.record_device('t436-install-001', 'android', '1.0.1'); -- the oldest is used again
  perform public.record_device('t436-install-051', 'web');
  perform public.register_push_token('ExponentPushToken[t436-001]', 'android');
  perform public.register_push_token('ExponentPushToken[t436-031]', 'android');
  perform pg_temp.as_operator();
  assert (select count(*) from public.app_devices where user_id = v_worker) = 50, '5: still 50 devices';
  assert not exists (select 1 from public.app_devices where user_id = v_worker and install_id = 't436-install-002'), '5: the one unused longest went';
  assert (select count(*) from public.app_devices where user_id = v_worker and install_id in ('t436-install-001', 't436-install-051')) = 2,
    '5: the ones just used stay';
  assert (select count(*) from public.push_tokens where user_id = v_worker) = 30, '5: still 30 addresses';
  assert not exists (select 1 from public.push_tokens where token = 'ExponentPushToken[t436-002]'), '5: the oldest address went';
  assert (select count(*) from public.push_tokens where token in ('ExponentPushToken[t436-001]', 'ExponentPushToken[t436-031]')) = 2,
    '5: the ones just registered stay';

  -- ---- 2. learned skills
  v_who := pg_temp.person('{"display_name": "Skill Leaver"}');
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, category)
  values (v_poster, 'services', 't436 skill', 20000, 240, 'Repairs & Maintenance') returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task, v_who, 20000, 240) returning id into v_taskb;
  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, status) values (v_task, v_taskb, v_who, 20000, 'released');
  update public.tasks set status = 'COMPLETED', completed_at = now() where id = v_task;
  assert (select count(*) from public.worker_learned_skills where worker_id = v_who) = 1, '2: the finished task taught a skill';
  perform private.delete_account(v_who);
  assert (select deleted_at from public.profiles where id = v_who) is not null, '2: the account is deleted';
  assert not exists (select 1 from public.worker_learned_skills where worker_id = v_who), '2: the skills went with it';
  update public.tasks set category = 'Tutoring & Education' where id = v_task;
  assert not exists (select 1 from public.worker_learned_skills where worker_id = v_who), '2: and do not come back';

  -- ---- 4. promotion clicks: B pays less than A, so only its clicks can put it first
  update public.settings set value = '{"min_day_minor": 2000, "max_day_minor": 1000000, "floor_minor": 20,
      "target_shows_day": 100, "top_slots": 1, "viewer_top_per_day": 3, "repeat_minutes": 10, "run_on_days": 2,
      "area_km": 10}'::jsonb where key = 'promotion_bidding';
  update public.settings set value = '[1, 3, 7]'::jsonb where key = 'promotion_durations_days';
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 't436 promo a', 45000, 240) returning id into v_task;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 't436 promo b', 45000, 240) returning id into v_taskb;
  perform pg_temp.become(v_poster);
  perform public.start_promotion(v_task, 1, 130000);
  perform public.start_promotion(v_taskb, 1, 100000);
  perform pg_temp.as_operator();
  for r in select * from public.task_promotions where task_id in (v_task, v_taskb) loop
    insert into public.payments (user_id, task_id, purpose, amount_minor, provider_ref, status, paid_at)
    values (v_poster, r.task_id, 'promotion', r.amount_minor, 'plink_' || r.id, 'paid', now()) returning id into v_who;
    update public.task_promotions set status = 'active', payment_id = v_who, starts_at = private.promo_day_start(),
           ends_at = private.promo_day_start() + interval '1 day' where id = r.id;
  end loop;
  select id into v_promoa from public.task_promotions where task_id = v_task;
  select id into v_promob from public.task_promotions where task_id = v_taskb;

  for i in 1..3 loop -- friends of B's owner, never shown it in a top place; one says it was seen on the map
    perform pg_temp.become(pg_temp.person('{"display_name": "Clicker"}'));
    if i = 1 then perform public.record_promo_view(v_taskb, 'map', true); end if;
    perform public.record_ad_click(v_taskb);
    perform pg_temp.as_operator();
  end loop;
  select count(*) into v_n from public.ad_events where promotion_id = v_promob and kind = 'click';
  assert v_n = 3, '4: the clicks are still recorded';
  v_who := pg_temp.person('{"display_name": "Viewer One"}');
  update public.profiles set created_at = now() - interval '30 days' where id = v_who;
  perform pg_temp.become(v_who);
  select p.promotion_id into r from public.promoted_live('request', null, null, null, 'list', array[v_task, v_taskb]) p where p.top;
  perform pg_temp.as_operator();
  assert r.promotion_id = v_promoa, '4: clicks with no showing do not lift a promotion';

  -- An honest one: shown in a top place, tapped at once.
  v_who := pg_temp.person('{"display_name": "Honest Viewer"}');
  update public.profiles set created_at = now() - interval '30 days' where id = v_who;
  perform pg_temp.become(v_who);
  select p.promotion_id into r from public.promoted_live('request', null, null, null, 'list', array[v_taskb]) p where p.top;
  assert r.promotion_id = v_promob, '4: B is shown when it is the only one';
  perform public.record_ad_click(v_taskb);
  perform pg_temp.as_operator();
  v_who := pg_temp.person('{"display_name": "Viewer Two"}');
  update public.profiles set created_at = now() - interval '30 days' where id = v_who;
  perform pg_temp.become(v_who);
  select p.promotion_id into r from public.promoted_live('request', null, null, null, 'list', array[v_task, v_taskb]) p where p.top;
  perform pg_temp.as_operator();
  assert r.promotion_id = v_promob, '4: a click right after a showing counts';

  raise notice 'small_data_checks_436: all assertions passed';
end;
$$;

rollback;
