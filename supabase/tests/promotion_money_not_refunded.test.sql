-- Promotion money never comes back (migration 309, owner decision 3 Dec 2026).
--
-- A promotion payment that settles after its campaign was cancelled: on a post that is still open the
-- campaign starts (the payer gets what they paid for); on a closed post, after a staff stop, or while
-- another campaign runs, the money is kept, booked once as ad revenue, and the payer is told. Nothing is
-- ever owed back. Fails against 304 (activate_promotion_from_payment refused: 'That campaign is no longer
-- pending'); passes against 309. One transaction, rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/promotion_money_not_refunded.test.sql

begin;

create or replace function pg_temp.become(p_user uuid, p_aal text default 'aal2') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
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

do $$
declare
  v_finance uuid := gen_random_uuid();
  v_poster  uuid := gen_random_uuid();
  v_open    uuid;
  v_closed  uuid;
  v_staff   uuid;
  v_busy    uuid;
  v_p_open  public.task_promotions;
  v_p_new   public.task_promotions;
  v_p_closed public.task_promotions;
  v_p_staff public.task_promotions;
  v_p_busy  public.task_promotions;
  v_pay     uuid;
  v_row     public.task_promotions;
  v_body    text;
  v_n       int;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'promo309+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_finance), (v_poster)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_finance, 'X Finance'), (v_poster, 'X Poster')
  on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_poster) on conflict (user_id) do nothing;
  insert into public.user_roles (user_id, role) values (v_finance, 'admin') on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role) values (v_finance, 'finance');

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'promo 309 open', 100000, 240) returning id into v_open;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'promo 309 closed', 100000, 240) returning id into v_closed;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'promo 309 staff', 100000, 240) returning id into v_staff;
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'promo 309 busy', 100000, 240) returning id into v_busy;

  -- ---- 1. paid after cancel, post still open: it starts; an unpaid newer campaign gives way -------------
  perform pg_temp.become(v_poster);
  v_p_open := public.start_promotion(v_open, 3, 24000);
  perform public.cancel_promotion(v_p_open.id);
  v_p_new := public.start_promotion(v_open, 3, 12000);
  perform pg_temp.as_owner();
  insert into public.payments (user_id, task_id, purpose, amount_minor, provider_ref, status, paid_at, promotion_id)
  values (v_poster, v_open, 'promotion', 24000, 'plink_309_open', 'paid', now(), v_p_open.id) returning id into v_pay;
  v_row := public.activate_promotion_from_payment(v_pay);
  assert v_row.id = v_p_open.id and v_row.status = 'active' and v_row.payment_id = v_pay
     and v_row.settled_at is null and v_row.ends_at > now() + interval '2 days',
    'a payment after cancel on an open post starts the campaign';
  assert (select status from public.task_promotions where id = v_p_new.id) = 'cancelled',
    'the unpaid newer campaign gives way to the paid one';
  assert exists (select 1 from public.notifications where user_id = v_poster and kind = 'promotion_started' and task_id = v_open),
    'the payer is told it started';
  assert not exists (select 1 from public.platform_ledger where task_id = v_open),
    'nothing is booked until the running campaign settles';
  v_row := public.activate_promotion_from_payment(v_pay);
  assert v_row.id = v_p_open.id and v_row.status = 'active', 'asking again is harmless';
  select count(*) into v_n from public.notifications where user_id = v_poster and kind = 'promotion_started';
  assert v_n = 1, 'told once';

  -- ---- 2. paid after cancel, post closed: kept, booked once, told, never owed back ---------------------
  perform pg_temp.become(v_poster);
  v_p_closed := public.start_promotion(v_closed, 3, 24000);
  perform public.cancel_promotion(v_p_closed.id);
  perform pg_temp.as_owner();
  update public.tasks set status = 'CANCELLED' where id = v_closed;
  insert into public.payments (user_id, task_id, purpose, amount_minor, provider_ref, status, paid_at, promotion_id)
  values (v_poster, v_closed, 'promotion', 24000, 'plink_309_closed', 'paid', now(), v_p_closed.id) returning id into v_pay;
  v_row := public.activate_promotion_from_payment(v_pay);
  assert v_row.id = v_p_closed.id and v_row.status = 'cancelled' and v_row.payment_id = v_pay
     and v_row.settled_at is not null and v_row.refund_due_minor = 0,
    'a payment after cancel on a closed post is kept with the campaign, nothing owed';
  assert (select credited_at from public.payments where id = v_pay) is not null, 'the payment is marked as used';
  select count(*) into v_n from public.platform_ledger where task_id = v_closed and kind = 'ad_revenue' and amount_minor = 24000
     and note like '%post no longer open%not refunded%';
  assert v_n = 1, 'kept money is booked once as ad revenue with the reason';
  select body into v_body from public.notifications where user_id = v_poster and kind = 'promotion_payment_kept' and task_id = v_closed;
  assert v_body like '₹240%' and v_body like '%no longer open%' and v_body like '%isn''t refunded%', 'the payer is told: ' || coalesce(v_body, '<none>');
  v_row := public.activate_promotion_from_payment(v_pay);
  select count(*) into v_n from public.platform_ledger where task_id = v_closed;
  assert v_n = 1, 'a second call books nothing more';
  assert private.settle_campaign(v_p_closed.id) = 0, 'settling again owes nothing';
  select count(*) into v_n from public.platform_ledger where task_id = v_closed;
  assert v_n = 1, 'settling again books nothing more';

  -- ---- 3. staff stopped the unpaid campaign, then it was paid: kept, not revived ----------------------
  perform pg_temp.become(v_poster);
  v_p_staff := public.start_promotion(v_staff, 3, 24000);
  perform pg_temp.become(v_finance);
  perform public.admin_pause_promotion(v_p_staff.id, 'policy');
  perform pg_temp.as_owner();
  insert into public.payments (user_id, task_id, purpose, amount_minor, provider_ref, status, paid_at, promotion_id)
  values (v_poster, v_staff, 'promotion', 24000, 'plink_309_staff', 'paid', now(), v_p_staff.id) returning id into v_pay;
  v_row := public.activate_promotion_from_payment(v_pay);
  assert v_row.status = 'cancelled' and v_row.payment_id = v_pay, 'a staff stop is not undone by a late payment';
  assert exists (select 1 from public.platform_ledger where task_id = v_staff and note like '%stopped by staff%'),
    'booked with the reason';

  -- ---- 4. another campaign already runs on the post: kept ----------------------------------------------
  perform pg_temp.become(v_poster);
  v_p_busy := public.start_promotion(v_busy, 3, 24000);
  perform public.cancel_promotion(v_p_busy.id);
  perform pg_temp.as_owner();
  insert into public.task_promotions (task_id, user_id, amount_minor, days, status, payment_id, starts_at, ends_at)
  values (v_busy, v_poster, 8000, 1, 'active', null, now(), now() + interval '1 day');
  insert into public.payments (user_id, task_id, purpose, amount_minor, provider_ref, status, paid_at, promotion_id)
  values (v_poster, v_busy, 'promotion', 24000, 'plink_309_busy', 'paid', now(), v_p_busy.id) returning id into v_pay;
  v_row := public.activate_promotion_from_payment(v_pay);
  assert v_row.status = 'cancelled', 'two campaigns never run on one post';
  select count(*) into v_n from public.task_promotions where task_id = v_busy and status = 'active';
  assert v_n = 1, 'still one running campaign';
  assert exists (select 1 from public.platform_ledger where task_id = v_busy and note like '%another promotion running%'),
    'booked with the reason';

  -- ---- 5. no staff stop owes anything back --------------------------------------------------------------
  perform pg_temp.become(v_finance);
  perform public.admin_pause_promotion(v_p_open.id, 'test stop');
  perform pg_temp.as_owner();
  assert (select refund_due_minor from public.task_promotions where id = v_p_open.id) = 0, 'a staff stop owes nothing';
  assert (select coalesce(sum(amount_minor), 0) from public.platform_ledger where task_id = v_open and kind = 'ad_revenue') = 24000,
    'the whole paid amount is revenue';

  raise notice 'promotion_money_not_refunded: all assertions passed';
end;
$$;

rollback;
