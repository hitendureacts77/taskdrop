-- One set-based read rule on tasks sees exactly what the three old rules saw (migration 274, G1).
--
-- What is asserted:
--   1. tasks has exactly one SELECT policy, tasks_read; the old three are gone; it calls none of
--      the per-row helpers and wraps every set and is_admin() in (select ...) so each runs once.
--   2. For a seeded set of tasks (open, locked, completed, cancelled; hidden by moderation or not;
--      posted by someone the viewer blocked or who blocked the viewer) every viewer sees exactly
--      the same rows under tasks_read as under the three old policies, rebuilt here verbatim:
--      the poster, a second poster, a bidder, the assigned worker, a person the poster blocked,
--      a person who blocked the poster, a stranger, and an admin.
--   3. Spot checks of the meaning, so the equality is not empty: a stranger sees open tasks but
--      not a hidden one or a locked one; the blocked person does not see the blocker's open task;
--      the assigned worker sees the hidden job they work on; the bidder sees the cancelled job
--      they bid on; the admin sees everything.
--   4. The new helpers are callable by signed-in people only.
--
-- private.is_admin() is true for this psql connection (session_user postgres, migration 040), so
-- it is replaced inside this transaction by the role check alone, as column_lockdown.test.sql does.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/tasks_read_rule.test.sql

begin;

create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = 'public' as
$$ select coalesce(private.has_role(auth.uid(), 'admin'), false) $$;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'test+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, p_name) on conflict (id) do nothing;
  return v_user;
end;
$$;

-- 1. shape
do $$
declare
  v_qual text;
begin
  assert (select array_agg(polname::text order by polname) from pg_policy
           where polrelid = 'public.tasks'::regclass and polcmd = 'r') = array['tasks_read'],
    'tasks must have exactly one SELECT policy, tasks_read';
  select pg_get_expr(polqual, polrelid) into v_qual from pg_policy
   where polrelid = 'public.tasks'::regclass and polname = 'tasks_read';
  assert v_qual !~ '(user_bid_on_task|user_assigned_task|blocked_between|task_is_hidden|has_assignment)',
    format('tasks_read still calls a per-row helper: %s', v_qual);
  assert v_qual !~ '(?<!SELECT )private\.(is_admin|my_bid_task_ids|my_assigned_task_ids|my_blocked_people|hidden_task_ids)\(\)',
    format('tasks_read calls a helper outside (select ...), so it would run per row: %s', v_qual);
end;
$$;

do $$
declare
  v_p   uuid := pg_temp.make_user('Poster One');
  v_q   uuid := pg_temp.make_user('Poster Two');
  v_b   uuid := pg_temp.make_user('Bidder');
  v_w   uuid := pg_temp.make_user('Assigned Worker');
  v_x   uuid := pg_temp.make_user('Blocked By Poster');
  v_y   uuid := pg_temp.make_user('Blocked The Poster');
  v_s   uuid := pg_temp.make_user('Stranger');
  v_a   uuid := pg_temp.make_user('Admin');
  v_viewers uuid[];
  v_tasks uuid[] := '{}';
  t_p_open uuid; t_p_open_hidden uuid; t_p_locked uuid; t_p_done_hidden uuid; t_p_cancel uuid; t_p_done_bid uuid;
  t_q_open uuid; t_q_open_hidden uuid; t_q_cancel_bid uuid; t_q_locked_hidden uuid; t_x_open uuid; t_y_open uuid;
  v_bid uuid;
  v_new text[] := '{}';
  v_seen uuid[];
  v_old uuid[];
  i int;
  rec record;
begin
  v_viewers := array[v_p, v_q, v_b, v_w, v_x, v_y, v_s, v_a];
  insert into public.user_roles (user_id, role) values (v_a, 'admin');
  insert into public.blocks (blocker_id, blocked_id) values (v_p, v_x), (v_y, v_p);

  -- Every task starts open so bids and assignments can be added, then moves to its status.
  for rec in select * from (values
      ('p_open', v_p), ('p_open_hidden', v_p), ('p_locked', v_p), ('p_done_hidden', v_p), ('p_cancel', v_p), ('p_done_bid', v_p),
      ('q_open', v_q), ('q_open_hidden', v_q), ('q_cancel_bid', v_q), ('q_locked_hidden', v_q), ('x_open', v_x), ('y_open', v_y)
    ) as s(name, poster) loop
    insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
    values (rec.poster, 'services', 'Read rule 274 ' || rec.name, 100000, 240) returning id into v_bid;
    v_tasks := v_tasks || v_bid;
    case rec.name
      when 'p_open' then t_p_open := v_bid;           when 'p_open_hidden' then t_p_open_hidden := v_bid;
      when 'p_locked' then t_p_locked := v_bid;       when 'p_done_hidden' then t_p_done_hidden := v_bid;
      when 'p_cancel' then t_p_cancel := v_bid;       when 'p_done_bid' then t_p_done_bid := v_bid;
      when 'q_open' then t_q_open := v_bid;           when 'q_open_hidden' then t_q_open_hidden := v_bid;
      when 'q_cancel_bid' then t_q_cancel_bid := v_bid; when 'q_locked_hidden' then t_q_locked_hidden := v_bid;
      when 'x_open' then t_x_open := v_bid;           when 'y_open' then t_y_open := v_bid;
    end case;
  end loop;

  -- Bids from the bidder; the worker bids and is assigned.
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values
    (t_p_done_bid, v_b, 90000, 120), (t_q_cancel_bid, v_b, 90000, 120), (t_p_open, v_b, 90000, 120);
  foreach v_bid in array array[t_p_locked, t_p_done_hidden, t_q_locked_hidden] loop
    insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
    values (v_bid, v_w, 95000, 120);
    insert into public.assignments (task_id, bid_id, worker_id, escrow_minor)
    select v_bid, b.id, v_w, 95000 from public.bids b where b.task_id = v_bid and b.worker_id = v_w;
  end loop;

  update public.tasks set status = 'LOCKED' where id in (t_p_locked, t_q_locked_hidden);
  update public.tasks set status = 'COMPLETED', completed_at = now() where id in (t_p_done_hidden, t_p_done_bid);
  update public.tasks set status = 'CANCELLED' where id in (t_p_cancel, t_q_cancel_bid);
  insert into public.content_hidden (task_id, reason) values
    (t_p_open_hidden, 'test'), (t_p_done_hidden, 'test'), (t_q_open_hidden, 'test'), (t_q_locked_hidden, 'test');

  -- 2a. What each viewer sees under tasks_read.
  for i in 1 .. cardinality(v_viewers) loop
    perform set_config('request.jwt.claims', json_build_object('sub', v_viewers[i], 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    select coalesce(array_agg(id order by id), '{}') into v_seen from public.tasks where id = any (v_tasks);
    perform set_config('role', 'postgres', true);
    v_new := v_new || array_to_string(v_seen, ',');

    -- 3. Spot checks.
    if v_viewers[i] = v_s then
      assert t_p_open = any (v_seen) and t_q_open = any (v_seen), 'a stranger sees open tasks';
      assert not (t_p_open_hidden = any (v_seen)), 'a stranger does not see a hidden open task';
      assert not (t_p_locked = any (v_seen)), 'a stranger does not see a locked task';
    elsif v_viewers[i] = v_x then
      assert not (t_p_open = any (v_seen)), 'the person the poster blocked does not see the poster''s open task';
      assert t_q_open = any (v_seen), 'the blocked person still sees other people''s open tasks';
    elsif v_viewers[i] = v_y then
      assert not (t_p_open = any (v_seen)), 'the person who blocked the poster does not see the poster''s open task';
    elsif v_viewers[i] = v_w then
      assert t_q_locked_hidden = any (v_seen) and t_p_done_hidden = any (v_seen), 'the assigned worker sees hidden jobs they work on';
    elsif v_viewers[i] = v_b then
      assert t_q_cancel_bid = any (v_seen) and t_p_done_bid = any (v_seen), 'the bidder sees closed jobs they bid on';
      assert not (t_p_cancel = any (v_seen)), 'the bidder does not see a closed job they never bid on';
    elsif v_viewers[i] = v_a then
      assert cardinality(v_seen) = cardinality(v_tasks), format('the admin sees all %s tasks, saw %s', cardinality(v_tasks), cardinality(v_seen));
    elsif v_viewers[i] = v_p then
      assert t_p_open_hidden = any (v_seen) and t_p_cancel = any (v_seen) and not (t_y_open = any (v_seen)),
        'the poster sees all their own tasks and not the open task of someone who blocked them';
    end if;
  end loop;

  -- 2b. Rebuild the three old policies verbatim (as on staging before 274), drop tasks_read.
  drop policy tasks_read on public.tasks;
  create policy tasks_select_visible on public.tasks for select using (
    (status = 'OPEN'::task_status) or (poster_id = (select auth.uid())) or (select private.is_admin())
    or private.user_bid_on_task(id, (select auth.uid())) or private.user_assigned_task(id, (select auth.uid())));
  create policy tasks_hide_blocked on public.tasks as restrictive for select using (
    (status <> 'OPEN'::task_status) or (poster_id = (select auth.uid()))
    or (not private.blocked_between((select auth.uid()), poster_id)) or (select private.is_admin()));
  create policy tasks_hide_moderated on public.tasks as restrictive for select using (
    (not private.task_is_hidden(id)) or (poster_id = (select auth.uid()))
    or private.has_assignment(id, (select auth.uid())) or (select private.is_admin()));

  for i in 1 .. cardinality(v_viewers) loop
    perform set_config('request.jwt.claims', json_build_object('sub', v_viewers[i], 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    select coalesce(array_agg(id order by id), '{}') into v_old from public.tasks where id = any (v_tasks);
    perform set_config('role', 'postgres', true);
    assert v_new[i] = array_to_string(v_old, ','),
      format('viewer %s of %s: tasks_read showed %s tasks, the old rules %s', i, cardinality(v_viewers),
             cardinality(string_to_array(v_new[i], ',')), cardinality(v_old));
  end loop;

  -- 4. The helpers: signed-in yes, signed-out no.
  assert has_function_privilege('authenticated', 'private.my_bid_task_ids()', 'execute')
     and has_function_privilege('authenticated', 'private.my_assigned_task_ids()', 'execute')
     and has_function_privilege('authenticated', 'private.my_blocked_people()', 'execute')
     and has_function_privilege('authenticated', 'private.hidden_task_ids()', 'execute'),
    'signed-in people must be able to run the tasks_read helpers';
  assert not (has_function_privilege('anon', 'private.my_bid_task_ids()', 'execute')
           or has_function_privilege('anon', 'private.my_assigned_task_ids()', 'execute')
           or has_function_privilege('anon', 'private.my_blocked_people()', 'execute')
           or has_function_privilege('anon', 'private.hidden_task_ids()', 'execute')),
    'signed-out visitors must not run the tasks_read helpers';

  raise notice 'tasks_read_rule: all checks passed';
end;
$$;

rollback;
