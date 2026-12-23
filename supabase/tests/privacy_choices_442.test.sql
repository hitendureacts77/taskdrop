-- Migration 442: consent answers are stored and private, "my data" is only mine, a nominee goes with the account, and payout
-- details can be removed only when no money needs them. Everything is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/privacy_choices_442.test.sql

begin;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'test+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, p_name) on conflict (id) do update set display_name = excluded.display_name;
  insert into public.wallets (user_id) values (v_user) on conflict (user_id) do nothing;
  return v_user;
end;
$$;
create or replace function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;
create or replace function pg_temp.act_as_service() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;
create or replace function pg_temp.refused(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return null; exception when others then return sqlerrm; end;
$$;

do $$
declare
  v_a uuid := pg_temp.make_user('Asha Consent');
  v_b uuid := pg_temp.make_user('Ravi Consent');
  v_task uuid; v_hold uuid := gen_random_uuid(); v_out jsonb; v_msg text;
begin
  -- 1. Answers are stored, the latest wins, and the same answer twice is one row.
  perform pg_temp.act_as(v_a);
  v_out := public.record_consent(array['signup', 'terms'], '1.0', 'agreed', 'web', '1.2.0');
  assert v_out #>> '{signup,choice}' = 'agreed' and v_out #>> '{terms,version}' = '1.0', 'both notices are saved';
  perform public.record_consent(array['signup', 'terms'], '1.0', 'agreed', 'web', '1.2.0');
  assert (select count(*) from public.consent_records where user_id = v_a) = 2, 'the same answer again adds nothing';
  perform public.record_consent(array['crash_reports'], '1.0', 'agreed', 'android');
  v_out := public.record_consent(array['crash_reports'], '1.0', 'withdrawn', 'android');
  assert v_out #>> '{crash_reports,choice}' = 'withdrawn', 'the latest answer is the one in force';
  assert (select count(*) from public.consent_records where user_id = v_a and notice = 'crash_reports') = 2, 'the earlier yes is kept';
  assert pg_temp.refused($q$select public.record_consent(array['anything'], '1.0', 'agreed', 'web')$q$) is not null, 'an unknown notice is refused';
  assert pg_temp.refused($q$select public.record_consent(array['signup'], '1.0', 'maybe', 'web')$q$) is not null, 'an unknown choice is refused';

  -- 2. My data is mine only.
  perform public.set_my_nominee('Sita Rao', '+91 90000 00000', 'Sister');
  v_out := public.my_data_summary();
  assert v_out #>> '{profile,name}' = 'Asha Consent' and v_out #>> '{nominee,name}' = 'Sita Rao', 'the summary holds my own data';
  perform pg_temp.act_as(v_b);
  assert public.my_consents() = '{}'::jsonb, 'another person sees none of my answers';
  assert public.my_data_summary() ->> 'nominee' is null, 'nor my nominee';
  perform set_config('request.jwt.claims', '', true);
  assert pg_temp.refused('select public.my_data_summary()') = 'Sign in first', 'signed out: refused';

  -- 3. Removing payout details waits for money, then removes both rows.
  perform pg_temp.act_as_service();
  perform public.plan_b_save_destination(v_a, 'upi', 'asha@okhdfc', null, null, 'Asha Consent');
  perform public.plan_b_save_payee(v_a, 'taskdrop_account', 'td_test442', 'active', 'upi', 'asha', null);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_b, 'services', 'Consent check', 100000, 240) returning id into v_task;
  insert into public.task_holds (id, task_id, poster_id, worker_id, provider, status, offer_minor, charged_minor,
                                 fee_minor, commission_minor, worker_share_minor, release_minor, refund_minor, paid_at, settled_at)
  values (v_hold, v_task, v_b, v_a, 'taskdrop_account', 'released', 100000, 103000, 3000, 10000, 90000, 90000, 0, now(), now());
  insert into public.worker_payouts (hold_id, task_id, worker_id, amount_minor, kind, rail, payout_key)
  values (v_hold, v_task, v_a, 90000, 'release', 'manual_bank', 'payout:test:' || v_hold);
  v_msg := public.plan_b_remove_payee(v_a);
  assert v_msg like 'We still have money%', 'money still to send blocks removal';
  assert exists (select 1 from private.payout_destinations where user_id = v_a), 'and nothing was removed';
  update public.worker_payouts set status = 'sent', sent_at = now(), utr = 'TEST442' where worker_id = v_a;
  assert public.plan_b_remove_payee(v_a) is null, 'then they can be removed';
  assert not exists (select 1 from private.payout_destinations where user_id = v_a)
     and not exists (select 1 from public.payout_accounts where user_id = v_a), 'both rows are gone';
  assert public.plan_b_remove_payee(v_a) is null, 'asking again is harmless';

  -- 4. Deleting the account removes the nominee and keeps the answers.
  update public.profiles set deleted_at = now() where id = v_a;
  assert not exists (select 1 from public.data_nominees where user_id = v_a), 'the nominee goes with the account';
  assert exists (select 1 from public.consent_records where user_id = v_a), 'the answers stay';
end;
$$;

-- 5. Doors: nobody writes the tables directly, and signed-out callers reach nothing.
do $$
begin
  assert not has_table_privilege('authenticated', 'public.consent_records', 'insert, update, delete'), 'answers are written only through the function';
  assert not has_table_privilege('authenticated', 'public.data_nominees', 'insert, update, delete'), 'nominees too';
  assert not has_table_privilege('anon', 'public.consent_records', 'select'), 'nothing for guests';
  assert not has_function_privilege('anon', 'public.my_data_summary()', 'execute'), 'no summary for guests';
  assert not has_function_privilege('authenticated', 'public.plan_b_remove_payee(uuid)', 'execute'), 'removal goes through the money function';
end;
$$;

rollback;
