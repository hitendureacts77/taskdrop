-- 433: the board and question checks read numbers split by "_", "/" or invisible characters, and flag_chat_message
-- adds a later hit to the open report instead of dropping it.
--
-- One transaction, rolled back: the test leaves no rows behind.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/contact_checks_433.test.sql

begin;

do $$
declare
  t text;
begin
  -- A number split in new ways is a contact, on the board and in a question.
  foreach t in array array[
    '98765_43210', '98/76/54/32/10', '98765' || chr(8203) || '43210', '9876' || chr(8205) || '5' || chr(173) || '43210',
    '+91_98765_43210', 'call 98765/43210 now', '98765 43210', '98765-43210', 'x ravi@example.com'
  ] loop
    if not private.feedback_has_contact(t) then raise exception 'FAIL: the board missed %', t; end if;
    if not private.question_has_contact(t) then raise exception 'FAIL: a question missed %', t; end if;
  end loop;

  -- Dates, times, prices, PIN codes and measurements are not.
  foreach t in array array[
    '12/10/2026', '10/12/2026 - 14/12/2026', 'from 1/12/2026 to 31/12/2026', '2026/12/10', 'at 10:30 - 12:30',
    'Budget 1,50,000/- please', 'PIN 560001', 'Flat 12/3 560034', 'a 10x12 room', 'Scored 7/10 and 3/4 done', 'Fix the tap in 2 hours'
  ] loop
    if private.feedback_has_contact(t) then raise exception 'FAIL: the board refused %', t; end if;
    if private.question_has_contact(t) then raise exception 'FAIL: a question refused %', t; end if;
  end loop;

  -- The link rule of a question is as it was.
  if not private.question_has_contact('see www.example.com') then raise exception 'FAIL: a question missed a link'; end if;
  if private.feedback_has_contact('see www.example.com') then raise exception 'FAIL: the board now refuses a link'; end if;

  -- Closed to the public.
  if has_function_privilege('authenticated', 'private.contact_flat(text)', 'execute')
     or has_function_privilege('anon', 'private.contact_flat(text)', 'execute') then
    raise exception 'FAIL: contact_flat is open';
  end if;
  if private.contact_flat(null) <> '' then raise exception 'FAIL: contact_flat(null)'; end if;
end;
$$;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'contacts433+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, p_name)
  on conflict (id) do update set display_name = excluded.display_name;
  return v_user;
end;
$$;

do $$
declare
  v_poster uuid := pg_temp.make_user('C433 Poster');
  v_a uuid := pg_temp.make_user('C433 A');
  v_b uuid := pg_temp.make_user('C433 B');
  v_task uuid;
  m1 uuid; m2 uuid; m3 uuid; m4 uuid;
  v_r1 uuid; v_r2 uuid; v_r3 uuid; v_r4 uuid;
  v_reason text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'postgres', true);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'C433 test', 20000, 60) returning id into v_task;
  insert into public.messages (task_id, sender_id, body) values (v_task, v_a, 'pay me on phonepe') returning id into m1;
  insert into public.messages (task_id, sender_id, body) values (v_task, v_a, 'send cash directly') returning id into m2;
  insert into public.messages (task_id, sender_id, body) values (v_task, v_b, 'cash only please') returning id into m3;
  insert into public.messages (task_id, sender_id, body) values (v_task, v_a, 'skip the fee') returning id into m4;

  v_r1 := public.flag_chat_message(m1, 'rules', 'first hit');
  if v_r1 is null then raise exception 'FAIL: the first hit filed nothing'; end if;

  -- A later hit on another message is added to the open report.
  v_r2 := public.flag_chat_message(m2, 'rules', 'second hit');
  if v_r2 is distinct from v_r1 then raise exception 'FAIL: the later hit did not return the open report'; end if;
  select reason into v_reason from public.reports where id = v_r1;
  if v_reason not like '%first hit%· Later: second hit%' then raise exception 'FAIL: the later hit was not added (%)', v_reason; end if;
  if (select count(*) from public.reports where target_type = 'message' and target_id in (m1, m2)) <> 1 then
    raise exception 'FAIL: a second report was filed';
  end if;

  -- The same hit again adds nothing; a hit on the same message adds nothing.
  if public.flag_chat_message(m2, 'rules', 'second hit') is not null then raise exception 'FAIL: a repeat was added'; end if;
  if public.flag_chat_message(m1, 'rules', 'first hit again') is not null then raise exception 'FAIL: a hit on the same message was added'; end if;
  if (select reason from public.reports where id = v_r1) <> v_reason then raise exception 'FAIL: the reason changed on a repeat'; end if;

  -- An AI note on a later message goes on the open report too, and the AI note on the first message still works.
  v_r3 := public.flag_chat_message(m4, 'ai', 'AI check (high): may ask to pay outside');
  if v_r3 is distinct from v_r1 then raise exception 'FAIL: the later AI hit was not added'; end if;
  v_r4 := public.flag_chat_message(m1, 'ai', 'AI agrees: asks to pay outside');
  if v_r4 is distinct from v_r1 then raise exception 'FAIL: the AI note on the first message was lost'; end if;

  -- Another sender files their own report.
  v_r3 := public.flag_chat_message(m3, 'rules', 'other sender');
  if v_r3 is null or v_r3 = v_r1 then raise exception 'FAIL: another sender did not get their own report'; end if;

  -- The reason stays within its limit.
  for i in 1..30 loop
    perform public.flag_chat_message(gen_random_uuid(), 'rules', 'x');
  end loop;
  if (select length(reason) from public.reports where id = v_r1) > 500 then raise exception 'FAIL: the reason is longer than 500'; end if;

  -- Still closed to everyone but the service role.
  if has_function_privilege('authenticated', 'public.flag_chat_message(uuid, text, text)', 'execute')
     or has_function_privilege('anon', 'public.flag_chat_message(uuid, text, text)', 'execute')
     or not has_function_privilege('service_role', 'public.flag_chat_message(uuid, text, text)', 'execute') then
    raise exception 'FAIL: flag_chat_message grants changed';
  end if;

  raise notice 'contact_checks_433: all assertions passed';
end;
$$;

rollback;
