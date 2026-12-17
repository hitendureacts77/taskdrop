-- Migration 434: four small limits.
--
-- What is asserted:
--   1. Offers: one person's 6th offer notice a day about one task (changed, or withdrawn and sent again) is in the list
--      but already read; fifteen different people's first offers on that task all stay new; so does another task's.
--   2. Invites: the 6th a day about one task is quiet. Answers to one asker: the 7th is quiet. Questions from many
--      people to the poster are never quiet.
--   3. AI: an extra call counts in the day's total only, stops at the total, and no app role can make it.
--   4. Uploads: room is kept for 3 hours for a file that has not arrived, a file that arrived counts at its real size,
--      a lapsed registration is a new upload, and the same upload asked for again is not.
--   5. Skills: a name a profile save hid is usable again and goes live when added; a name staff hid, at first or
--      later, stays refused, and a profile save does not bring it back.
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/small_limits_434.test.sql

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

-- Writes as the owner of the tables, with this person as the signed-in caller.
create or replace function pg_temp.signed_in_as(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end;
$$;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'test+' || v || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v, p_name) on conflict (id) do nothing;
  return v;
end;
$$;

create or replace function pg_temp.try(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end;
$$;

create or replace function pg_temp.begin_upload(p_user uuid, p_name text, p_kind text) returns text
language sql as $$
  select pg_temp.try(format('select public.media_begin(gen_random_uuid(), ''supabase'', ''chat'', %L, null, %L)',
                            p_kind, p_user::text || '/' || p_name));
$$;

do $$
declare
  v_poster uuid := pg_temp.make_user('Sl Poster');
  v_worker uuid := pg_temp.make_user('Sl Worker');
  v_other  uuid;
  v_staff  uuid := pg_temp.make_user('Sl Staff');
  v_up     uuid := pg_temp.make_user('Sl Uploader');
  v_up2    uuid := pg_temp.make_user('Sl Uploader Two');
  v_task   uuid;
  v_task2  uuid;
  v_n      integer;
  v_new    integer;
  v_all    integer;
  v_err    text;
  v_id     uuid;
  r        jsonb;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'sl one', 20000, 60) returning id into v_task;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'sl two', 20000, 60) returning id into v_task2;

  -- 1. One offer, six changes of price, then withdrawn and sent again: eight notices, five of them pushed.
  perform pg_temp.signed_in_as(v_worker);
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task, v_worker, 20000, 60);
  select count(*) into v_n from public.notifications
   where user_id = v_poster and task_id = v_task and kind = 'quote' and read_at is null;
  if v_n <> 1 then raise exception 'FAIL 1: the first offer must be new, got %', v_n; end if;
  for i in 1..6 loop
    update public.bids set price_minor = 20000 + i * 100 where task_id = v_task and worker_id = v_worker;
    -- What is new right after the write is what was pushed (one notice of a moment closes the one before it here).
    select count(*) into v_n from public.notifications
     where user_id = v_poster and task_id = v_task and kind = 'quote' and read_at is null;
    if v_n <> (case when i <= 4 then 1 else 0 end) then
      raise exception 'FAIL 1: change % should be %, got % new', i, case when i <= 4 then 'new' else 'quiet' end, v_n;
    end if;
  end loop;
  delete from public.bids where task_id = v_task and worker_id = v_worker;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task, v_worker, 21000, 60);
  select count(*), count(*) filter (where read_at is null) into v_all, v_new from public.notifications
   where user_id = v_poster and task_id = v_task and kind = 'quote';
  if v_all <> 8 or v_new <> 0 then raise exception 'FAIL 1: all 8 kept and none new, got % and %', v_all, v_new; end if;

  for i in 1..15 loop
    v_other := pg_temp.make_user('Sl Helper ' || i);
    perform pg_temp.signed_in_as(v_other);
    insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task, v_other, 20000 + i, 60);
    if not exists (select 1 from public.notifications
                    where user_id = v_poster and task_id = v_task and kind = 'quote' and read_at is null) then
      raise exception 'FAIL 1: the first offer of person % went quiet', i;
    end if;
  end loop;
  perform pg_temp.signed_in_as(v_worker);
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task2, v_worker, 20000, 60);
  if not exists (select 1 from public.notifications where user_id = v_poster and task_id = v_task2 and kind = 'quote' and read_at is null) then
    raise exception 'FAIL 1: an offer on another task must be new';
  end if;
  -- The next day there is room again.
  update private.day_counts set day = day - 1 where name = 'offer_notice';
  update public.bids set price_minor = 22000 where task_id = v_task and worker_id = v_worker;
  if not exists (select 1 from public.notifications where user_id = v_poster and task_id = v_task and kind = 'quote'
                    and read_at is null and title like '%220%') then
    raise exception 'FAIL 1: the next day an offer change must be new';
  end if;
  perform pg_temp.as_operator();

  -- 2
  insert into public.notifications (user_id, kind, title, body, task_id, created_at)
  select v_worker, 'task_invite', 'sl', 'sl', v_task, now() - make_interval(mins => i) from generate_series(1, 4) i;
  if private.notice_too_often(v_worker, v_task, 'task_invite') then raise exception 'FAIL 2: the 5th invite must be new'; end if;
  insert into public.notifications (user_id, kind, title, body, task_id, created_at)
  values (v_worker, 'task_invite', 'sl', 'sl', v_task, now() - interval '30 seconds');
  perform private.notify(v_worker, 'task_invite', 'sl sixth', 'sl', v_task);
  if not exists (select 1 from public.notifications where user_id = v_worker and title = 'sl sixth' and read_at is not null) then
    raise exception 'FAIL 2: the 6th invite must be kept, already read';
  end if;

  insert into public.notifications (user_id, kind, title, body, task_id, created_at)
  select v_worker, 'question', 'sl', 'sl', v_task, now() - make_interval(mins => i) from generate_series(1, 5) i;
  if private.notice_too_often(v_worker, v_task, 'question') then raise exception 'FAIL 2: the 6th answer must be new'; end if;
  insert into public.notifications (user_id, kind, title, body, task_id, created_at)
  values (v_worker, 'question', 'sl', 'sl', v_task, now() - interval '30 seconds');
  if not private.notice_too_often(v_worker, v_task, 'question') then raise exception 'FAIL 2: the 7th answer must be quiet'; end if;
  insert into public.notifications (user_id, kind, title, body, task_id, created_at)
  select v_poster, 'question', 'sl', 'sl', v_task, now() - make_interval(mins => i) from generate_series(1, 40) i;
  if private.notice_too_often(v_poster, v_task, 'question') then raise exception 'FAIL 2: questions to the poster must never be quiet'; end if;

  -- 3
  delete from private.day_counts where name in ('ai_total', 'ai_user', 'ai_back');
  insert into public.settings (key, value) values ('ai_helper_on', 'true'), ('ai_user_daily_cap', '3'), ('ai_daily_cap', '3')
  on conflict (key) do update set value = excluded.value;
  if public.take_ai_use(v_worker) ->> 'result' <> 'ok' then raise exception 'FAIL 3: the first use must go'; end if;
  if public.take_ai_extra_call() is not true or public.take_ai_extra_call() is not true then
    raise exception 'FAIL 3: two more models must be allowed under the total';
  end if;
  if private.day_count('ai_total', private.sms_today()) <> 3 or private.day_count('ai_user', private.sms_today(), v_worker::text) <> 1 then
    raise exception 'FAIL 3: three calls in the total and one use for the person';
  end if;
  if public.take_ai_extra_call() is not false or private.day_count('ai_total', private.sms_today()) <> 3 then
    raise exception 'FAIL 3: past the total no extra call may be made or counted';
  end if;
  if public.take_ai_use(v_up) ->> 'result' <> 'total_cap' then raise exception 'FAIL 3: the total is used up'; end if;
  if has_function_privilege('authenticated', 'public.take_ai_extra_call()', 'execute')
     or has_function_privilege('anon', 'public.take_ai_extra_call()', 'execute') then
    raise exception 'FAIL 3: an app role can use up the day''s total';
  end if;

  -- 4. Room for 100 MB: six pictures at 15 MB each.
  insert into public.settings (key, value) values ('media_bytes_day', '104857600'), ('media_uploads_day', '300')
  on conflict (key) do update set value = excluded.value;
  perform pg_temp.become(v_up);
  for i in 1..6 loop
    v_err := pg_temp.begin_upload(v_up, 'a' || i || '.jpg', 'image');
    if v_err is not null then raise exception 'FAIL 4: picture % must be taken: %', i, v_err; end if;
  end loop;
  perform pg_temp.as_operator();
  update public.media set created_at = now() - interval '2 hours', updated_at = now() - interval '2 hours' where owner = v_up;
  perform pg_temp.become(v_up);
  v_err := pg_temp.begin_upload(v_up, 'b1.jpg', 'image');
  if coalesce(v_err, '') not like 'You have uploaded a lot%' then raise exception 'FAIL 4: six files may still arrive, got %', v_err; end if;
  if pg_temp.begin_upload(v_up, 'a1.jpg', 'image') is not null then raise exception 'FAIL 4: the same upload again is not a new one'; end if;
  -- Asking again keeps the first one open; the other five lapse.
  perform pg_temp.as_operator();
  update public.media set created_at = now() - interval '4 hours', updated_at = now() - interval '4 hours'
   where owner = v_up and path not like '%/a1.jpg';
  perform pg_temp.become(v_up);
  for i in 1..5 loop
    v_err := pg_temp.begin_upload(v_up, 'b' || i || '.jpg', 'image');
    if v_err is not null then raise exception 'FAIL 4: after three hours there is room again (%): %', i, v_err; end if;
  end loop;
  -- A lapsed registration cannot be opened again past the cap.
  v_err := pg_temp.begin_upload(v_up, 'a2.jpg', 'image');
  if coalesce(v_err, '') not like 'You have uploaded a lot%' then raise exception 'FAIL 4: a lapsed upload must count as a new one, got %', v_err; end if;

  -- Someone who uploads what they register: 1 MB each, twenty in a row, as before.
  for i in 1..20 loop
    perform pg_temp.become(v_up2);
    v_err := pg_temp.begin_upload(v_up2, 'c' || i || '.jpg', 'image');
    if v_err is not null then raise exception 'FAIL 4: normal upload % refused: %', i, v_err; end if;
    perform pg_temp.as_operator();
    insert into storage.objects (bucket_id, name, owner, metadata)
    values ('task-media', v_up2::text || '/c' || i || '.jpg', v_up2, '{"size": 1048576}');
  end loop;
  -- One that lapsed days ago and is opened again counts today.
  insert into public.media (id, owner, provider, path, purpose, kind, status, created_at, updated_at)
  values (gen_random_uuid(), v_up2, 'supabase', v_up2::text || '/old.jpg', 'chat', 'image', 'attached', now() - interval '3 days', now() - interval '3 days');
  perform pg_temp.become(v_up2);
  v_err := pg_temp.begin_upload(v_up2, 'old.jpg', 'image');
  perform pg_temp.as_operator();
  if v_err is not null or not exists (select 1 from public.media where path = v_up2::text || '/old.jpg' and created_at = now()) then
    raise exception 'FAIL 4: an old registration opened again must be taken and counted today: %', v_err;
  end if;

  -- 5
  update public.profiles set skills = array['Zzkite mending 434', 'Zzlamp polishing 434'] where id = v_worker;
  if (select count(*) from public.catalog_terms where label like 'Zz% 434' and status = 'hidden' and awaiting_review) <> 2 then
    raise exception 'FAIL 5: names from a profile must wait for staff';
  end if;
  r := public.catalog_check_for(v_poster, 'skill', 'zzkite mending 434');
  if r ->> 'result' <> 'new' then raise exception 'FAIL 5: a waiting name must be usable, got %', r; end if;
  r := public.catalog_add_for(v_poster, 'skill', 'zzkite mending 434');
  if r ->> 'result' <> 'added' then raise exception 'FAIL 5: a waiting name must be added, got %', r; end if;
  if not exists (select 1 from public.catalog_terms where id = (r -> 'term' ->> 'id')::uuid and status = 'live'
                    and not awaiting_review and created_by = v_poster) then
    raise exception 'FAIL 5: the added name must be live and count as the adder''s';
  end if;
  if public.catalog_check_for(v_worker, 'skill', 'Zzkite mending 434') ->> 'result' <> 'exact' then
    raise exception 'FAIL 5: now it is on the list for everyone';
  end if;

  -- Staff hide both: the live one, and (shown, then hidden) the waiting one.
  insert into public.user_roles (user_id, role) values (v_staff, 'admin') on conflict do nothing;
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  for v_id in select id from public.catalog_terms where label ilike 'zz% 434' loop
    perform public.admin_catalog_set_hidden(v_id, true);
  end loop;
  perform pg_temp.as_operator();
  if exists (select 1 from public.catalog_terms where label ilike 'zz% 434' and (status <> 'hidden' or awaiting_review)) then
    raise exception 'FAIL 5: a name staff hid is not waiting any more';
  end if;
  update public.profiles set skills = array['Zzkite mending 434'] where id = v_up;
  foreach v_err in array array['Zzkite mending 434', 'Zzlamp polishing 434'] loop
    r := public.catalog_check_for(v_poster, 'skill', v_err);
    if r ->> 'result' <> 'refused' or r ->> 'reason' <> 'hidden' then raise exception 'FAIL 5: % must stay refused, got %', v_err, r; end if;
    r := public.catalog_add_for(v_poster, 'skill', v_err, null, true);
    if r ->> 'result' <> 'refused' then raise exception 'FAIL 5: % must not be added, got %', v_err, r; end if;
  end loop;
  if exists (select 1 from public.catalog_terms where label ilike 'zz% 434' and status = 'live') then
    raise exception 'FAIL 5: a name staff hid came back';
  end if;

  raise notice 'small limits (434) ok';
end;
$$;

rollback;
