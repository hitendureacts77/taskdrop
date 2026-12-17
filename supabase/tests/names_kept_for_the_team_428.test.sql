-- Names kept for the team (migration 428): which names are refused, where, and that ordinary names are not.
--
-- One transaction, rolled back: the test leaves no rows behind.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/names_kept_for_the_team_428.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_owner() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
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

-- ---- 1. the rule -----------------------------------------------------------------------------------
do $$
declare
  v text;
  v_bad text := '';
begin
  foreach v in array array[
    'TaskDrop', 'taskdrop', 'Task Drop', 'TaskDrop Support', 'The TaskDrop Team', 'Task-Drop India', 'task_drop',
    'T a s k D r o p', 'TaskDr0p', 'T4skDrop', 'Taskk Dropp', 'Tаskdrоp', 'ＴａｓｋＤｒｏｐ', 'Táskdrop',
    'Support', 'support', 'SUPPORT', 'Customer Support', 'Supp0rt', '5upport', 'S u p p o r t', 'S.U.P.P.O.R.T', 'Suport',
    'Suppport', 'support_in', 'helpsupport', 'Support 24x7', 'Ravi (Support)',
    'Admin', 'ADMIN', 'admin1', 'Admin 24', '4dmin', 'Adm1n', '@dmin', 'Ad min', 'A d m i n', 'Admln', 'Administrator',
    'Super Admin', 'superadmin', 'the_admin', 'taskadmin', 'admin_ravi', 'Adminn', 'Аdmin',
    'Moderator', 'Helpdesk', 'Help Desk', 'Help Line', 'Customer Care', 'Customer Service',
    'Team', 'Official', 'Official Team', 'Security', 'Payments Team', 'Refund Department', 'Verified Account', 'Help',
    'एडमिन', 'सपोर्ट', 'टास्कड्रॉप', 'टास्क ड्रॉप सपोर्ट'
  ] loop
    if not private.staff_like_name(v) then v_bad := v_bad || ' [' || v || ']'; end if;
  end loop;
  if v_bad <> '' then raise exception 'FAIL: not refused:%', v_bad; end if;

  foreach v in array array[
    -- ordinary names that carry the same letters
    'Padmini', 'Padmini Rao', 'Padminee', 'Padmin', 'Sripadmini', 'Rupapadmini', 'padmini_k', 'padmini1990', 'Padmanabhan',
    'Prasad Mina', 'Prasad Minj', 'Azad Minhas', 'Ahmad Mina', 'Muhammad Minhaj', 'A D Mina', 'Adminder Singh', 'Parminder',
    'Vasu Porter', 'Basu Portal', 'Supriya', 'Suparna', 'Suporna Das', 'Suprabha', 'Sudhir Port Blair',
    'Ravi Badminton Coach', 'badminton_ravi', 'Modi', 'Moderani', 'Srimod', 'Aditya', 'Adinath', 'Aadmi', 'Nadim In',
    'Taskeen', 'Taskeen Drona', 'Tasneem', 'Rashtra Drop', 'Teamwork Kumar', 'Ravi Team', 'Rahul Official', 'Safety Singh',
    'Carey', 'Desikan', 'Helen', 'Helpinder', 'Officer Yadav', 'Legala Reddy', 'Trustin', 'Joe Root', 'Systla Rao',
    'S K Patel', 'R. Srinivasan', 'M S Dhoni', 'New user', 'Deleted user', 'asha_k', 'ravi_2024', 'Asha Rao', 'Customer',
    'पद्मिनी', 'आशा राव', 'प्रसाद मीना', 'ਗੁਰਪ੍ਰੀਤ', 'அருண்', '', '   ', '12345'
  ] loop
    if private.staff_like_name(v) then v_bad := v_bad || ' [' || v || ']'; end if;
  end loop;
  if v_bad <> '' then raise exception 'FAIL: an ordinary name was refused:%', v_bad; end if;
  if private.staff_like_name(null) then raise exception 'FAIL: no name counts as a name'; end if;
end;
$$;

-- ---- 2. where it holds ------------------------------------------------------------------------------
do $$
declare
  v_p     uuid := gen_random_uuid(); -- a person
  v_w     uuid := gen_random_uuid(); -- a worker they can tell about a task
  v_staff uuid := gen_random_uuid();
  v_task  uuid;
  v_old   uuid;
  v_bid   uuid;
  v_msg   text;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_user_meta_data, created_at, updated_at)
  values
    (v_p, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'support.' || left(v_p::text, 8) || '@example.test', '', '{}', now(), now()),
    (v_w, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'n428-' || v_w || '@example.test', '', '{"full_name":"Padmini Rao"}', now(), now()),
    (v_staff, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'n428-' || v_staff || '@example.test', '', '{"full_name":"Asha Rao"}', now(), now());
  insert into public.user_roles (user_id, role) values (v_staff, 'admin');

  -- a sign-up goes through, with the ordinary first name of an account
  if (select display_name from public.profiles where id = v_p) <> 'New user' then raise exception 'FAIL: a sign-up kept a team name'; end if;
  if (select display_name from public.profiles where id = v_w) <> 'Padmini Rao' then raise exception 'FAIL: a sign-up lost its own name'; end if;

  perform pg_temp.become(v_p);
  v_msg := pg_temp.try(format('update public.profiles set display_name = ''TaskDrop Support'' where id = %L', v_p));
  if v_msg is distinct from 'That name looks like the TaskDrop team. Please use your own name.' then raise exception 'FAIL: name: %', v_msg; end if;
  v_msg := pg_temp.try(format('update public.profiles set username = ''support_team'' where id = %L', v_p));
  if v_msg is distinct from 'That username looks like the TaskDrop team. Pick another.' then raise exception 'FAIL: username: %', v_msg; end if;
  if not public.username_taken('taskdr0p_help') then raise exception 'FAIL: a team name shows as free'; end if;
  if public.username_taken('padmini_' || left(replace(v_p::text, '-', ''), 6)) then raise exception 'FAIL: an ordinary username shows as taken'; end if;
  v_msg := pg_temp.try(format('update public.profiles set display_name = ''Prasad Mina'', username = %L where id = %L',
                              'pm_' || left(replace(v_p::text, '-', ''), 8), v_p));
  if v_msg is not null then raise exception 'FAIL: an ordinary name was refused: %', v_msg; end if;

  -- the team may use its own name
  perform pg_temp.become(v_staff);
  v_msg := pg_temp.try(format('update public.profiles set display_name = ''TaskDrop Support'' where id = %L', v_staff));
  if v_msg is not null then raise exception 'FAIL: staff could not use the team name: %', v_msg; end if;

  -- ---- 3. who a notice starts with ----
  perform pg_temp.as_owner();
  if private.who(v_p, 'A customer') <> 'Prasad' then raise exception 'FAIL: a first name was lost: %', private.who(v_p, 'A customer'); end if;
  update public.profiles set display_name = 'Official Ravi' where id = v_p;
  if private.who(v_p, 'A customer') <> 'A customer' then raise exception 'FAIL: a notice starts with a team word'; end if;
  update public.profiles set display_name = 'Prasad Mina' where id = v_p;

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_p, 'services', 'names 428 fixture', 100000, 240) returning id into v_task;
  -- they worked together before, so the customer may tell this worker about an open task
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_p, 'services', 'names 428 earlier job', 100000, 240) returning id into v_old;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_old, v_w, 100000, 240) returning id into v_bid;
  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, status) values (v_old, v_bid, v_w, 103000, 'released');
  update public.tasks set status = 'COMPLETED' where id = v_old;
  if not private.notify_helper_once(v_task, v_w) then raise exception 'FAIL: the worker could not be told'; end if;
  if not exists (select 1 from public.notifications where user_id = v_w and kind = 'task_shared' and title = 'Prasad shared a task with you') then
    raise exception 'FAIL: the notice does not start with the first name';
  end if;

  raise notice 'names_kept_for_the_team_428: all assertions passed';
end;
$$;

rollback;
