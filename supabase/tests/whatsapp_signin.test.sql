-- WhatsApp sign-in (plan S.6, migration 281): the table no app can touch, the switch that starts off, the admin
-- control that knows it, and the one-day keep-time.
--
-- Everything runs inside one transaction that is rolled back, so the test leaves no rows behind.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/whatsapp_signin.test.sql

begin;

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

create or replace function pg_temp.as_role(p_role text) returns void
language plpgsql as $$
begin
  if p_role = 'authenticated' then
    perform set_config('request.jwt.claims',
      json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  else
    perform set_config('request.jwt.claims', json_build_object('role', p_role)::text, true);
  end if;
  perform set_config('role', p_role, true);
end;
$$;

create or replace function pg_temp.as_owner() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end;
$$;

-- ---- 1. no app role can read or write whatsapp_signins ---------------------------------------
do $$
declare
  v_role text;
  v_err  text;
begin
  insert into public.whatsapp_signins (ref, secret_hash, expires_at, ip)
  values ('TESTREF2', repeat('a', 64), now() + interval '10 minutes', '203.0.113.7');

  assert (select c.relrowsecurity from pg_class c where c.oid = 'public.whatsapp_signins'::regclass),
    'FAIL: whatsapp_signins has no row rules';
  assert not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'whatsapp_signins'),
    'FAIL: whatsapp_signins has a row policy; it must have none';

  foreach v_role in array array['anon', 'authenticated'] loop
    assert not has_table_privilege(v_role, 'public.whatsapp_signins', 'select'), format('FAIL: %s may select', v_role);
    assert not has_table_privilege(v_role, 'public.whatsapp_signins', 'insert'), format('FAIL: %s may insert', v_role);
    assert not has_table_privilege(v_role, 'public.whatsapp_signins', 'update'), format('FAIL: %s may update', v_role);
    assert not has_table_privilege(v_role, 'public.whatsapp_signins', 'delete'), format('FAIL: %s may delete', v_role);

    perform pg_temp.as_role(v_role);
    v_err := pg_temp.try('select count(*) from public.whatsapp_signins');
    assert v_err is not null, format('FAIL: %s read whatsapp_signins', v_role);
    v_err := pg_temp.try($q$insert into public.whatsapp_signins (ref, secret_hash, expires_at)
                           values ('FORGED22', 'x', now() + interval '1 hour')$q$);
    assert v_err is not null, format('FAIL: %s inserted into whatsapp_signins', v_role);
    v_err := pg_temp.try($q$update public.whatsapp_signins set status = 'verified', phone = '9876543210'
                           where ref = 'TESTREF2'$q$);
    assert v_err is not null, format('FAIL: %s updated whatsapp_signins', v_role);
    v_err := pg_temp.try($q$delete from public.whatsapp_signins where ref = 'TESTREF2'$q$);
    assert v_err is not null, format('FAIL: %s deleted from whatsapp_signins', v_role);
    perform pg_temp.as_owner();
  end loop;

  assert (select status from public.whatsapp_signins where ref = 'TESTREF2') = 'waiting',
    'FAIL: the row changed under an app role';

  -- The functions use the service role.
  assert has_table_privilege('service_role', 'public.whatsapp_signins', 'select')
     and has_table_privilege('service_role', 'public.whatsapp_signins', 'update'),
    'FAIL: the service role cannot use whatsapp_signins';

  -- Only the five states (283 added confirming and refused).
  v_err := pg_temp.try($q$update public.whatsapp_signins set status = 'done' where ref = 'TESTREF2'$q$);
  assert v_err is not null, 'FAIL: a status outside waiting/confirming/verified/used/refused was accepted';
  update public.whatsapp_signins set status = 'confirming', phone = '9876543210' where ref = 'TESTREF2';
  update public.whatsapp_signins set status = 'refused' where ref = 'TESTREF2';
  update public.whatsapp_signins set status = 'waiting', phone = null where ref = 'TESTREF2';

  -- 283: the device name is short, and a tap id can be stored.
  v_err := pg_temp.try(format($q$update public.whatsapp_signins set device = %L where ref = 'TESTREF2'$q$, repeat('x', 61)));
  assert v_err is not null, 'FAIL: a device name over 60 characters was accepted';
  update public.whatsapp_signins set device = 'Chrome on Windows', confirm_message_id = 'wamid.T' where ref = 'TESTREF2';
  update public.whatsapp_signins set device = null, confirm_message_id = null where ref = 'TESTREF2';
end;
$$;

-- ---- 2. the switch starts off -----------------------------------------------------------------
do $$
declare
  v_platform text;
begin
  assert (public.get_app_controls(null, null) ? 'signin_whatsapp'), 'FAIL: get_app_controls has no signin_whatsapp';
  assert (public.get_app_controls(null, null) ->> 'signin_whatsapp')::boolean = false,
    'FAIL: signin_whatsapp is not off by default';
  foreach v_platform in array array['web', 'android', 'ios'] loop
    assert (public.get_app_controls(v_platform, '1.0.0') ->> 'signin_whatsapp')::boolean = false,
      format('FAIL: signin_whatsapp is not off by default on %s', v_platform);
  end loop;

  -- The 'all' row is the switch; a platform row can only turn it off.
  update public.app_controls set signin_whatsapp = true where platform = 'all';
  assert (public.get_app_controls('android', '1.0.0') ->> 'signin_whatsapp')::boolean = true,
    'FAIL: turning on the all row did not turn WhatsApp sign-in on';
  assert (public.get_app_controls(null, null) ->> 'signin_whatsapp')::boolean = true,
    'FAIL: with no platform, the all row did not decide';
  update public.app_controls set signin_whatsapp = false where platform = 'android';
  assert (public.get_app_controls('android', '1.0.0') ->> 'signin_whatsapp')::boolean = false,
    'FAIL: the android row could not turn WhatsApp sign-in off';
  assert (public.get_app_controls('web', '1.0.0') ->> 'signin_whatsapp')::boolean = true,
    'FAIL: the android row turned web off too';
  update public.app_controls set signin_whatsapp = (platform <> 'all');

  -- Signed out, the app can still read the switch (it hides the button while off).
  perform pg_temp.as_role('anon');
  assert (public.get_app_controls('web', '1.0.0') ->> 'signin_whatsapp')::boolean = false,
    'FAIL: signed out, get_app_controls did not answer signin_whatsapp';
  perform pg_temp.as_owner();
end;
$$;

-- ---- 3. admin_set_app_control knows the switch -----------------------------------------------
do $$
declare
  v_err text;
begin
  -- A wrong value is refused as a boolean switch, not as an unknown control: the name is on the list.
  v_err := pg_temp.try($q$select public.admin_set_app_control('all', '{"signin_whatsapp": "yes"}'::jsonb, 'test')$q$);
  assert v_err like '%signin_whatsapp must be true or false%', format('FAIL: signin_whatsapp is not a boolean control: %s', v_err);
  v_err := pg_temp.try($q$select public.admin_set_app_control('all', '{"signin_whatsap": true}'::jsonb, 'test')$q$);
  assert v_err like '%Unknown control%', format('FAIL: an unknown control was not refused: %s', v_err);
end;
$$;

-- ---- 4. kept a day ------------------------------------------------------------------------------
do $$
declare
  v_out jsonb;
begin
  insert into public.whatsapp_signins (ref, secret_hash, expires_at, created_at) values
    ('OLDREF22', repeat('b', 64), now() - interval '25 hours', now() - interval '25 hours' - interval '10 minutes'),
    ('NEWREF22', repeat('c', 64), now() - interval '22 hours', now() - interval '22 hours' - interval '10 minutes');
  v_out := public.run_housekeeping();
  assert not exists (select 1 from public.whatsapp_signins where ref = 'OLDREF22'),
    'FAIL: a WhatsApp sign-in older than a day was kept';
  assert exists (select 1 from public.whatsapp_signins where ref = 'NEWREF22'),
    'FAIL: a WhatsApp sign-in under a day old was removed';
  assert (v_out ->> 'whatsapp_signins')::int >= 1, format('FAIL: housekeeping did not report whatsapp_signins: %s', v_out);
end;
$$;

rollback;
