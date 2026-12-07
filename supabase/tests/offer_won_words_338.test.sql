-- "You won the offer!" words (migration 338, plan 1.40 B):
--   1. a hire notice to the worker (picked, payee_needed, auto_locked) says the win, the customer, the task and the price;
--   2. the next step is the real state: add UPI (payee_needed), waiting for payment, or paid so work can start;
--   3. a notice to the customer is left alone; so is a Hunt's later "money on its way" notice;
--   4. a Hunt find that was chosen says so in Hunt words; the bell still gets exactly one row per notice.
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/offer_won_words_338.test.sql

begin;

create or replace function pg_temp.person(p_name text) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'won338+' || v || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v, p_name)
  on conflict (id) do update set display_name = excluded.display_name;
  return v;
end;
$$;

create or replace function pg_temp.said(p_user uuid, p_kind text, p_task uuid) returns text language sql as $$
  select string_agg(title || ' | ' || coalesce(body, ''), ' || ') from public.notifications
   where user_id = p_user and kind = p_kind and task_id = p_task;
$$;

do $$
declare
  v_cust   uuid := pg_temp.person('Asha Rao');
  v_worker uuid := pg_temp.person('Ravi Kumar');
  v_task   uuid;
  v_bid    uuid;
  v_hunt   uuid;
  v_got    text;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_cust, 'services', 'Won338 fix a tap', 200000, 60) returning id into v_task;
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
  values (v_task, v_worker, 150000, 60) returning id into v_bid;
  update public.tasks set status = 'LOCKED', locked_bid_id = v_bid, locked_minor = 150000 where id = v_task;
  delete from public.notifications where user_id in (v_cust, v_worker);

  -- 1 + 2. picked, not paid yet
  perform private.notify(v_worker, 'picked', 'old words', 'old words', v_task);
  v_got := pg_temp.said(v_worker, 'picked', v_task);
  assert v_got like E'\U0001F389 You won the offer! | Asha picked you for "Won338 fix a tap" at ₹1,500. Waiting for the customer to pay.',
    'FAIL 1: picked, got ' || coalesce(v_got, 'nothing');

  -- no UPI yet: the one notice says so
  perform private.notify(v_worker, 'payee_needed', 'old words', 'old words', v_task);
  v_got := pg_temp.said(v_worker, 'payee_needed', v_task);
  assert v_got like E'\U0001F389 You won the offer! | Asha picked you for "Won338 fix a tap" at ₹1,500. Add your UPI or bank so they can pay you.',
    'FAIL 2: payee_needed, got ' || coalesce(v_got, 'nothing');

  -- paid: work can start
  update public.tasks set funded_at = now() where id = v_task;
  delete from public.notifications where user_id = v_worker and kind = 'picked';
  perform private.notify(v_worker, 'picked', 'old words', 'old words', v_task);
  v_got := pg_temp.said(v_worker, 'picked', v_task);
  assert v_got like '% Paid. You can start now.', 'FAIL 3: paid, got ' || coalesce(v_got, 'nothing');

  -- 3. the customer's own notice is not rewritten
  perform private.notify(v_cust, 'auto_locked', 'Offer accepted automatically', 'kept', v_task);
  assert pg_temp.said(v_cust, 'auto_locked', v_task) = 'Offer accepted automatically | kept', 'FAIL 4: the customer''s notice changed';

  -- 4. Hunt: chosen while unpaid is "chosen"; the same kind after payment keeps its own words
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, hunt_window)
  values (v_cust, 'services', 'Won338 hunt', 50000, 60, '3d') returning id into v_hunt;
  update public.tasks set status = 'LOCKED', locked_minor = 50000 where id = v_hunt;
  delete from public.notifications where user_id in (v_cust, v_worker) and task_id = v_hunt;
  perform private.notify(v_worker, 'hunt_accepted', 'old words', 'old words', v_hunt);
  v_got := pg_temp.said(v_worker, 'hunt_accepted', v_hunt);
  assert v_got like 'Your find was chosen! | Asha chose your find for "Won338 hunt" at ₹500. Waiting for the customer to pay.',
    'FAIL 5: hunt, got ' || coalesce(v_got, 'nothing');
  update public.tasks set status = 'COMPLETED', funded_at = now() where id = v_hunt;
  delete from public.notifications where user_id = v_worker and task_id = v_hunt;
  perform private.notify(v_worker, 'hunt_accepted', 'Your find was accepted · ₹500 is on its way', 'kept', v_hunt);
  assert pg_temp.said(v_worker, 'hunt_accepted', v_hunt) = 'Your find was accepted · ₹500 is on its way | kept',
    'FAIL 6: a finished Hunt notice must keep its words';
end;
$$;

rollback;
