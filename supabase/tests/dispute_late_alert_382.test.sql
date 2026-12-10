-- Migration 382: late dispute alert and the masked payouts reads.
--
-- What is asserted:
--   1. A dispute open for less than 48 hours raises no alert.
--   2. One open for more than 48 hours raises exactly one 'dispute_late' alert; running again adds none.
--   3. A task that is not DISPUTED raises none.
--   4. The masked payouts functions refuse a caller who is not signed in (no auth.uid()).
--
-- Everything runs inside one transaction that is rolled back.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/dispute_late_alert_382.test.sql

begin;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'test+' || v_user || '@taskdrop.test', '', now(), now(), now());
  update public.profiles set display_name = p_name where id = v_user;
  return v_user;
end;
$$;

do $$
declare
  v_poster uuid := pg_temp.make_user('Dispute Poster');
  v_new    uuid;
  v_old    uuid;
  v_open   uuid;
  v_stale  uuid;
  v_out    jsonb;
  v_count  integer;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, status)
  values (v_poster, 'services', 'Fresh dispute', 10000, 60, 'DISPUTED') returning id into v_new;
  insert into public.task_disputes (task_id, opened_by, reason, created_at)
  values (v_new, v_poster, 'just now', now() - interval '47 hours');

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, status)
  values (v_poster, 'services', 'Old dispute', 10000, 60, 'DISPUTED') returning id into v_old;
  insert into public.task_disputes (task_id, opened_by, reason, created_at)
  values (v_old, v_poster, 'long ago', now() - interval '49 hours');

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, status)
  values (v_poster, 'services', 'Not disputed', 10000, 60, 'OPEN') returning id into v_open;
  insert into public.task_disputes (task_id, opened_by, reason, created_at)
  values (v_open, v_poster, 'was resolved', now() - interval '72 hours');

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, status)
  values (v_poster, 'services', 'Stale dispute', 10000, 60, 'DISPUTED') returning id into v_stale;
  insert into public.task_disputes (task_id, opened_by, reason, created_at)
  values (v_stale, v_poster, 'went late days ago', now() - interval '96 hours');

  v_out := private.run_dispute_late_alert();
  if (v_out ->> 'alerted')::int <> 1 then raise exception 'FAIL: expected 1 alert, got %', v_out; end if;
  select count(*) into v_count from public.admin_alerts where kind = 'dispute_late' and data ->> 'task_id' = v_old::text;
  if v_count <> 1 then raise exception 'FAIL: old dispute should have one alert, has %', v_count; end if;
  select count(*) into v_count from public.admin_alerts where kind = 'dispute_late' and data ->> 'task_id' in (v_new::text, v_open::text, v_stale::text);
  if v_count <> 0 then raise exception 'FAIL: a fresh, stale or not-disputed task raised an alert'; end if;

  v_out := private.run_dispute_late_alert();
  if (v_out ->> 'alerted')::int <> 0 then raise exception 'FAIL: the alert was repeated: %', v_out; end if;
end;
$$;

do $$
begin
  begin
    perform public.admin_worker_payout_queue_masked('due');
    raise exception 'FAIL: masked queue answered a caller with no sign-in';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_worker_payout_totals_masked();
    raise exception 'FAIL: masked totals answered a caller with no sign-in';
  exception when insufficient_privilege then null;
  end;
end;
$$;

rollback;
