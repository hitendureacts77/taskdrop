-- Migrations 270, 271 and 272 (full app review, admin: E7 saved replies, E1 find by phone or email, E6 undo).
-- Rolls back; leaves nothing.
--
-- private.is_admin() is true for any session whose session_user is postgres (migration 040), which is what psql is,
-- so it is replaced for this transaction by the rule PostgREST callers get (the admin role in user_roles), as in
-- role_doors.test.sql.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/admin_quick_wins.test.sql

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
  v_admin   uuid := gen_random_uuid();
  v_support uuid := gen_random_uuid();
  v_finance uuid := gen_random_uuid();
  v_viewer  uuid := gen_random_uuid();
  v_sales   uuid := gen_random_uuid();
  v_phone   uuid := gen_random_uuid();   -- signed up with a mobile number
  v_mail    uuid := gen_random_uuid();   -- signed in with an e-mail address
  v_u       uuid;
  v_ticket  uuid;
  v_report  uuid;
  v_reply   uuid;
  v_n       integer;
  v_found   uuid;
  v_status  text;
  v_at      timestamptz;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, '', now(), now(), now()
  from (values (v_admin,   'aqw+' || v_admin || '@taskdrop.test'),
               (v_support, 'aqw+' || v_support || '@taskdrop.test'),
               (v_finance, 'aqw+' || v_finance || '@taskdrop.test'),
               (v_viewer,  'aqw+' || v_viewer || '@taskdrop.test'),
               (v_sales,   'aqw+' || v_sales || '@taskdrop.test'),
               (v_phone,   'p9000012345@phone.taskdrop.invalid'),
               (v_mail,    'aqw.person@taskdrop.test')) as u(id, email);
  insert into public.profiles (id, display_name)
  select x, 'AQW ' || left(x::text, 8) from unnest(array[v_admin, v_support, v_finance, v_viewer, v_sales, v_phone, v_mail]) x
  on conflict (id) do nothing;
  insert into public.user_roles (user_id, role)
  select x, 'admin'::app_role from unnest(array[v_admin, v_support, v_finance, v_viewer, v_sales]) x
  on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role)
  values (v_support, 'support'), (v_finance, 'finance'), (v_viewer, 'viewer'), (v_sales, 'sales')
  on conflict (user_id) do update set staff_role = excluded.staff_role;

  insert into public.support_tickets (user_id, category, subject, status, updated_at)
  values (v_mail, 'other', 'aqw ticket', 'answered', now() - interval '2 days') returning id into v_ticket;
  insert into public.support_messages (ticket_id, sender_id, from_staff, body, created_at)
  values (v_ticket, v_mail, false, 'help me', now() - interval '3 days'),
         (v_ticket, v_admin, true, 'done', now() - interval '2 days');
  insert into public.reports (reporter_id, target_type, target_id, reason)
  values (v_mail, 'user', v_phone, 'aqw report') returning id into v_report;

  set local role authenticated;

  -- ---------------------------------------------------------------- 271: find a person ----
  foreach v_u in array array[v_mail, v_finance, v_viewer, v_sales] loop
    perform pg_temp.as_user(v_u);
    assert pg_temp.try($q$ select * from public.admin_find_person_by_contact('9000012345') $q$) is not null,
      'only Admin and Support may look a person up by phone';
  end loop;

  foreach v_u in array array[v_admin, v_support] loop
    perform pg_temp.as_user(v_u);
    select f.user_id into v_found from public.admin_find_person_by_contact('+91 90000 12345') f;
    assert v_found = v_phone, 'a phone sign-up is found by the number with +91 and spaces';
  end loop;
  select f.user_id into v_found from public.admin_find_person_by_contact('09000012345') f;
  assert v_found = v_phone, 'a leading 0 is understood';
  select f.user_id into v_found from public.admin_find_person_by_contact(' AQW.Person@TaskDrop.test ') f;
  assert v_found = v_mail, 'an e-mail address is found whatever its case';
  select count(*) into v_n from public.admin_find_person_by_contact('9000099999') f;
  assert v_n = 0, 'a number nobody has finds nobody';
  assert pg_temp.try($q$ select * from public.admin_find_person_by_contact('90000') $q$) is not null, 'part of a number is refused';
  select count(*) into v_n from public.admin_find_person_by_contact('%@taskdrop.test') f;
  assert v_n = 0, 'a wildcard matches nobody';

  reset role;
  select count(*) into v_n from public.admin_audit_log where action = 'people.find_by_contact' and actor in (v_admin, v_support);
  assert v_n >= 5, 'every lookup is in the audit log';
  select count(*) into v_n from public.admin_audit_log
   where action = 'people.find_by_contact' and actor in (v_admin, v_support)
     and (coalesce(detail, '') ~ '[0-9]{5}' or coalesce(detail, '') like '%@%' or coalesce(target_id, '') like '%@%');
  assert v_n = 0, 'the typed number or address is never stored';
  set local role authenticated;

  -- ---------------------------------------------------------------- 270: saved replies ----
  foreach v_u in array array[v_mail, v_finance, v_viewer] loop
    perform pg_temp.as_user(v_u);
    assert pg_temp.try($q$ select public.admin_save_support_reply(null, 'Refund', 'On its way') $q$) is not null,
      'only the people area may write saved replies';
  end loop;
  perform pg_temp.as_user(v_mail);
  select count(*) into v_n from public.support_saved_replies;
  assert v_n = 0, 'a customer reads no saved replies';
  perform pg_temp.as_user(v_support);
  v_reply := public.admin_save_support_reply(null, '  Refund  ', 'On its way');
  perform public.admin_save_support_reply(v_reply, 'Refund sent', 'It takes 5 to 7 days');
  select count(*) into v_n from public.support_saved_replies where id = v_reply and title = 'Refund sent';
  assert v_n = 1, 'a saved reply can be added and rewritten';
  assert pg_temp.try($q$ select public.admin_save_support_reply(null, '', 'x') $q$) is not null, 'a title is needed';
  assert pg_temp.try(format($q$ insert into public.support_saved_replies (title, body) values ('a', 'b') $q$)) is not null,
    'no direct writes, not even for staff';
  perform pg_temp.as_user(v_viewer);
  assert pg_temp.try(format($q$ select public.admin_delete_support_reply(%L) $q$, v_reply)) is not null, 'a viewer removes nothing';
  perform pg_temp.as_user(v_support);
  perform public.admin_delete_support_reply(v_reply);
  select count(*) into v_n from public.support_saved_replies where id = v_reply;
  assert v_n = 0, 'a saved reply can be removed';

  -- ---------------------------------------------------------------- 272: undo ----
  perform pg_temp.as_user(v_support);
  assert pg_temp.try(format($q$ select public.admin_reopen_support_ticket(%L) $q$, v_ticket)) is not null,
    'an open request cannot be reopened';
  perform public.resolve_support_ticket(v_ticket);
  perform pg_temp.as_user(v_finance);
  assert pg_temp.try(format($q$ select public.admin_reopen_support_ticket(%L) $q$, v_ticket)) is not null, 'finance cannot reopen';
  perform pg_temp.as_user(v_support);
  perform public.admin_reopen_support_ticket(v_ticket);
  select status, updated_at into v_status, v_at from public.support_tickets where id = v_ticket;
  assert v_status = 'answered', 'it goes back to answered when staff wrote last';
  assert v_at < now() - interval '1 day', 'it keeps its place in the queue';

  assert pg_temp.try(format($q$ select public.admin_reopen_report(%L) $q$, v_report)) is not null,
    'an open report cannot be reopened';
  perform public.admin_resolve_report(v_report, 'dismissed', null);
  perform pg_temp.as_user(v_viewer);
  assert pg_temp.try(format($q$ select public.admin_reopen_report(%L) $q$, v_report)) is not null, 'a viewer cannot reopen';
  perform pg_temp.as_user(v_support);
  perform public.admin_reopen_report(v_report);
  select status into v_status from public.reports where id = v_report;
  assert v_status = 'open', 'a dismissed report goes back to open';
  perform public.admin_resolve_report(v_report, 'actioned', null);
  assert pg_temp.try(format($q$ select public.admin_reopen_report(%L) $q$, v_report)) is not null,
    'an acted-on report stays handled';

  reset role;
end;
$$;

rollback;
