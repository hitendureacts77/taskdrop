-- Migration 280 (top-notch support, Piece S): internal notes stay with staff, a request can only name the caller's own
-- task, rating is once and only when resolved, reopen has a 14-day window, staff-only actions refuse everyone else.
-- Rolls back; leaves nothing.
--
-- private.is_admin() is true for any session whose session_user is postgres (migration 040), which is what psql is,
-- so it is replaced for this transaction by the rule PostgREST callers get (the admin role in user_roles), as in
-- admin_quick_wins.test.sql.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/support_top_notch.test.sql

begin;

create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = 'public' as
$$ select coalesce(private.has_role(auth.uid(), 'admin'), false) $$;

create or replace function pg_temp.as_user(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
end;
$$;

-- null when the statement ran; otherwise the error message.
create or replace function pg_temp.try(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end;
$$;

do $$
declare
  v_owner    uuid := gen_random_uuid();   -- opens the request
  v_worker   uuid := gen_random_uuid();   -- hired on the owner's task
  v_stranger uuid := gen_random_uuid();
  v_admin    uuid := gen_random_uuid();
  v_support  uuid := gen_random_uuid();
  v_viewer   uuid := gen_random_uuid();
  v_finance  uuid := gen_random_uuid();
  v_task     uuid;
  v_other    uuid;   -- the stranger's task
  v_bid      uuid;
  v_t        public.support_tickets;
  v_t2       public.support_tickets;
  v_m        public.support_messages;
  v_n        integer;
  v_err      text;
  v_u        uuid;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'stn+' || u || '@taskdrop.test', '', now(), now(), now()
  from unnest(array[v_owner, v_worker, v_stranger, v_admin, v_support, v_viewer, v_finance]) u;
  insert into public.profiles (id, display_name)
  select x, 'STN ' || left(x::text, 8) from unnest(array[v_owner, v_worker, v_stranger, v_admin, v_support, v_viewer, v_finance]) x
  on conflict (id) do nothing;
  insert into public.user_roles (user_id, role)
  select x, 'admin'::app_role from unnest(array[v_admin, v_support, v_viewer, v_finance]) x
  on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role)
  values (v_support, 'support'), (v_viewer, 'viewer'), (v_finance, 'finance')
  on conflict (user_id) do update set staff_role = excluded.staff_role;

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_owner, 'services', 'STN fix the tap', 50000, 120) returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, v_worker, 50000, 120) returning id into v_bid;
  insert into public.assignments (task_id, bid_id, worker_id, status, escrow_minor)
  values (v_task, v_bid, v_worker, 'assigned'::public.assignment_status, 50000);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_stranger, 'services', 'STN someone else', 50000, 120) returning id into v_other;

  set local role authenticated;

  -- ------------------------------------------------------------ opening ----
  perform pg_temp.as_user(v_owner);
  v_err := pg_temp.try(format($q$ select public.open_support_ticket('task', 'About a task that is not mine', null, %L::uuid, '{}'::text[]) $q$, v_other));
  assert v_err like 'You can only ask about a task you posted or were hired for%', 'cannot link someone else''s task: ' || coalesce(v_err, 'ran');
  v_err := pg_temp.try(format($q$ select public.open_support_ticket('task', 'About a task that does not exist', null, %L::uuid, '{}'::text[]) $q$, gen_random_uuid()));
  assert v_err like 'You can only ask about%', 'a made-up task id gets the same refusal';
  v_err := pg_temp.try(format($q$ select public.open_support_ticket('bug', 'With a photo that is not mine', null, null::uuid, array[%L]) $q$, v_stranger || '/x.jpg'));
  assert v_err is not null, 'cannot attach a file from someone else''s folder';
  v_err := pg_temp.try($q$ select public.open_support_ticket('bug', 'Four photos', null, null::uuid, array['a','b','c','d']) $q$);
  assert v_err like 'You can add up to 3 photos%', 'at most 3 photos';

  select * into v_t from public.open_support_ticket('safety', 'Someone was rude to me at the door', 'Task', v_task, '{}'::text[]);
  assert v_t.task_id = v_task and v_t.priority = 'urgent' and v_t.number is not null, 'opened with the task, urgent for safety, numbered';
  select count(*) into v_n from public.notifications
   where user_id = v_owner and ticket_id = v_t.id and title = format('We got your message (#%s)', v_t.number);
  assert v_n = 1, 'the receipt notification carries the number';

  -- The old three-argument call still works: no task, normal priority for a bug.
  select * into v_t2 from public.open_support_ticket('bug', 'The old app still opens requests');
  assert v_t2.task_id is null and v_t2.priority = 'normal', 'old call shape works';
  select * into v_t2 from public.open_support_ticket('payment', 'Payment topic is high', null);
  assert v_t2.priority = 'high', 'payment -> high';

  -- The hired worker may name the task too.
  perform pg_temp.as_user(v_worker);
  select * into v_t2 from public.open_support_ticket('task', 'The poster is not answering', null, v_task, '{}'::text[]);
  assert v_t2.task_id = v_task, 'the hired worker can link the task';

  -- ------------------------------------------------------- internal notes ----
  perform pg_temp.as_user(v_owner);
  v_err := pg_temp.try(format($q$ select public.add_support_note(%L, 'I am not staff') $q$, v_t.id));
  assert v_err is not null, 'a person cannot add an internal note';
  foreach v_u in array array[v_viewer, v_finance] loop
    perform pg_temp.as_user(v_u);
    assert pg_temp.try(format($q$ select public.add_support_note(%L, 'viewer note') $q$, v_t.id)) is not null, 'viewer/finance cannot add notes';
    assert pg_temp.try(format($q$ select public.assign_support_ticket(%L, null) $q$, v_t.id)) is not null, 'viewer/finance cannot assign';
    assert pg_temp.try(format($q$ select public.set_support_priority(%L, 'high') $q$, v_t.id)) is not null, 'viewer/finance cannot set priority';
  end loop;

  perform pg_temp.as_user(v_support);
  select * into v_m from public.add_support_note(v_t.id, 'Checked the chat: the worker was polite. Ask for details.');
  assert v_m.internal and v_m.from_staff, 'a note is internal and from staff';
  select * into v_t2 from public.assign_support_ticket(v_t.id, null);
  assert v_t2.assignee_id = v_support, 'null assignee means me';
  select * into v_t2 from public.assign_support_ticket(v_t.id, v_admin);
  assert v_t2.assignee_id = v_admin, 'assign to another staff member';
  assert pg_temp.try(format($q$ select public.assign_support_ticket(%L, %L) $q$, v_t.id, v_owner)) like 'That person is not on the support team%',
    'cannot assign to a non-staff person';
  assert pg_temp.try(format($q$ select public.assign_support_ticket(%L, %L) $q$, v_t.id, v_viewer)) is not null,
    'cannot assign to a viewer';
  select * into v_t2 from public.set_support_priority(v_t.id, 'normal');
  assert v_t2.priority = 'normal', 'staff can change priority';
  assert pg_temp.try(format($q$ select public.set_support_priority(%L, 'panic') $q$, v_t.id)) is not null, 'unknown priority refused';
  perform pg_temp.as_user(v_owner);
  select count(*) into v_n from public.notifications where user_id = v_owner and ticket_id = v_t.id;
  assert v_n = 1, 'a note does not notify the person (only the receipt so far)';

  perform pg_temp.as_user(v_support);
  perform public.reply_support_ticket(v_t.id, 'Sorry to hear that. Can you tell us when it happened?');
  select first_response_at into v_t2.first_response_at from public.support_tickets where id = v_t.id;
  assert v_t2.first_response_at is not null, 'the first staff reply stamps first_response_at';

  -- The owner reads the thread without the note; staff read it with the note.
  perform pg_temp.as_user(v_owner);
  select count(*) into v_n from public.support_messages where ticket_id = v_t.id;
  assert v_n = 2, 'the owner sees their message and the reply, not the note (saw ' || v_n || ')';
  select count(*) into v_n from public.support_messages where ticket_id = v_t.id and internal;
  assert v_n = 0, 'the owner never reads an internal row';
  perform pg_temp.as_user(v_stranger);
  select count(*) into v_n from public.support_messages where ticket_id = v_t.id;
  assert v_n = 0, 'a stranger reads nothing';
  perform pg_temp.as_user(v_viewer);
  select count(*) into v_n from public.support_messages where ticket_id = v_t.id;
  assert v_n = 3, 'staff read every message, the note included';

  -- ------------------------------------------------------ rate and reopen ----
  perform pg_temp.as_user(v_owner);
  assert pg_temp.try(format($q$ select public.rate_support_ticket(%L, 5, null) $q$, v_t.id)) like 'You can rate a request once it is resolved%',
    'cannot rate an open request';
  assert pg_temp.try(format($q$ select public.reopen_support_ticket(%L) $q$, v_t.id)) like 'That request is still open%',
    'cannot reopen an open request';

  perform pg_temp.as_user(v_support);
  perform public.resolve_support_ticket(v_t.id);
  select * into v_t2 from public.support_tickets where id = v_t.id;
  assert v_t2.status = 'resolved' and v_t2.resolved_at is not null, 'resolving stamps resolved_at';

  perform pg_temp.as_user(v_owner);
  assert pg_temp.try(format($q$ select public.reply_support_ticket(%L, 'one more thing') $q$, v_t.id)) like 'This request is closed%',
    'the owner reopens on purpose, not by replying';
  perform pg_temp.as_user(v_stranger);
  assert pg_temp.try(format($q$ select public.rate_support_ticket(%L, 1, 'bad') $q$, v_t.id)) like 'That conversation does not exist%',
    'a stranger cannot rate it';
  assert pg_temp.try(format($q$ select public.reopen_support_ticket(%L) $q$, v_t.id)) like 'That conversation does not exist%',
    'a stranger cannot reopen it';
  perform pg_temp.as_user(v_support);
  assert pg_temp.try(format($q$ select public.rate_support_ticket(%L, 5, null) $q$, v_t.id)) is not null, 'staff cannot rate for the person';

  perform pg_temp.as_user(v_owner);
  assert pg_temp.try(format($q$ select public.rate_support_ticket(%L, 6, null) $q$, v_t.id)) is not null, 'six stars refused';
  select * into v_t2 from public.rate_support_ticket(v_t.id, 4, '  Quick and kind  ');
  assert v_t2.rating = 4 and v_t2.rating_note = 'Quick and kind' and v_t2.rated_at is not null, 'rated once';
  assert pg_temp.try(format($q$ select public.rate_support_ticket(%L, 5, null) $q$, v_t.id)) like 'You already rated this request%',
    'cannot rate twice';

  select * into v_t2 from public.reopen_support_ticket(v_t.id);
  assert v_t2.status = 'waiting' and v_t2.reopened_count = 1, 'reopened within the window';

  -- Outside the 14-day window.
  reset role;
  -- Two steps: closing stamps resolved_at = now() (the trigger), then it is moved back.
  update public.support_tickets set status = 'resolved' where id = v_t.id;
  update public.support_tickets set resolved_at = now() - interval '15 days' where id = v_t.id;
  set local role authenticated;
  perform pg_temp.as_user(v_owner);
  assert pg_temp.try(format($q$ select public.reopen_support_ticket(%L) $q$, v_t.id)) like 'This request was closed more than 14 days ago%',
    'no reopen after 14 days';

  -- The cap on reopening.
  reset role;
  update public.support_tickets set resolved_at = now(), reopened_count = 5 where id = v_t.id;
  set local role authenticated;
  perform pg_temp.as_user(v_owner);
  assert pg_temp.try(format($q$ select public.reopen_support_ticket(%L) $q$, v_t.id)) like 'You have reopened this request several times%',
    'reopen is capped';

  reset role;
end;
$$;

rollback;
