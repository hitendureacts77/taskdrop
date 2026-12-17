-- Plan 1.41 (area P): who may answer or close a help request, at database level, with a real ticket.
--
-- reply_support_ticket and resolve_support_ticket only ask "is this an admin session?"; the staff-role check is in the
-- table triggers on support_messages and support_tickets (require_staff_permission). This proves the whole chain:
-- Finance and Viewer are refused (and nothing changes); Admin, Support and Sales may.
--
-- One transaction, rolled back, so no rows are left behind.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/support_desk_roles_p.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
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

create or replace function pg_temp.refused(p_sql text) returns boolean
language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return sqlstate = '42501' or sqlerrm = 'Admins only';
end;
$$;

create or replace function pg_temp.person(p_digits text) returns uuid
language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
                          created_at, updated_at, raw_user_meta_data)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'p' || p_digits || '@phone.taskdrop.invalid', '', now(), now(), now(),
          jsonb_build_object('phone', p_digits));
  insert into public.profiles (id, display_name) values (v_id, 'Desk test') on conflict (id) do nothing;
  return v_id;
end;
$$;

do $$
declare
  v_support uuid := pg_temp.person('9888800370');
  v_sales   uuid := pg_temp.person('9888800371');
  v_finance uuid := pg_temp.person('9888800372');
  v_viewer  uuid := pg_temp.person('9888800373');
  v_person  uuid := pg_temp.person('9888800374');
  v_ticket  uuid;
begin
  insert into public.user_roles (user_id, role) values (v_support, 'admin'), (v_sales, 'admin'), (v_finance, 'admin'), (v_viewer, 'admin')
    on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role) values (v_support, 'support'), (v_sales, 'sales'), (v_finance, 'finance'), (v_viewer, 'viewer');
  insert into public.support_tickets (user_id, subject, category) values (v_person, 'Desk roles test', 'other') returning id into v_ticket;

  perform pg_temp.become(v_finance);
  assert pg_temp.refused(format('select public.reply_support_ticket(%L, %L)', v_ticket, 'hello')), 'FAIL: finance replied to a help request';
  assert pg_temp.refused(format('select public.resolve_support_ticket(%L)', v_ticket)), 'FAIL: finance closed a help request';
  perform pg_temp.become(v_viewer);
  assert pg_temp.refused(format('select public.reply_support_ticket(%L, %L)', v_ticket, 'hello')), 'FAIL: viewer replied to a help request';
  assert pg_temp.refused(format('select public.resolve_support_ticket(%L)', v_ticket)), 'FAIL: viewer closed a help request';
  perform pg_temp.as_owner();
  assert (select status = 'waiting' from public.support_tickets where id = v_ticket)
     and not exists (select 1 from public.support_messages where ticket_id = v_ticket), 'FAIL: a refused role changed the ticket';

  perform pg_temp.become(v_sales);
  perform public.reply_support_ticket(v_ticket, 'We are looking into it.');
  perform pg_temp.as_owner();
  assert (select status = 'answered' from public.support_tickets where id = v_ticket), 'sales reply answers the ticket';
  perform pg_temp.become(v_support);
  perform public.resolve_support_ticket(v_ticket);
  perform pg_temp.as_owner();
  assert (select status = 'resolved' from public.support_tickets where id = v_ticket), 'support closes the ticket';
end;
$$;

rollback;
