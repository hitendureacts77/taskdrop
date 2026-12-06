-- my_task_money (migration 334): the recorded money of many tasks in one read. Checks:
--   a hire waiting for payment says whether the worker's UPI is missing, being checked or ready; a split shows the
--   recorded parts to both people; a paid hold is shown before a newer unpaid one; a worker who left a paid task is
--   said to the customer only; a live invite round shows to the customer only; a stranger and a guest see nothing.
-- Rolls back; leaves nothing.

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_operator() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'postgres', true);
end;
$$;

-- What p_user is told about one task (null when nothing).
create or replace function pg_temp.told(p_user uuid, p_task uuid) returns jsonb
language plpgsql as $$
declare
  v jsonb;
begin
  perform pg_temp.become(p_user);
  v := public.my_task_money(array[p_task]) -> p_task::text;
  perform pg_temp.as_operator();
  return v;
end;
$$;

do $$
declare
  v_poster   uuid := gen_random_uuid();
  v_worker   uuid := gen_random_uuid();
  v_stranger uuid := gen_random_uuid();
  v_wait     uuid;
  v_split    uuid;
  v_round    uuid;
  v          jsonb;
begin
  perform pg_temp.as_operator();
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'money334+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_worker), (v_stranger)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_poster, 'Money Customer'), (v_worker, 'Money Worker'), (v_stranger, 'Money Stranger')
  on conflict (id) do nothing;
  insert into public.settings (key, value) values ('new_account_days', '0'::jsonb), ('new_account_tasks', '0'::jsonb)
  on conflict (key) do update set value = excluded.value;

  perform pg_temp.become(v_poster);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Money 334 waiting', 100000, 240) returning id into v_wait;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Money 334 split', 100000, 240) returning id into v_split;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Money 334 round', 100000, 240) returning id into v_round;
  perform pg_temp.as_operator();

  -- Waiting for payment: the worker's UPI.
  insert into public.task_holds (task_id, poster_id, worker_id, provider, status, offer_minor, charged_minor, fee_minor, commission_minor, worker_share_minor)
  values (v_wait, v_poster, v_worker, 'simulated', 'awaiting_payment', 100000, 103000, 3000, 3000, 97000);
  assert pg_temp.told(v_poster, v_wait) ->> 'payee' = 'missing', 'no payout account reads missing';
  insert into public.payout_accounts (user_id, provider, provider_account_id, status) values (v_worker, 'simulated', 'acc334_' || v_worker, 'pending');
  assert pg_temp.told(v_poster, v_wait) ->> 'payee' = 'checking', 'a pending account reads checking';
  update public.payout_accounts set status = 'active' where user_id = v_worker;
  assert pg_temp.told(v_worker, v_wait) ->> 'payee' = 'ready', 'an active account reads ready';
  assert (pg_temp.told(v_poster, v_wait) ->> 'by_invite')::boolean is false, 'a plain hire is not by invite';

  -- A split, then a newer hire that was never paid: the paid one is shown, as recorded, to both.
  insert into public.task_holds (task_id, poster_id, worker_id, provider, status, offer_minor, charged_minor, fee_minor, commission_minor, worker_share_minor, release_minor, refund_minor, paid_at, created_at)
  values (v_split, v_poster, v_worker, 'simulated', 'split', 100000, 103000, 3000, 3000, 97000, 40000, 63000, now() - interval '1 day', now() - interval '2 days');
  insert into public.task_holds (task_id, poster_id, worker_id, provider, status, offer_minor, charged_minor, fee_minor, commission_minor, worker_share_minor)
  values (v_split, v_poster, v_worker, 'simulated', 'expired', 100000, 103000, 3000, 3000, 97000);
  v := pg_temp.told(v_worker, v_split);
  assert v ->> 'status' = 'split' and (v ->> 'release_minor')::bigint = 40000 and (v ->> 'refund_minor')::bigint = 63000,
    'the worker sees the recorded split: ' || coalesce(v::text, 'null');
  assert pg_temp.told(v_poster, v_split) ->> 'status' = 'split', 'the customer sees the same hold';
  assert (pg_temp.told(v_poster, v_split) ->> 'worker_left')::boolean is false, 'nobody left yet';
  insert into public.cancellations_log (task_id, cancelled_by, phase) values (v_split, 'worker', 'started');
  assert (pg_temp.told(v_poster, v_split) ->> 'worker_left')::boolean, 'the worker left a paid task';
  assert (pg_temp.told(v_worker, v_split) ->> 'worker_left')::boolean is false, 'worker_left is for the customer only';

  -- A live invite round, with no hire yet.
  insert into public.task_funds (task_id, poster_id, provider, status, amount_minor, expires_at)
  values (v_round, v_poster, 'simulated', 'authorized', 103000, now() + interval '1 hour');
  assert pg_temp.told(v_poster, v_round) ->> 'round' = 'authorized', 'the customer sees the live round';
  assert pg_temp.told(v_worker, v_round) is null, 'nobody else sees the round';

  -- Not theirs: nothing. No ids out.
  assert pg_temp.told(v_stranger, v_split) is null, 'a stranger sees nothing';
  assert not (pg_temp.told(v_poster, v_split) ? 'provider_payment_id'), 'provider ids are left out';
  assert not has_function_privilege('anon', 'public.my_task_money(uuid[])', 'execute'), 'guests cannot call it';
  raise notice 'task_money_334: ok';
end;
$$;

rollback;
