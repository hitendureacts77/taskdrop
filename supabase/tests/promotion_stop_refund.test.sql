-- Stopping a promotion gives back the unused part (B11), and a refund is told to the payer with a
-- money record line (B10). Migration 257. Fails against 256 (no refund_due_minor, the whole paid amount
-- booked as ad revenue, no notice or ledger line on a refund); passes against 257.
-- 309 (owner, 3 Dec): a staff stop no longer owes anything back; a refund owed by an earlier stop is still
-- sent and recorded (sections 2-3 set that owed amount by hand).
--
-- One transaction, rolled back, so no rows are left behind.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/promotion_stop_refund.test.sql

begin;

create or replace function pg_temp.become(p_user uuid, p_aal text default 'aal2') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_service() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  perform set_config('role', 'postgres', true);
end;
$$;

create or replace function pg_temp.as_owner() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end;
$$;

create or replace function pg_temp.try(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end;
$$;

do $$
declare
  v_finance uuid := gen_random_uuid();
  v_poster  uuid := gen_random_uuid();
  v_task    uuid;
  v_task2   uuid;
  v_task3   uuid;
  v_task4   uuid;
  v_pay     uuid;
  v_pay2    uuid;
  v_esc     uuid;
  v_promo   uuid;
  v_promo2  uuid;
  v_promo3  uuid;
  v_due     record;
  v_err     text;
  v_body    text;
  v_n       int;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'promo257+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_finance), (v_poster)) as u(id);
  insert into public.profiles (id, display_name)
  values (v_finance, 'X Finance'), (v_poster, 'X Poster')
  on conflict (id) do nothing;
  insert into public.user_roles (user_id, role) values (v_finance, 'admin') on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role) values (v_finance, 'finance');

  -- ---- 1. partial spend: ₹200 paid, ₹50 used, staff stop ---------------------------------------------
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'promo refund job', 10000, 60) returning id into v_task;
  insert into public.payments (user_id, task_id, purpose, amount_minor, status, paid_at, provider_payment_id)
  values (v_poster, v_task, 'promotion', 20000, 'paid', now(), 'pay_test257') returning id into v_pay;
  insert into public.task_promotions (task_id, user_id, amount_minor, days, status, payment_id, starts_at, ends_at, spent_minor)
  values (v_task, v_poster, 20000, 3, 'active', v_pay, now(), now() + interval '3 days', 5000) returning id into v_promo;
  update public.payments set promotion_id = v_promo where id = v_pay;

  perform pg_temp.become(v_finance);
  perform public.admin_pause_promotion(v_promo, 'misleading ad');
  perform pg_temp.as_owner();

  -- 309 (owner, 3 Dec): promotion money never comes back, a staff stop included.
  if (select refund_due_minor from public.task_promotions where id = v_promo) <> 0 then
    raise exception 'FAIL 1: a staff stop owes % back (309: nothing is refunded)',
      (select refund_due_minor from public.task_promotions where id = v_promo);
  end if;
  if (select coalesce(sum(amount_minor), 0) from public.platform_ledger where task_id = v_task and kind = 'ad_revenue') <> 20000 then
    raise exception 'FAIL 1: ad revenue booked % (309: the whole 20000 is kept)',
      (select coalesce(sum(amount_minor), 0) from public.platform_ledger where task_id = v_task and kind = 'ad_revenue');
  end if;
  select body into v_body from public.notifications
   where user_id = v_poster and kind = 'admin_promo_stopped' order by created_at desc limit 1;
  if v_body is null or v_body not like '%isn''t refunded%' or v_body like '%being refunded%' or v_body like '%wallet%' then
    raise exception 'FAIL 1: the stop notice does not say what happens: %', v_body;
  end if;
  perform pg_temp.as_service();
  select * into v_due from public.promotion_refund_due(v_promo);
  if v_due.due_minor <> 0 then raise exception 'FAIL 1: refund-promotion may still send % after a 309 stop', v_due.due_minor; end if;

  -- ---- 2. what refund-promotion may send: a refund owed by a stop made before 309 is still honoured ------
  perform pg_temp.as_owner();
  update public.task_promotions set refund_due_minor = 15000 where id = v_promo;
  if has_function_privilege('authenticated', 'public.promotion_refund_due(uuid)', 'execute') then
    raise exception 'FAIL 2: signed-in users may read promotion_refund_due';
  end if;
  perform pg_temp.as_service();
  select * into v_due from public.promotion_refund_due(v_promo);
  if v_due.payment_id is distinct from v_pay or v_due.due_minor <> 15000 or v_due.provider_payment_id <> 'pay_test257' then
    raise exception 'FAIL 2: refund due is % on %, expected 15000 on the promotion payment', v_due.due_minor, v_due.payment_id;
  end if;

  -- ---- 3. once sent: notice, ledger line, nothing more owed (idempotent) ------------------------------
  perform public.record_escrow_refund(v_pay, 'rfnd_test257', 15000);
  select * into v_due from public.promotion_refund_due(v_promo);
  if v_due.due_minor <> 0 then raise exception 'FAIL 3: still % owed after the refund was recorded', v_due.due_minor; end if;
  perform pg_temp.as_owner();
  if (select count(*) from public.money_ledger where user_id = v_poster and kind = 'refunded' and amount_minor = 15000 and task_id = v_task) <> 1 then
    raise exception 'FAIL 3: no single refunded ledger line for the promotion refund';
  end if;
  select body into v_body from public.notifications
   where user_id = v_poster and kind = 'refund_sent' and task_id = v_task order by created_at desc limit 1;
  if v_body is null or v_body not like '₹150%' or v_body not like '%account you paid from%' then
    raise exception 'FAIL 3: the advertiser was not told the refund was sent: %', v_body;
  end if;
  -- a touch that does not change refunded_minor adds nothing
  update public.payments set refunded_minor = refunded_minor where id = v_pay;
  if (select count(*) from public.money_ledger where user_id = v_poster and kind = 'refunded') <> 1 then
    raise exception 'FAIL 3: a no-change update added a ledger line';
  end if;

  -- ---- 4. a second stop or settle pays nothing more ----------------------------------------------------
  perform pg_temp.become(v_finance);
  v_err := pg_temp.try(format('select public.admin_pause_promotion(%L, ''again'')', v_promo));
  if coalesce(v_err, '') not like '%already finished%' then raise exception 'FAIL 4: stopped twice (%)', v_err; end if;
  perform pg_temp.as_owner();
  if private.settle_campaign(v_promo) <> 0 then raise exception 'FAIL 4: a second settle owed money again'; end if;
  if (select count(*) from public.platform_ledger where task_id = v_task and kind = 'ad_revenue') <> 1 then
    raise exception 'FAIL 4: a second settle booked revenue again';
  end if;

  -- ---- 5. fully used: nothing owed, and the notice says so ---------------------------------------------
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'promo used job', 10000, 60) returning id into v_task2;
  insert into public.payments (user_id, task_id, purpose, amount_minor, status, paid_at)
  values (v_poster, v_task2, 'promotion', 2000, 'paid', now()) returning id into v_pay2;
  insert into public.task_promotions (task_id, user_id, amount_minor, days, status, payment_id, starts_at, ends_at, spent_minor)
  values (v_task2, v_poster, 2000, 1, 'active', v_pay2, now(), now() + interval '1 day', 2400) returning id into v_promo2;
  perform pg_temp.become(v_finance);
  perform public.admin_pause_promotion(v_promo2, 'policy');
  perform pg_temp.as_owner();
  if (select refund_due_minor from public.task_promotions where id = v_promo2) <> 0 then
    raise exception 'FAIL 5: a fully used promotion owes money back';
  end if;
  if (select coalesce(sum(amount_minor), 0) from public.platform_ledger where task_id = v_task2 and kind = 'ad_revenue') <> 2000 then
    raise exception 'FAIL 5: a fully used promotion is not all revenue';
  end if;
  select body into v_body from public.notifications
   where user_id = v_poster and kind = 'admin_promo_stopped' and task_id = v_task2 limit 1;
  if v_body not like '%isn''t refunded%' then raise exception 'FAIL 5: notice %', v_body; end if;

  -- ---- 6. unpaid (pending) promotion: just closes ------------------------------------------------------
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'promo unpaid job', 10000, 60) returning id into v_task3;
  insert into public.task_promotions (task_id, user_id, amount_minor, days, status)
  values (v_task3, v_poster, 2000, 1, 'pending') returning id into v_promo3;
  perform pg_temp.become(v_finance);
  perform public.admin_pause_promotion(v_promo3, 'policy');
  perform pg_temp.as_owner();
  if (select refund_due_minor from public.task_promotions where id = v_promo3) <> 0
     or exists (select 1 from public.platform_ledger where task_id = v_task3) then
    raise exception 'FAIL 6: an unpaid promotion owed or booked money';
  end if;

  -- ---- 7. B10: a staff escrow refund is told to the poster, with a ledger line -------------------------
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, status)
  values (v_poster, 'services', 'escrow refund job', 10000, 60, 'CANCELLED') returning id into v_task4;
  insert into public.payments (user_id, task_id, purpose, amount_minor, status, paid_at)
  values (v_poster, v_task4, 'escrow', 10300, 'paid', now()) returning id into v_esc;
  perform pg_temp.as_service();
  perform public.record_escrow_refund(v_esc, 'rfnd_test257b', 10300);
  perform pg_temp.as_owner();
  select body into v_body from public.notifications
   where user_id = v_poster and kind = 'refund_sent' and task_id = v_task4 limit 1;
  if v_body is null or v_body not like '₹103%' or v_body not like '%escrow refund job%' or v_body not like '%account you paid from%' then
    raise exception 'FAIL 7: the poster was not told about the escrow refund: %', v_body;
  end if;
  select count(*) into v_n from public.money_ledger where user_id = v_poster and kind = 'refunded' and task_id = v_task4 and amount_minor = 10300;
  if v_n <> 1 then raise exception 'FAIL 7: % ledger lines for the escrow refund', v_n; end if;

  raise notice 'promotion_stop_refund: all assertions passed';
end;
$$;

rollback;
