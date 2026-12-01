-- One Inngest run per push (migration 275, app review F1): the tickets Expo hands back.
--
-- What is asserted:
--   1. A device whose ticket is kept is not loaded again for that notification, so a repeated run cannot send it
--      twice; another notification still reaches it. A ticket for a device that is gone is skipped.
--   2. A receipt is due from 15 minutes to a day after sending, and only until it has been read.
--   3. A device Expo says is gone is forgotten, but not once it belongs to someone else. Tickets go with their device.
--   4. Housekeeping removes tickets older than a day and keeps the rest.
--   5. Only the service role can call any of it, and no app role can read the tickets.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/push_tickets.test.sql

begin;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'test+' || v_user || '@taskdrop.test', '', now(), now(), now());
  update public.profiles set display_name = p_name where id = v_user;
  return v_user;
end;
$$;

do $$
declare
  v_a     uuid := pg_temp.make_user('Ticket Person');
  v_b     uuid := pg_temp.make_user('Other Person');
  v_t1    text := 'ExponentPushToken[pushtickettest00000001]';
  v_t2    text := 'ExponentPushToken[pushtickettest00000002]';
  v_note  uuid;
  v_next  uuid;
  v_msgs  jsonb;
  v_due   text[];
  v_out   jsonb;
  v_n     integer;
begin
  -- Through Inngest, so nothing in this test is posted to Expo from the database.
  insert into public.settings (key, value) values ('push_via_inngest', 'true')
  on conflict (key) do update set value = excluded.value;
  insert into public.push_tokens (token, user_id, platform) values (v_t1, v_a, 'android'), (v_t2, v_a, 'android');
  insert into public.notifications (user_id, kind, title) values (v_a, 'announcement', 'first') returning id into v_note;
  insert into public.notifications (user_id, kind, title) values (v_a, 'announcement', 'second') returning id into v_next;

  -- ---- 1. the guard against sending twice
  if jsonb_array_length(public.push_job_load(v_note)) <> 2 then
    raise exception 'FAIL: a new notification did not load both devices';
  end if;
  v_n := public.push_tickets_record(v_note, jsonb_build_array(
    jsonb_build_object('id', 'pt-test-1', 'token', v_t1),
    jsonb_build_object('id', 'pt-test-x', 'token', 'ExponentPushToken[nosuchdevice]'),
    jsonb_build_object('id', '', 'token', v_t2)));
  if v_n <> 1 then
    raise exception 'FAIL: expected one ticket kept (unknown device and empty id skipped), got %', v_n;
  end if;
  v_msgs := public.push_job_load(v_note);
  if jsonb_array_length(v_msgs) <> 1 or v_msgs->0->>'to' <> v_t2 then
    raise exception 'FAIL: a device that already has the push was loaded again: %', v_msgs;
  end if;
  if jsonb_array_length(public.push_job_load(v_next)) <> 2 then
    raise exception 'FAIL: a ticket for one notification held back another';
  end if;
  if public.push_tickets_record(v_note, jsonb_build_array(jsonb_build_object('id', 'pt-test-1', 'token', v_t1))) <> 0 then
    raise exception 'FAIL: the same ticket was kept twice';
  end if;
  if public.push_tickets_record(gen_random_uuid(), jsonb_build_array(jsonb_build_object('id', 'pt-test-y', 'token', v_t1))) <> 0
     or public.push_tickets_record(v_note, 'null'::jsonb) <> 0 then
    raise exception 'FAIL: a ticket was kept for no notification, or from no list';
  end if;
  perform public.push_tickets_record(v_note, jsonb_build_array(jsonb_build_object('id', 'pt-test-2', 'token', v_t2)));
  if public.push_job_load(v_note) <> '[]'::jsonb then
    raise exception 'FAIL: a fully sent notification still loads messages';
  end if;

  -- ---- 2. when a receipt is due
  v_due := public.push_receipts_due();
  if v_due && array['pt-test-1', 'pt-test-2'] then
    raise exception 'FAIL: a receipt was due the moment the push was sent';
  end if;
  update private.push_tickets set sent_at = now() - interval '20 minutes' where ticket_id in ('pt-test-1', 'pt-test-2');
  v_due := public.push_receipts_due();
  if not v_due @> array['pt-test-1', 'pt-test-2'] then
    raise exception 'FAIL: receipts of 20 minute old pushes are not due: %', v_due;
  end if;
  if cardinality(public.push_receipts_due(1)) <> 1 then
    raise exception 'FAIL: the limit on due receipts is not applied';
  end if;
  update private.push_tickets set sent_at = now() - interval '25 hours' where ticket_id = 'pt-test-2';
  if 'pt-test-2' = any (public.push_receipts_due()) then
    raise exception 'FAIL: a receipt more than a day old is still asked for';
  end if;
  update private.push_tickets set sent_at = now() - interval '20 minutes' where ticket_id = 'pt-test-2';

  -- ---- 3. gone devices
  -- The second device now belongs to someone else: Expo's old answer must not remove it.
  update public.push_tokens set user_id = v_b where token = v_t2;
  -- Two statements each time on purpose: one statement would look at the tables as they were before the call.
  v_n := public.push_receipts_done(array['pt-test-2'], array['pt-test-2']);
  if v_n <> 0 or not exists (select 1 from public.push_tokens where token = v_t2 and user_id = v_b) then
    raise exception 'FAIL: a device that changed hands was removed';
  end if;
  if 'pt-test-2' = any (public.push_receipts_due()) then
    raise exception 'FAIL: a receipt that was read is still due';
  end if;
  v_n := public.push_receipts_done(array['pt-test-1'], '{}');
  if v_n <> 0 or not exists (select 1 from public.push_tokens where token = v_t1) then
    raise exception 'FAIL: a delivered push removed its device';
  end if;
  v_n := public.push_receipts_done(array['pt-test-1'], array['pt-test-1']);
  if v_n <> 1 or exists (select 1 from public.push_tokens where token = v_t1) then
    raise exception 'FAIL: a gone device was kept';
  end if;
  if exists (select 1 from private.push_tickets where token = v_t1) then
    raise exception 'FAIL: the tickets of a removed device were kept';
  end if;
  delete from public.push_tokens where token = v_t2;
  if exists (select 1 from private.push_tickets where token = v_t2) then
    raise exception 'FAIL: signing a device out kept its tickets';
  end if;

  -- ---- 4. kept a day
  insert into public.push_tokens (token, user_id, platform) values (v_t1, v_a, 'android');
  insert into private.push_tickets (ticket_id, notification_id, user_id, token, sent_at) values
    ('pt-test-old', v_note, v_a, v_t1, now() - interval '25 hours'),
    ('pt-test-new', v_next, v_a, v_t1, now() - interval '23 hours');
  v_out := public.run_housekeeping();
  if exists (select 1 from private.push_tickets where ticket_id = 'pt-test-old')
     or not exists (select 1 from private.push_tickets where ticket_id = 'pt-test-new')
     or (v_out->>'push_tickets')::int < 1 then
    raise exception 'FAIL: housekeeping did not keep push tickets for exactly a day: %', v_out;
  end if;
end;
$$;

-- ---- 5. who may call what ---------------------------------------------------
do $$
declare
  fn       text;
  v_failed boolean;
begin
  foreach fn in array array['push_job_load', 'push_tickets_record', 'push_receipts_due', 'push_receipts_done',
                            'user_sync_apply'] loop
    if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = fn
                  and (has_function_privilege('anon', p.oid, 'EXECUTE')
                    or has_function_privilege('authenticated', p.oid, 'EXECUTE'))) then
      raise exception 'FAIL: a signed-in or anonymous caller can execute public.%()', fn;
    end if;
    if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'public' and p.proname = fn
                      and has_function_privilege('service_role', p.oid, 'EXECUTE')) then
      raise exception 'FAIL: the service role cannot execute public.%()', fn;
    end if;
  end loop;
  foreach fn in array array['user_sync_write', 'outbox_user_sync'] loop
    if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'private' and p.proname = fn
                  and (has_function_privilege('anon', p.oid, 'EXECUTE')
                    or has_function_privilege('authenticated', p.oid, 'EXECUTE'))) then
      raise exception 'FAIL: a signed-in or anonymous caller can execute private.%()', fn;
    end if;
  end loop;

  if has_table_privilege('anon', 'private.push_tickets', 'SELECT')
     or has_table_privilege('authenticated', 'private.push_tickets', 'SELECT')
     or has_table_privilege('authenticated', 'private.push_tickets', 'INSERT')
     or has_table_privilege('authenticated', 'private.push_tickets', 'DELETE') then
    raise exception 'FAIL: an app role holds a right on private.push_tickets';
  end if;
  if not exists (select 1 from pg_class where oid = 'private.push_tickets'::regclass and relrowsecurity) then
    raise exception 'FAIL: row level security is off on private.push_tickets';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  v_failed := false;
  begin
    perform public.push_receipts_done('{}', '{}');
  exception when insufficient_privilege then v_failed := true;
  end;
  if not v_failed then
    raise exception 'FAIL: push_receipts_done ran for an authenticated claim';
  end if;
  perform set_config('request.jwt.claims', '', true);
end;
$$;

rollback;
