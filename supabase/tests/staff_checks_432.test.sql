-- Staff checks (migration 432): the suspended mark on payouts, staff stops on promotions, the last full admin, the
-- authenticator code on four staff calls, quiet alerts for test accounts only, and reports.
--
-- One transaction, rolled back: the test leaves no rows behind.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/staff_checks_432.test.sql

begin;

create or replace function pg_temp.become(p_user uuid, p_aal text default 'aal2') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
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

-- The message a statement is refused with, or null when it goes through.
create or replace function pg_temp.try(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end;
$$;

create or replace function pg_temp.person(p_name text, p_staff text default null, p_id uuid default gen_random_uuid()) returns uuid
language plpgsql as $$
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (p_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'staff432+' || p_id || '@taskdrop.test', '', now(), now(), now())
  on conflict (id) do nothing;
  insert into public.profiles (id, display_name) values (p_id, p_name) on conflict (id) do nothing;
  insert into public.wallets (user_id) values (p_id) on conflict (user_id) do nothing;
  if p_staff is not null then
    insert into public.user_roles (user_id, role) values (p_id, 'admin') on conflict do nothing;
    insert into public.admin_staff (user_id, staff_role) values (p_id, p_staff)
    on conflict (user_id) do update set staff_role = excluded.staff_role;
  end if;
  return p_id;
end;
$$;

create or replace function pg_temp.job(p_poster uuid, p_title text) returns uuid
language sql as $$
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (p_poster, 'services', p_title, 100000, 240) returning id;
$$;

create or replace function pg_temp.alerts(p_user uuid, p_like text) returns bigint
language sql as $$
  select count(*) from public.notifications where user_id = p_user and kind = 'staff_alert' and title || ' ' || coalesce(body, '') like p_like;
$$;

-- ---- 1. payouts say when the worker is suspended ----------------------------------------------------
do $$
declare
  v_fin    uuid := pg_temp.person('X Finance', 'finance');
  v_sup    uuid := pg_temp.person('X Support', 'support');
  v_poster uuid := pg_temp.person('X Poster');
  v_bad    uuid := pg_temp.person('Suspended Worker');
  v_back   uuid := pg_temp.person('Let Back In');
  v_ok     uuid := pg_temp.person('Fine Worker');
  v_w      uuid;
  v_task   uuid;
  v_hold   uuid;
  v_fn     text;
  v_res    jsonb;
begin
  foreach v_w in array array[v_bad, v_back, v_ok] loop
    v_task := pg_temp.job(v_poster, 'Payout 432');
    v_hold := gen_random_uuid();
    insert into public.task_holds (id, task_id, poster_id, worker_id, provider, status, offer_minor, charged_minor,
                                   fee_minor, commission_minor, worker_share_minor, release_minor, refund_minor, paid_at, settled_at)
    values (v_hold, v_task, v_poster, v_w, 'taskdrop_account', 'released', 100000, 103000, 3000, 10000, 90000, 90000, 0, now(), now());
    insert into public.worker_payouts (hold_id, task_id, worker_id, amount_minor, kind, rail, payout_key)
    values (v_hold, v_task, v_w, 90000, 'release', 'manual_bank', 'payout:test:' || v_hold);
  end loop;
  insert into public.user_suspensions (user_id, reason) values (v_bad, 'test');
  insert into public.user_suspensions (user_id, reason, lifted_at) values (v_back, 'test', now());

  foreach v_fn in array array['admin_worker_payout_queue', 'admin_worker_payout_queue_masked'] loop
    perform pg_temp.become(case when v_fn like '%masked' then v_sup else v_fin end);
    execute format('select jsonb_object_agg(q.worker_id, q.suspended) from public.%I(''due'') q where q.worker_id = any ($1)', v_fn)
       into v_res using array[v_bad, v_back, v_ok];
    perform pg_temp.as_owner();
    assert v_res = jsonb_build_object(v_bad, true, v_back, false, v_ok, false), v_fn || ' marks the suspended worker only: ' || coalesce(v_res::text, '<none>');
    assert not has_function_privilege('anon', 'public.' || v_fn || '(text)', 'execute'), v_fn || ' is closed to signed-out callers';
    assert has_function_privilege('authenticated', 'public.' || v_fn || '(text)', 'execute'), v_fn || ' is open to staff';
  end loop;
  perform pg_temp.become(v_sup);
  assert pg_temp.try('select * from public.admin_worker_payout_queue(''due'')') is not null, 'Support still cannot open the full list';
  perform pg_temp.as_owner();
end;
$$;

-- ---- 2. a line in the log does not stop a paid promotion; a staff stop does -------------------------
do $$
declare
  v_fin    uuid := pg_temp.person('X Finance', 'finance');
  v_viewer uuid := pg_temp.person('X Viewer', 'viewer');
  v_poster uuid := pg_temp.person('X Poster');
  v_t1     uuid := pg_temp.job(v_poster, 'Promo 432 forged');
  v_t2     uuid := pg_temp.job(v_poster, 'Promo 432 stopped');
  v_p1     public.task_promotions;
  v_p2     public.task_promotions;
  v_row    public.task_promotions;
  v_pay    uuid;
begin
  perform pg_temp.become(v_poster);
  v_p1 := public.start_promotion(v_t1, 3, 24000);
  v_p2 := public.start_promotion(v_t2, 3, 24000);
  perform public.cancel_promotion(v_p1.id);
  perform pg_temp.become(v_viewer);
  perform public.admin_log_event('pause_promotion', v_p1.id::text, 'task ' || v_t1 || '; not refunded (309); made up');
  perform pg_temp.become(v_fin);
  v_row := public.admin_pause_promotion(v_p2.id, 'policy');
  assert v_row.paused_by_staff_at is not null and v_row.status = 'cancelled', 'a staff stop is marked on the promotion';
  perform pg_temp.as_owner();

  insert into public.payments (user_id, task_id, purpose, amount_minor, provider_ref, status, paid_at, promotion_id)
  values (v_poster, v_t1, 'promotion', 24000, 'plink_432_forged', 'paid', now(), v_p1.id) returning id into v_pay;
  v_row := public.activate_promotion_from_payment(v_pay);
  assert v_row.status = 'active' and v_row.paused_by_staff_at is null, 'a made-up log line does not stop the paid promotion';

  insert into public.payments (user_id, task_id, purpose, amount_minor, provider_ref, status, paid_at, promotion_id)
  values (v_poster, v_t2, 'promotion', 24000, 'plink_432_stopped', 'paid', now(), v_p2.id) returning id into v_pay;
  v_row := public.activate_promotion_from_payment(v_pay);
  assert v_row.status = 'cancelled' and v_row.payment_id = v_pay, 'a staff stop is not undone by a late payment';

  perform pg_temp.become(v_poster);
  assert pg_temp.try(format('update public.task_promotions set paused_by_staff_at = null where id = %L', v_p2.id)) is not null
      or (select paused_by_staff_at from public.task_promotions where id = v_p2.id) is not null, 'the owner cannot clear the mark';
  perform pg_temp.as_owner();
end;
$$;

-- ---- 3. the last full admin -------------------------------------------------------------------------
do $$
declare
  v_a   uuid := pg_temp.person('Admin A', 'admin');
  v_b   uuid := pg_temp.person('Admin B', 'admin');
  v_f   uuid := pg_temp.person('X Finance', 'finance');
  v_new uuid := pg_temp.person('New Staff');
  v_err text;
begin
  -- Only A and B are full admins here (put back by the rollback).
  delete from public.user_roles where role = 'admin' and user_id not in (v_a, v_b, v_f);

  perform pg_temp.become(v_a);
  assert public.admin_set_admin(v_new, true), 'a full admin can still make an admin';
  assert not public.admin_set_admin(v_new, false), 'and take it away again';
  assert pg_temp.try(format('select public.admin_set_admin(%L, false)', v_a)) = 'You cannot remove your own admin access', 'not your own access';
  assert not public.admin_set_admin(v_b, false), 'one of two full admins can be removed';
  perform pg_temp.as_owner();
  assert (select count(*) from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and granted) > 0, 'a change of staff holds the lock';

  perform pg_temp.become(v_f);
  assert pg_temp.try(format('select public.admin_set_admin(%L, false)', v_a)) like 'Your staff role%', 'a smaller role cannot remove an admin (124)';
  perform pg_temp.as_owner();

  -- A is the last one now. The service key has no "own access" to protect, so only the count stands in the way.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  v_err := pg_temp.try(format('select public.admin_set_staff(%L, ''viewer'')', v_a));
  assert v_err like 'This is the last full admin%', 'nor given a smaller role: ' || coalesce(v_err, '<went through>');
  -- admin_set_admin refuses the service key, so its own count is reached only when the caller's role check is out of
  -- the way. It is taken out here, for this transaction only.
  perform pg_temp.as_owner();
  create or replace function private.require_admin_staff() returns void language plpgsql security definer set search_path = '' as 'begin end';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  v_err := pg_temp.try(format('select public.admin_set_admin(%L, false)', v_a));
  assert v_err like 'This is the last full admin%', 'the last full admin cannot be removed: ' || coalesce(v_err, '<went through>');
  assert not public.admin_set_admin(v_f, false), 'staff with a smaller role can be removed';
  perform pg_temp.as_owner();
  assert private.staff_role(v_a) = 'admin', 'A is still a full admin';
  assert (select count(*) = 2 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('admin_set_admin', 'admin_set_staff')
             and p.prosrc like '%hashtextextended(''staff-roles'', 0)%'), 'both take the same lock';
end;
$$;

-- ---- 4. the authenticator code ----------------------------------------------------------------------
do $$
declare
  v_admin  uuid := pg_temp.person('Admin C', 'admin');
  v_person uuid := pg_temp.person('Signed In Person');
  v_sql    text;
  v_err    text;
  v_calls  text[] := array[
    format('select public.admin_sign_out_everywhere(%L, ''test'')', v_person),
    format('select public.admin_clear_age_refusal(%L, null, null)', v_person),
    'select * from public.admin_payouts_waiting(5)'];
begin
  insert into public.settings (key, value) values ('admin_require_mfa', 'true'::jsonb)
  on conflict (key) do update set value = excluded.value;
  foreach v_sql in array v_calls loop
    perform pg_temp.become(v_admin, 'aal1');
    v_err := pg_temp.try(v_sql);
    perform pg_temp.become(v_admin, 'aal2');
    assert v_err like 'Verify your authenticator code first%', 'without the code: ' || v_sql || ' -> ' || coalesce(v_err, '<went through>');
    v_err := pg_temp.try(v_sql);
    assert v_err is null, 'with the code: ' || v_sql || ' -> ' || coalesce(v_err, '');
    perform pg_temp.as_owner();
  end loop;

  -- The server's own calls have no code to show.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  assert pg_temp.try('select * from public.admin_payouts_waiting(5)') is null, 'the service key is not asked';
  perform pg_temp.as_owner();

  -- Staging: the setting is off, so staff without an authenticator keep working.
  update public.settings set value = 'false'::jsonb where key = 'admin_require_mfa';
  foreach v_sql in array v_calls loop
    perform pg_temp.become(v_admin, 'aal1');
    v_err := pg_temp.try(v_sql);
    perform pg_temp.as_owner();
    assert v_err is null, 'with the setting off: ' || v_sql || ' -> ' || coalesce(v_err, '');
  end loop;
end;
$$;

-- ---- 5. "[e2e" is quiet only for the test accounts --------------------------------------------------
do $$
declare
  v_admin  uuid := pg_temp.person('Admin D', 'admin');
  v_person uuid := pg_temp.person('Real Person');
  v_seed   uuid := pg_temp.person('Seed Person', null, '5eed0000-0000-4000-8000-000000000001');
  v_fake   uuid := 'fa4e0001-0000-4000-8000-00000000a001';
begin
  assert private.is_test_account(v_seed) and private.is_test_account(v_fake), 'the two seed files are test accounts';
  assert not private.is_test_account(v_person) and not private.is_test_account(null), 'nobody else is';

  -- A dispute has no "except" person: the caller decides.
  perform pg_temp.become(v_person);
  perform set_config('role', 'postgres', true);
  perform private.notify_staff('money', 'Dispute opened', '"[e2e] real" needs a decision.');
  perform private.notify_staff('people', 'New help request', '[e2e real help.', v_person);
  perform pg_temp.become(v_seed);
  perform set_config('role', 'postgres', true);
  perform private.notify_staff('money', 'Dispute opened', '"[e2e] seed" needs a decision.');
  perform private.notify_staff('money', 'Dispute opened', '"Seed, plain title" needs a decision.');
  perform pg_temp.as_owner();
  -- Written by the server for a person: the "except" person decides.
  perform private.notify_staff('people', 'New help request', '[e2e] seed help.', v_seed);

  assert pg_temp.alerts(v_admin, '%[e2e] real%') = 1, 'a person writing "[e2e" in a title still reaches staff';
  assert pg_temp.alerts(v_admin, '%[e2e real help%') = 1, 'and in a help request';
  assert pg_temp.alerts(v_admin, '%[e2e] seed%') = 0, 'a test account stays quiet';
  assert pg_temp.alerts(v_admin, '%Seed, plain title%') = 1, 'a test account without the mark is announced as before';
end;
$$;

-- ---- 6. reports -------------------------------------------------------------------------------------
do $$
declare
  v_poster  uuid := pg_temp.person('R Poster');
  v_worker  uuid := pg_temp.person('R Worker');
  v_other   uuid := pg_temp.person('R Stranger');
  v_busy    uuid := pg_temp.person('R Busy');
  v_sup     uuid := pg_temp.person('R Support', 'support');
  v_sup2    uuid := pg_temp.person('R Support 2', 'support');
  v_task    uuid := pg_temp.job(v_poster, 'Report 432');
  v_suptask uuid := pg_temp.job(v_sup, 'Posted by staff 432');
  v_bid     uuid;
  v_msg     uuid;
  v_supmsg  uuid;
  v_review  uuid;
  v_supabout uuid;
  v_id      uuid;
  v_err     text;
  r         record;
begin
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task, v_worker, 100000, 240) returning id into v_bid;
  insert into public.assignments (task_id, bid_id, worker_id, status, escrow_minor) values (v_task, v_bid, v_worker, 'started', 100000);
  insert into public.messages (task_id, sender_id, body) values (v_task, v_poster, 'hello') returning id into v_msg;
  insert into public.messages (task_id, sender_id, body) values (v_suptask, v_sup, 'hello') returning id into v_supmsg;
  insert into public.reviews (task_id, author_id, subject_id, about_role, rating) values (v_task, v_poster, v_worker, 'worker', 1) returning id into v_review;
  insert into public.reviews (task_id, author_id, subject_id, about_role, rating) values (v_suptask, v_other, v_sup, 'poster', 1) returning id into v_supabout;

  -- The four kinds keep working, from the person who sees them.
  perform pg_temp.become(v_worker);
  v_id := public.report_content('message', v_msg, 'rude words');
  assert v_id is not null, 'a message in your own chat can be reported';
  assert public.report_content('message', v_msg, 'rude words again') = v_id, 'again gives back the same report';
  assert public.report_content('user', v_poster, 'rude') is not null, 'a person can be reported';
  assert public.report_content('task', v_task, 'not a real job') is not null, 'a task can be reported';
  assert public.report_content('review', v_review, 'not true') is not null, 'a review can be reported';

  assert pg_temp.try(format('select public.report_content(''message'', %L, ''x'')', gen_random_uuid())) = 'That message no longer exists', 'not an invented message';
  perform pg_temp.become(v_other);
  assert pg_temp.try(format('select public.report_content(''message'', %L, ''x'')', v_msg)) = 'That message no longer exists', 'not a message in somebody else''s chat';
  perform pg_temp.become(v_poster);
  assert pg_temp.try(format('select public.report_content(''message'', %L, ''x'')', v_msg)) = 'You cannot report yourself', 'not your own message';

  -- The daily limit: 20, counted over a day, and an open report of the same thing still comes back.
  perform pg_temp.as_owner();
  delete from public.settings where key = 'report_cap_day';
  insert into public.reports (reporter_id, target_type, target_id, reason, created_at)
  select v_busy, 'user', gen_random_uuid(), 'old', now() - interval '2 days' from generate_series(1, 30);
  insert into public.reports (reporter_id, target_type, target_id, reason)
  select v_busy, 'user', gen_random_uuid(), 'today' from generate_series(1, 19);
  perform pg_temp.become(v_busy);
  v_id := public.report_content('user', v_poster, 'number twenty');
  assert v_id is not null, 'the twentieth goes through';
  v_err := pg_temp.try(format('select public.report_content(''user'', %L, ''one more'')', v_worker));
  assert v_err = 'You can send up to 20 reports a day. Please come back tomorrow.', 'the next one does not: ' || coalesce(v_err, '<went through>');
  assert public.report_content('user', v_poster, 'again') = v_id, 'the open report still comes back';
  perform pg_temp.as_owner();

  -- Nobody on staff closes a report about themselves or their own things; a colleague can.
  for r in select * from (values ('user', v_sup), ('task', v_suptask), ('message', v_supmsg), ('review', v_supabout)) as x(kind, target) loop
    insert into public.reports (reporter_id, target_type, target_id, reason) values (v_poster, r.kind, r.target, 'about staff') returning id into v_id;
    perform pg_temp.become(v_sup);
    v_err := pg_temp.try(format('select public.admin_resolve_report(%L, ''dismissed'', ''mine'')', v_id));
    assert pg_temp.try(format('select public.admin_warn_user(%L, ''x'', %L)', v_other, v_id)) like 'This report is about you%',
      r.kind || ': nor by warning somebody else over it';
    perform pg_temp.become(v_sup2);
    assert v_err like 'This report is about you%', r.kind || ': not closed by the person it is about: ' || coalesce(v_err, '<went through>');
    perform public.admin_resolve_report(v_id, 'dismissed', 'looked at it');
    assert pg_temp.try(format('select public.admin_resolve_report(%L, ''dismissed'')', v_id)) = 'That report is already handled', 'closed once';
    perform pg_temp.as_owner();
    assert (select status = 'dismissed' and handled_by = v_sup2 and resolution = 'looked at it' from public.reports where id = v_id), r.kind || ': closed by a colleague';
  end loop;

  select id into v_id from public.reports where target_type = 'message' and target_id = v_msg and reporter_id = v_worker;
  perform pg_temp.become(v_sup);
  perform public.admin_warn_user(v_poster, 'be kind', v_id);
  perform pg_temp.as_owner();
  assert (select status from public.reports where id = v_id) = 'actioned', 'reports about others are closed as before';
end;
$$;

rollback;
