-- Migration 364 (plan task 1.41, area T): role checks on admin reads, team alerts read per person, payouts waiting.
--
--   * Sales is refused admin_payouts_waiting; Viewer and Finance may read it, and it carries no bank or UPI details.
--   * admin_staff_performance: a full admin sees every colleague, any other role only its own row.
--   * Team alerts: each staff member has their own read state; nobody can mark one read for someone else or for the
--     whole team; Sales reads alerts without company money and not the money ones.
--   * admin_log_event always writes the caller as actor.
--
-- private.is_admin() is true for any session whose session_user is postgres, so it is replaced for this transaction by
-- the rule PostgREST callers get (the admin role in user_roles), as in admin_money_totals.test.sql. Rolls back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/admin_roles_alerts.test.sql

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

create or replace function pg_temp.as_owner() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
end;
$$;

do $$
declare
  v_admin   uuid := gen_random_uuid();
  v_finance uuid := gen_random_uuid();
  v_support uuid := gen_random_uuid();
  v_sales   uuid := gen_random_uuid();
  v_viewer  uuid := gen_random_uuid();
  v_staff   uuid[];
  v_help    uuid;
  v_digest  uuid;
  v_match   uuid;
  v_n       int;
  v_ok      boolean;
  v_err     text;
  v_cols    text;
begin
  v_staff := array[v_admin, v_finance, v_support, v_sales, v_viewer];
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select x, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'ra+' || x || '@taskdrop.test', '', now(), now(), now()
    from unnest(v_staff) x;
  insert into public.profiles (id, display_name)
  select x, 'Zzra ' || left(x::text, 13) from unnest(v_staff) x
  on conflict (id) do update set display_name = excluded.display_name;
  insert into public.user_roles (user_id, role) select x, 'admin'::app_role from unnest(v_staff) x on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role)
  values (v_finance, 'finance'), (v_support, 'support'), (v_sales, 'sales'), (v_viewer, 'viewer')
  on conflict (user_id) do update set staff_role = excluded.staff_role;

  insert into public.admin_alerts (kind, title, body) values ('support', 'Zzra help', 'x') returning id into v_help;
  insert into public.admin_alerts (kind, title, body) values ('digest', 'Zzra brief', 'x') returning id into v_digest;
  insert into public.admin_alerts (kind, title, body) values ('money_mismatch', 'Zzra mismatch', 'Our record 1, Razorpay 2') returning id into v_match;

  -- ---- payouts waiting: Sales refused; Viewer and Finance read it; no bank details in the result -------------------
  select string_agg(a, ',') into v_cols
    from (select unnest(p.proargnames) a from pg_proc p where p.oid = 'public.admin_payouts_waiting(integer)'::regprocedure) x;
  if v_cols ~* '(upi|account|ifsc|holder|vpa)' then raise exception 'FAIL: payouts waiting returns bank details: %', v_cols; end if;
  if has_function_privilege('anon', 'public.admin_payouts_waiting(integer)', 'execute') then
    raise exception 'FAIL: signed-out callers can run admin_payouts_waiting';
  end if;

  perform pg_temp.as_user(v_sales);
  set local role authenticated;
  v_ok := false;
  begin
    perform * from public.admin_payouts_waiting(10);
  exception when insufficient_privilege then v_ok := true;
  end;
  if not v_ok then raise exception 'FAIL: Sales read the payouts waiting'; end if;
  reset role;

  foreach v_err in array array[v_viewer::text, v_finance::text] loop
    perform pg_temp.as_user(v_err::uuid);
    set local role authenticated;
    perform * from public.admin_payouts_waiting(10);
    reset role;
  end loop;

  -- ---- team performance: full admin sees all five, others only themselves ---------------------------------------
  perform pg_temp.as_user(v_admin);
  set local role authenticated;
  select count(*) into v_n from public.admin_staff_performance(now() - interval '7 days', now()) p where p.user_id = any (v_staff);
  if v_n <> 5 then raise exception 'FAIL: a full admin sees % of 5 colleagues', v_n; end if;
  reset role;

  foreach v_err in array array[v_finance::text, v_support::text, v_sales::text, v_viewer::text] loop
    perform pg_temp.as_user(v_err::uuid);
    set local role authenticated;
    select count(*) into v_n from public.admin_staff_performance(now() - interval '7 days', now());
    if v_n <> 1 then raise exception 'FAIL: role of % sees % rows of team performance', v_err, v_n; end if;
    select count(*) into v_n from public.admin_staff_performance(now() - interval '7 days', now()) p where p.user_id = v_err::uuid;
    if v_n <> 1 then raise exception 'FAIL: % does not see its own row', v_err; end if;
    reset role;
  end loop;

  -- ---- alerts: read per person ------------------------------------------------------------------------------------
  perform pg_temp.as_user(v_support);
  set local role authenticated;
  select count(*) into v_n from public.admin_alerts_mine where id in (v_help, v_digest) and read_at is null;
  if v_n <> 2 then raise exception 'FAIL: support sees % of 2 new alerts unread', v_n; end if;
  insert into public.admin_alert_reads (alert_id) values (v_help);
  if (select read_at from public.admin_alerts_mine where id = v_help) is null then
    raise exception 'FAIL: support''s own read did not show';
  end if;
  -- Not for someone else.
  v_ok := false;
  begin
    insert into public.admin_alert_reads (alert_id, user_id) values (v_digest, v_finance);
  exception when insufficient_privilege or check_violation then v_ok := true;
  end;
  if not v_ok then raise exception 'FAIL: support marked an alert read for finance'; end if;
  -- Not for the whole team.
  v_ok := false;
  begin
    update public.admin_alerts set read_at = now() where id = v_digest;
  exception when insufficient_privilege then v_ok := true;
  end;
  if not v_ok then raise exception 'FAIL: support can still mark an alert read for the whole team'; end if;
  reset role;

  perform pg_temp.as_user(v_finance);
  set local role authenticated;
  if (select read_at from public.admin_alerts_mine where id = v_help) is not null then
    raise exception 'FAIL: support''s read cleared the alert for finance too';
  end if;
  select count(*) into v_n from public.admin_alert_reads where alert_id = v_help;
  if v_n <> 0 then raise exception 'FAIL: finance can see other people''s read marks'; end if;
  reset role;

  -- Viewer may keep its own list tidy (changes nothing anyone else sees), and undo it.
  perform pg_temp.as_user(v_viewer);
  set local role authenticated;
  insert into public.admin_alert_reads (alert_id) values (v_digest);
  delete from public.admin_alert_reads where alert_id = v_digest;
  if (select read_at from public.admin_alerts_mine where id = v_digest) is not null then
    raise exception 'FAIL: viewer''s undo did not make the alert unread again';
  end if;
  reset role;

  -- Sales: the help alert yes, the money brief no.
  perform pg_temp.as_user(v_sales);
  set local role authenticated;
  if not exists (select 1 from public.admin_alerts_mine where id = v_help) then raise exception 'FAIL: Sales cannot see a help alert'; end if;
  if exists (select 1 from public.admin_alerts_mine where id = v_digest) then raise exception 'FAIL: Sales sees the money brief'; end if;
  if exists (select 1 from public.admin_alerts where id = v_match) then raise exception 'FAIL: Sales sees a money mismatch alert'; end if;
  reset role;

  -- ---- admin_log_event writes the caller, Viewer included -------------------------------------------------------
  perform pg_temp.as_user(v_viewer);
  set local role authenticated;
  perform public.admin_log_event('people.export', 'zzra-test', 'viewer export');
  reset role;
  perform pg_temp.as_owner();
  select count(*) into v_n from public.admin_audit_log where target_id = 'zzra-test' and actor = v_viewer;
  if v_n <> 1 then raise exception 'FAIL: admin_log_event did not write the caller as actor (% rows)', v_n; end if;

  raise notice 'admin_roles_alerts: all assertions passed';
end $$;

rollback;
