-- Migration 386 (holes H87 to H90): admin guards held by the database, not only by the panel.
--
--   1. H87 the authenticator code: launch areas and the AI block need it (staff roles already did; your own alerts do not).
--   2. H88 the audit trail: a CRM note and a help-request change are logged in the same transaction, never the note text.
--   3. H89 a staff member who is the job's worker or customer cannot decide its dispute; another staff member can.
--   4. H90 broadcasts: the same message twice in 2 minutes and a 4th in a minute are refused.
--
-- One transaction, rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/admin_db_guards_386.test.sql

begin;

-- As in role_doors.test.sql: psql is postgres, which private.is_admin() treats as an admin, so the real rule
-- (the admin role in user_roles) stands in for this transaction.
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = 'public' as
$$ select coalesce(private.has_role(auth.uid(), 'admin'), false) $$;

create or replace function pg_temp.become(p_user uuid, p_aal text default 'aal2') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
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

-- Run p_sql as p_user with p_aal, then go back to the owner. Null when it ran; otherwise the error text.
create or replace function pg_temp.try_as(p_user uuid, p_aal text, p_sql text) returns text
language plpgsql as $$
declare
  v_err text;
begin
  begin
    perform pg_temp.become(p_user, p_aal);
    execute p_sql;
  exception when others then
    v_err := sqlerrm;
  end;
  perform pg_temp.as_owner();
  return v_err;
end;
$$;

create or replace function pg_temp.person(p_tag text) returns uuid
language plpgsql as $$
declare
  v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'guards386+' || p_tag || '+' || v || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v, 'Guards 386 ' || p_tag) on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v) on conflict (user_id) do nothing;
  return v;
end;
$$;

create or replace function pg_temp.staff(p_tag text, p_role text) returns uuid
language plpgsql as $$
declare
  v uuid := pg_temp.person(p_tag);
begin
  insert into public.user_roles (user_id, role) values (v, 'admin') on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role, notify) values (v, p_role, true)
  on conflict (user_id) do update set staff_role = excluded.staff_role;
  return v;
end;
$$;

-- A disputed task paid the old way (as in no_wallet_339.test.sql).
create or replace function pg_temp.disputed_task(p_poster uuid, p_worker uuid) returns uuid
language plpgsql as $$
declare
  v_task uuid;
  v_bid  uuid;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, status, locked_minor,
                            funded_at, funded_via, funded_minor, auto_complete_at)
  values (p_poster, 'services', 'Disputed 386', 100000, 240, 'DISPUTED'::task_status, 100000,
          now(), 'wallet', 103000, now() + interval '3 days')
  returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, p_worker, 100000, 240) returning id into v_bid;
  insert into public.assignments (task_id, bid_id, worker_id, status, escrow_minor)
  values (v_task, v_bid, p_worker, 'started'::assignment_status, 100000);
  return v_task;
end;
$$;

do $$
declare
  v_admin   uuid;
  v_admin2  uuid;
  v_finance uuid;
  v_support uuid;
  v_person  uuid;
  v_task    uuid;
  v_err     text;
  v_log     jsonb;
begin
  perform pg_temp.as_owner();
  update public.settings set value = 'true'::jsonb where key = 'admin_require_mfa';
  if not found then
    insert into public.settings (key, value) values ('admin_require_mfa', 'true'::jsonb);
  end if;

  v_admin   := pg_temp.staff('admin', 'admin');
  v_admin2  := pg_temp.staff('admin2', 'admin');
  v_finance := pg_temp.staff('finance', 'finance');
  v_support := pg_temp.staff('support', 'support');
  v_person  := pg_temp.person('person');

  -- ---- 1. H87: the authenticator code --------------------------------------------------------------
  v_err := pg_temp.try_as(v_admin, 'aal1', format('select public.admin_set_staff(%L, ''support'', null)', v_admin2));
  if coalesce(v_err, '') not like '%authenticator code%' then
    raise exception 'FAIL H87: a staff role was changed without the authenticator code (%)', coalesce(v_err, 'it ran');
  end if;
  v_err := pg_temp.try_as(v_admin, 'aal2', format('select public.admin_set_staff(%L, ''support'', null)', v_admin2));
  if v_err is not null then
    raise exception 'FAIL: a verified admin could not change a staff role: %', v_err;
  end if;
  v_err := pg_temp.try_as(v_admin, 'aal1', format('select public.admin_set_staff(%L, ''admin'', false)', v_admin));
  if v_err is not null then
    raise exception 'FAIL: turning your own alerts off should not need the code: %', v_err;
  end if;
  if (select notify from public.admin_staff where user_id = v_admin) then
    raise exception 'FAIL: your own alerts switch did not change';
  end if;
  v_err := pg_temp.try_as(v_admin, 'aal1',
    'select public.admin_save_launch_area(null, ''Test area 386'', 17.4, 78.4, 5, true, ''test'')');
  if coalesce(v_err, '') not like '%authenticator code%' then
    raise exception 'FAIL H87: a launch area was saved without the code (%)', coalesce(v_err, 'it ran');
  end if;
  v_err := pg_temp.try_as(v_admin, 'aal1', format('select public.admin_set_ai_blocked(%L, true, ''test'')', v_person));
  if coalesce(v_err, '') not like '%authenticator code%' then
    raise exception 'FAIL H87: the AI was blocked for a person without the code (%)', coalesce(v_err, 'it ran');
  end if;

  -- ---- 2. H88: the audit trail ---------------------------------------------------------------------
  v_err := pg_temp.try_as(v_support, 'aal2', format('select public.crm_add_note(%L, ''private note text 386'', null)', v_person));
  if v_err is not null then
    raise exception 'FAIL setup: support could not add a note: %', v_err;
  end if;
  select to_jsonb(l) into v_log from public.admin_audit_log l
   where l.target_table = 'crm_notes' and l.actor = v_support
   limit 1;
  if v_log is null then
    raise exception 'FAIL H88: adding a CRM note left no audit line';
  end if;
  if v_log::text like '%private note text 386%' then
    raise exception 'FAIL H88: the audit line copied the note text';
  end if;

  -- ---- 3. H89: no judging your own job -------------------------------------------------------------
  v_task := pg_temp.disputed_task(v_person, v_finance);
  v_err := pg_temp.try_as(v_finance, 'aal2', format('select public.admin_resolve_dispute(%L, ''worker'', ''mine'')', v_task));
  if coalesce(v_err, '') not like '%part of this job%' then
    raise exception 'FAIL H89: the worker decided their own dispute (%)', coalesce(v_err, 'it ran');
  end if;
  v_task := pg_temp.disputed_task(v_finance, v_person);
  v_err := pg_temp.try_as(v_finance, 'aal2', format('select public.admin_resolve_dispute(%L, ''poster'', ''mine'')', v_task));
  if coalesce(v_err, '') not like '%part of this job%' then
    raise exception 'FAIL H89: the customer decided their own dispute (%)', coalesce(v_err, 'it ran');
  end if;
  v_err := pg_temp.try_as(v_admin, 'aal2', format('select public.admin_resolve_dispute(%L, ''poster'', ''not mine'')', v_task));
  if v_err is not null then
    raise exception 'FAIL: another staff member could not decide the dispute: %', v_err;
  end if;

  -- ---- 4. H90: broadcast limits --------------------------------------------------------------------
  v_err := pg_temp.try_as(v_support, 'aal2', format('select public.crm_send_broadcast(''Same 386'', ''Hello'', null, %L, null)', v_person));
  if v_err is not null then
    raise exception 'FAIL setup: the first broadcast was refused: %', v_err;
  end if;
  v_err := pg_temp.try_as(v_support, 'aal2', format('select public.crm_send_broadcast(''Same 386'', ''Hello'', null, %L, null)', v_person));
  if coalesce(v_err, '') not like '%same message to the same people%' then
    raise exception 'FAIL H90: the same broadcast went twice (%)', coalesce(v_err, 'it ran');
  end if;
  v_err := pg_temp.try_as(v_support, 'aal2', format('select public.crm_send_broadcast(''Two 386'', ''Hello'', null, %L, null)', v_person));
  if v_err is not null then raise exception 'FAIL: the 2nd broadcast was refused: %', v_err; end if;
  v_err := pg_temp.try_as(v_support, 'aal2', format('select public.crm_send_broadcast(''Three 386'', ''Hello'', null, %L, null)', v_person));
  if v_err is not null then raise exception 'FAIL: the 3rd broadcast was refused: %', v_err; end if;
  v_err := pg_temp.try_as(v_support, 'aal2', format('select public.crm_send_broadcast(''Four 386'', ''Hello'', null, %L, null)', v_person));
  if coalesce(v_err, '') not like '%Too many broadcasts%' then
    raise exception 'FAIL H90: a 4th broadcast in a minute went out (%)', coalesce(v_err, 'it ran');
  end if;
  -- Another staff member has their own count.
  v_err := pg_temp.try_as(v_admin, 'aal2', format('select public.crm_send_broadcast(''Admin 386'', ''Hello'', null, %L, null)', v_person));
  if v_err is not null then raise exception 'FAIL: another staff member''s broadcast was refused: %', v_err; end if;

  raise notice 'admin_db_guards_386: all assertions passed';
end;
$$;

rollback;
