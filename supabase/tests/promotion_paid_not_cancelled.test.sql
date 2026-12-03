-- A paid promotion is never cancelled as "unpaid" (migration 304, bug hunt helper flow).
--
-- The payment is settled (payments.status = 'paid', promotion_id = the campaign) but the campaign is not
-- switched on yet. The payer must not be able to cancel it, start_promotion's 30-minute clean-up must not
-- cancel it, and the webhook's activate_promotion_from_payment must still switch it on afterwards. An
-- unpaid campaign can still be cancelled. Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/promotion_paid_not_cancelled.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_operator() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_task   uuid;
  v_task2  uuid;
  v_task3  uuid;
  v_promo  public.task_promotions;
  v_promo2 public.task_promotions;
  v_promo3 public.task_promotions;
  v_pay    uuid;
  v_pay2   uuid;
  v_row    public.task_promotions;
  v_failed boolean;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  values (v_poster, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'promokeep+' || v_poster || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_poster, 'Promo Keeper') on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_poster) on conflict (user_id) do nothing;

  perform pg_temp.become(v_poster);
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'paid promo, cancel refused', 100000, 240) returning id into v_task;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'paid promo, old page', 100000, 240) returning id into v_task2;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'unpaid promo', 100000, 240) returning id into v_task3;
  v_promo  := public.start_promotion(v_task, 3, 24000);
  v_promo2 := public.start_promotion(v_task2, 3, 24000);
  v_promo3 := public.start_promotion(v_task3, 3, 24000);

  -- The payments arrive (the webhook has not switched the campaigns on yet).
  perform pg_temp.as_operator();
  insert into public.payments (user_id, task_id, purpose, amount_minor, provider_ref, status, paid_at, promotion_id)
  values (v_poster, v_task, 'promotion', 24000, 'plink_keep_1', 'paid', now(), v_promo.id) returning id into v_pay;
  insert into public.payments (user_id, task_id, purpose, amount_minor, provider_ref, status, paid_at, promotion_id)
  values (v_poster, v_task2, 'promotion', 24000, 'plink_keep_2', 'paid', now(), v_promo2.id) returning id into v_pay2;
  -- The second campaign's payment page was opened more than 30 minutes ago.
  update public.task_promotions set created_at = now() - interval '40 minutes' where id = v_promo2.id;

  -- 1. The payer cannot cancel a paid campaign that is still waiting to switch on.
  perform pg_temp.become(v_poster);
  v_failed := false;
  begin
    perform public.cancel_promotion(v_promo.id);
  exception when others then
    v_failed := sqlerrm like '%paid promotion runs to the end%';
  end;
  assert v_failed, 'a campaign with a settled payment must not be cancelled';
  assert (select status from public.task_promotions where id = v_promo.id) = 'pending', 'it stays pending';

  -- 2. The 30-minute clean-up in start_promotion leaves a paid campaign alone.
  v_failed := false;
  begin
    perform public.start_promotion(v_task2, 3, 30000);
  exception when others then
    v_failed := sqlerrm like '%already has a campaign running%';
  end;
  assert v_failed, 'a paid campaign still blocks a second one';
  assert (select status from public.task_promotions where id = v_promo2.id) = 'pending',
    'the clean-up must not cancel a paid campaign';

  -- 3. The webhook then switches both on.
  perform pg_temp.as_operator();
  v_row := public.activate_promotion_from_payment(v_pay);
  assert v_row.id = v_promo.id and v_row.status = 'active', 'the paid campaign switches on';
  v_row := public.activate_promotion_from_payment(v_pay2);
  assert v_row.id = v_promo2.id and v_row.status = 'active', 'the paid campaign past 30 minutes switches on';

  -- 4. An unpaid campaign can still be cancelled.
  perform pg_temp.become(v_poster);
  v_row := public.cancel_promotion(v_promo3.id);
  assert v_row.status = 'cancelled', 'an unpaid campaign can be cancelled';

  perform pg_temp.as_operator();
end;
$$;

do $$
begin
  assert not has_function_privilege('authenticated', 'private.promotion_is_paid(uuid)', 'EXECUTE'),
    'promotion_is_paid is internal';
end;
$$;

rollback;
