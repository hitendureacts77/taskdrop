-- Migration 328 (task 1.31 owner call 3): withdraw an offer, decline an offer, and the "not picked" notice.
--
-- One transaction, rolled back, so no rows are left behind.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/offer_withdraw_decline_328.test.sql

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

create temp table ids (k text primary key, v uuid) on commit drop;
grant all on ids to authenticated;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_worker uuid := gen_random_uuid();
  v_other  uuid := gen_random_uuid();
  v_third  uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'test+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_worker), (v_other), (v_third)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_poster, 'Offer Poster'), (v_worker, 'Offer Worker'), (v_other, 'Offer Other'), (v_third, 'Offer Third')
  on conflict (id) do nothing;
  insert into ids values ('poster', v_poster), ('worker', v_worker), ('other', v_other), ('third', v_third);
end;
$$;

-- ---- 1. a worker withdraws their own offer; a direct delete is still refused --------------------------------------
do $$
declare
  v_poster uuid := (select v from ids where k = 'poster');
  v_worker uuid := (select v from ids where k = 'worker');
  v_other  uuid := (select v from ids where k = 'other');
  v_task   uuid;
  v_refused boolean;
begin
  perform pg_temp.as_operator();
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Offer withdraw', 10000, 60) returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, v_worker, 10000, 60), (v_task, v_other, 12000, 60);
  insert into ids values ('t1', v_task);

  perform pg_temp.become(v_worker);
  v_refused := false;
  begin
    delete from public.bids where task_id = v_task and worker_id = v_worker;
  exception when others then v_refused := true;
  end;
  assert v_refused, 'FAIL: a direct delete of an offer must still be refused (161)';

  v_refused := false;
  begin
    perform public.withdraw_offer(v_task);
  exception when others then v_refused := true;
  end;
  assert not v_refused, 'FAIL: a worker must be able to withdraw their own open offer';
  perform pg_temp.as_operator();
  assert not exists (select 1 from public.bids where task_id = v_task and worker_id = v_worker),
    'FAIL: the withdrawn offer must be gone';
  assert exists (select 1 from public.bids where task_id = v_task and worker_id = v_other),
    'FAIL: withdrawing must not touch another worker''s offer';

  -- After withdrawing, a new offer is allowed.
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task, v_worker, 9000, 60);
end;
$$;

-- ---- 2. nobody else can withdraw for the worker; a locked offer cannot be withdrawn ---------------------------------
do $$
declare
  v_task   uuid := (select v from ids where k = 't1');
  v_poster uuid := (select v from ids where k = 'poster');
  v_third  uuid := (select v from ids where k = 'third');
  v_other  uuid := (select v from ids where k = 'other');
  v_refused boolean;
begin
  perform pg_temp.become(v_third);
  v_refused := false;
  begin
    perform public.withdraw_offer(v_task);
  exception when others then v_refused := true;
  end;
  assert v_refused, 'FAIL: someone with no offer on the task has nothing to withdraw';

  perform pg_temp.as_operator();
  update public.bids set is_locked = true where task_id = v_task and worker_id = v_other;
  perform pg_temp.become(v_other);
  v_refused := false;
  begin
    perform public.withdraw_offer(v_task);
  exception when others then v_refused := true;
  end;
  assert v_refused, 'FAIL: an accepted offer cannot be withdrawn';
  perform pg_temp.as_operator();
  update public.bids set is_locked = false where task_id = v_task and worker_id = v_other;
end;
$$;

-- ---- 3. the customer declines an offer: gone, recorded, the worker told, no new offer from them ---------------------
do $$
declare
  v_task   uuid := (select v from ids where k = 't1');
  v_poster uuid := (select v from ids where k = 'poster');
  v_worker uuid := (select v from ids where k = 'worker');
  v_other  uuid := (select v from ids where k = 'other');
  v_bid    uuid;
  v_refused boolean;
begin
  perform pg_temp.as_operator();
  select id into v_bid from public.bids where task_id = v_task and worker_id = v_other;
  delete from public.notifications where task_id = v_task;

  -- Only the customer can decline.
  perform pg_temp.become(v_worker);
  v_refused := false;
  begin
    perform public.decline_offer(v_bid);
  exception when others then v_refused := true;
  end;
  assert v_refused, 'FAIL: only the customer can decline an offer';

  perform pg_temp.become(v_poster);
  perform public.decline_offer(v_bid);
  perform pg_temp.as_operator();
  assert not exists (select 1 from public.bids where id = v_bid), 'FAIL: the declined offer must be gone';
  assert exists (select 1 from public.offer_declines where task_id = v_task and worker_id = v_other),
    'FAIL: the decline must be recorded';
  assert (select count(*) from public.notifications
           where task_id = v_task and user_id = v_other and kind = 'offer_declined') = 1,
    'FAIL: the declined worker gets one notice';

  v_refused := false;
  begin
    insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (v_task, v_other, 8000, 60);
  exception when others then v_refused := true;
  end;
  assert v_refused, 'FAIL: a declined worker cannot offer on the same task again';

  -- The worker sees their own decline; a stranger does not.
  perform pg_temp.become(v_other);
  assert exists (select 1 from public.offer_declines where task_id = v_task), 'FAIL: the worker reads their decline';
  perform pg_temp.become((select v from ids where k = 'third'));
  assert not exists (select 1 from public.offer_declines where task_id = v_task), 'FAIL: a stranger reads no decline';
end;
$$;

-- ---- 4. an offer on a task that is no longer open is not removable ----------------------------------------------
do $$
declare
  v_poster uuid := (select v from ids where k = 'poster');
  v_worker uuid := (select v from ids where k = 'worker');
  v_task   uuid;
  v_bid    uuid;
  v_refused boolean;
begin
  perform pg_temp.as_operator();
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Offer with invite', 10000, 60) returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, v_worker, 10000, 60) returning id into v_bid;
  assert private.offer_removable((select b from public.bids b where b.id = v_bid),
                                 (select t from public.tasks t where t.id = v_task)) is null,
    'FAIL: a plain open offer is removable';
  update public.tasks set status = 'LOCKED' where id = v_task;
  assert private.offer_removable((select b from public.bids b where b.id = v_bid),
                                 (select t from public.tasks t where t.id = v_task)) is not null,
    'FAIL: an offer on a task that is no longer open is not removable';
end;
$$;

-- ---- 5. hiring tells every other worker once; the hired worker and a walk-off are left out ------------------------
do $$
declare
  v_poster uuid := (select v from ids where k = 'poster');
  v_worker uuid := (select v from ids where k = 'worker');
  v_other  uuid := (select v from ids where k = 'other');
  v_third  uuid := (select v from ids where k = 'third');
  v_task   uuid;
  v_hired  uuid;
begin
  perform pg_temp.as_operator();
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'Offer not picked', 10000, 60) returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, v_worker, 10000, 60) returning id into v_hired;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, v_other, 12000, 60), (v_task, v_third, 11000, 60);
  delete from public.notifications where task_id = v_task;

  update public.bids set is_locked = true where id = v_hired;
  update public.tasks set status = 'LOCKED', locked_bid_id = v_hired where id = v_task;
  assert not exists (select 1 from public.notifications where task_id = v_task and user_id = v_worker
                      and kind = 'offer_not_picked'), 'FAIL: the hired worker is not "not picked"';
  assert (select count(*) from public.notifications where task_id = v_task and kind = 'offer_not_picked'
           and user_id in (v_other, v_third)) = 2, 'FAIL: each other worker is told once';

  -- Walk-off: the hire's offer unlocks, the task reopens, someone else is hired. Nobody is told twice, and the
  -- worker who walked off is not told.
  update public.bids set is_locked = false where id = v_hired;
  insert into public.assignments (task_id, bid_id, worker_id, status, escrow_minor)
  values (v_task, v_hired, v_worker, 'refunded', 10300);
  update public.tasks set status = 'OPEN', locked_bid_id = null where id = v_task;
  update public.bids set is_locked = true where task_id = v_task and worker_id = v_other;
  update public.tasks set status = 'LOCKED',
         locked_bid_id = (select id from public.bids where task_id = v_task and worker_id = v_other) where id = v_task;
  assert (select count(*) from public.notifications where task_id = v_task and kind = 'offer_not_picked'
           and user_id = v_third) = 1, 'FAIL: a worker is told "not picked" once per task';
  assert not exists (select 1 from public.notifications where task_id = v_task and user_id = v_worker
                      and kind = 'offer_not_picked'), 'FAIL: a worker who walked off is not told (W2)';

  assert private.notification_push_group('offer_not_picked') = 'offers', 'FAIL: the notice follows the offers switch';
  assert private.notification_push_group('offer_declined') = 'offers', 'FAIL: the decline follows the offers switch';
end;
$$;

rollback;
