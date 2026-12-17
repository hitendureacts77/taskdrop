-- Migration 423: new accounts fill only their share of one promotion's day.
--
-- What is asserted:
--   1. New accounts are served up to the share, then see the list without a charge.
--   2. An older account is still served after that.
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/promotion_new_viewers_423.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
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

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'test+' || v || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v, p_name) on conflict (id) do nothing;
  return v;
end;
$$;

do $$
declare
  v_payer uuid := pg_temp.make_user('Nv Payer');
  v_old   uuid := pg_temp.make_user('Nv Old');
  v_task  uuid;
  v_promo public.task_promotions;
  v_pay   uuid;
  v_spent bigint;
  v_n     integer;
begin
  perform pg_temp.as_operator();
  update public.settings set value = '{"min_day_minor": 2000, "max_day_minor": 100000, "floor_minor": 20,
      "target_shows_day": 6, "top_slots": 2, "viewer_top_per_day": 3, "repeat_minutes": 10, "run_on_days": 2,
      "area_km": 10}'::jsonb where key = 'promotion_bidding';
  update public.settings set value = '[1, 3, 7]'::jsonb where key = 'promotion_durations_days';
  update public.profiles set created_at = now() - interval '30 days' where id = v_old;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_payer, 'services', 'nv post', 45000, 240) returning id into v_task;
  perform pg_temp.become(v_payer);
  perform public.start_promotion(v_task, 1, 100000);
  perform pg_temp.as_operator();
  select * into v_promo from public.task_promotions where task_id = v_task;
  insert into public.payments (user_id, task_id, purpose, amount_minor, provider_ref, status, paid_at)
  values (v_payer, v_task, 'promotion', v_promo.amount_minor, 'plink_' || v_promo.id, 'paid', now()) returning id into v_pay;
  update public.task_promotions set status = 'active', payment_id = v_pay, starts_at = private.promo_day_start(),
         ends_at = private.promo_day_start() + interval '1 day' where id = v_promo.id;

  -- Half of 6 shows: three new accounts are served, the next two are not.
  for i in 1..5 loop
    perform pg_temp.become(pg_temp.make_user('Nv New ' || i));
    perform * from public.promoted_live('request', null, null, null, 'list', array[v_task]);
    perform pg_temp.as_operator();
  end loop;
  select count(*) into v_n from public.ad_events e where e.promotion_id = v_promo.id and e.top and e.cost_minor > 0;
  if v_n <> 3 then raise exception 'FAIL 1: new accounts fill 3 of 6 shows, got %', v_n; end if;
  select spent_minor into v_spent from public.task_promotions where id = v_promo.id;

  perform pg_temp.become(v_old);
  if not exists (select 1 from public.promoted_live('request', null, null, null, 'list', array[v_task]) l where l.top) then
    raise exception 'FAIL 2: an older account must still be served';
  end if;
  perform pg_temp.as_operator();
  if (select spent_minor from public.task_promotions where id = v_promo.id) <= v_spent then
    raise exception 'FAIL 2: and counted';
  end if;
  raise notice 'promotion new viewers (423) ok';
end;
$$;

rollback;
