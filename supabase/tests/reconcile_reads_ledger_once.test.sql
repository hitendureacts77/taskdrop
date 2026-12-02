-- The admin money check gives the same rows after it stopped re-reading the ledger per hold (migration 273, G2).
--
-- 229's private.reconcile_rows is copied below, unchanged but for its name (and no security definer),
-- as pg_temp.reconcile_rows_229. A seeded set covers every hold case: balanced paid hold, paid hold
-- missing its paid row, wrong on_hold, zero worker share, unpaid hold, settled holds balanced and
-- unbalanced (released, refunded, split), a settled hold with no ledger rows, a held hold with an 'out'
-- row, ledger rows with no hold, and a hold outside the date range. Old and new must return exactly the
-- same rows (EXCEPT ALL both ways, same count) over several ranges, and the new one must flag exactly
-- the seeded problems, newest first.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/reconcile_reads_ledger_once.test.sql

begin;

create or replace function pg_temp.reconcile_rows_229(p_from date, p_to date)
returns table (check_code text, severity text, ref_type text, ref_id uuid, amount_minor bigint, at timestamptz, detail text)
language plpgsql
stable
set search_path = public, pg_temp
as $$
begin
  return query
  select 'funded_without_paid_payment'::text, 'high'::text, 'task'::text, t.id, t.locked_minor::bigint, t.funded_at,
         ('Job is funded but its payment is ' || coalesce(pay.status::text, 'missing'))::text
    from public.tasks t
    left join public.payments pay on pay.id = t.funding_payment_id
   where t.funded_at is not null and t.funding_payment_id is not null and coalesce(pay.status::text, '') <> 'paid'
     and (t.funded_at at time zone 'Asia/Kolkata')::date between p_from and p_to
  union all
  select 'paid_not_credited'::text, 'high'::text, 'payment'::text, pay.id, pay.amount_minor::bigint, pay.paid_at,
         ('Paid ' || pay.purpose::text || ' with no credit recorded')::text
    from public.payments pay
   where pay.status::text = 'paid' and pay.credited_at is null
     and coalesce(pay.refunded_minor, 0) < pay.amount_minor
     and not exists (select 1 from public.tasks t where t.funding_payment_id = pay.id)
     and (pay.paid_at at time zone 'Asia/Kolkata')::date between p_from and p_to
  union all
  select 'payment_stuck_created'::text, 'medium'::text, 'payment'::text, pay.id, pay.amount_minor::bigint, pay.created_at,
         'Payment link created and never paid'::text
    from public.payments pay
   where pay.status::text = 'created' and pay.created_at < now() - interval '2 days'
     and (pay.created_at at time zone 'Asia/Kolkata')::date between p_from and p_to
  union all
  select 'payout_waiting_long'::text, 'medium'::text, 'payout'::text, po.id, po.amount_minor::bigint, po.created_at,
         'Withdrawal still waiting'::text
    from public.payouts po
   where po.status::text = 'requested' and po.created_at < now() - interval '3 days'
     and (po.created_at at time zone 'Asia/Kolkata')::date between p_from and p_to
  union all
  select 'payout_paid_no_reference'::text, 'high'::text, 'payout'::text, po.id, po.amount_minor::bigint, po.updated_at,
         'Paid via RazorpayX without a provider reference'::text
    from public.payouts po
   where po.status::text = 'paid' and po.via = 'razorpayx' and po.provider_payout_id is null
     and (po.updated_at at time zone 'Asia/Kolkata')::date between p_from and p_to
  union all
  select 'finished_without_commission'::text, 'high'::text, 'task'::text, t.id, null::bigint, t.completed_at,
         'Finished job has no worker commission in the ledger'::text
    from public.tasks t
   where t.status::text in ('COMPLETED', 'AUTO_COMPLETED') and t.funded_at is not null
     and exists (select 1 from public.assignments a where a.task_id = t.id)
     and not exists (select 1 from public.platform_ledger l where l.task_id = t.id and l.kind = 'worker_commission')
     and (t.completed_at at time zone 'Asia/Kolkata')::date between p_from and p_to
  union all
  -- H34: a paid hold must show the payment, and the worker's share on hold, exactly once.
  select 'hold_paid_not_in_ledger'::text, 'high'::text, 'hold'::text, h.id, h.charged_minor, h.paid_at,
         ('Paid hold: ledger shows ' || coalesce(l.paid, 0) || ' paid and ' || coalesce(l.on_hold, 0)
          || ' on hold, expected ' || h.charged_minor || ' and ' || h.worker_share_minor)::text
    from public.task_holds h
    left join lateral (
      select sum(m.amount_minor) filter (where m.kind = 'paid') as paid,
             sum(m.amount_minor) filter (where m.kind = 'on_hold') as on_hold
        from public.money_ledger m where m.hold_id = h.id
    ) l on true
   where h.paid_at is not null
     and (coalesce(l.paid, 0) <> h.charged_minor
          or (h.worker_share_minor > 0 and coalesce(l.on_hold, 0) <> h.worker_share_minor))
     and (h.paid_at at time zone 'Asia/Kolkata')::date between p_from and p_to
  union all
  -- H34: once settled, every rupee paid has gone somewhere, and no more than that.
  select 'hold_settled_unbalanced'::text, 'high'::text, 'hold'::text, h.id, h.charged_minor, coalesce(h.settled_at, h.updated_at),
         ('Settled hold (' || h.status || '): ' || coalesce(l.out_minor, 0) || ' went out of '
          || h.charged_minor || ' charged (' || coalesce(l.paid, 0) || ' recorded as paid)')::text
    from public.task_holds h
    left join lateral (
      select sum(m.amount_minor) filter (where m.kind = 'paid') as paid,
             sum(m.amount_minor) filter (where m.kind in ('released', 'service_fee', 'commission', 'refunded', 'fine_paid')) as out_minor
        from public.money_ledger m where m.hold_id = h.id
    ) l on true
   where h.status in ('released', 'refunded', 'split')
     and h.paid_at is not null
     and coalesce(l.out_minor, 0) <> h.charged_minor
     and (coalesce(h.settled_at, h.updated_at) at time zone 'Asia/Kolkata')::date between p_from and p_to
  order by 6 desc;
end;
$$;

create or replace function pg_temp.make_user() returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'test+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, 'Reconcile Person') on conflict (id) do nothing;
  return v_user;
end;
$$;

-- One hold on its own task; charged 103000 = fee 3000 + commission 20000 + share 80000.
create or replace function pg_temp.hold(p_poster uuid, p_worker uuid, p_status text, p_share bigint,
                                        p_paid timestamptz, p_settled timestamptz) returns uuid
language plpgsql as $$
declare
  v_task uuid;
  v_hold uuid := gen_random_uuid();
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (p_poster, 'services', 'Reconcile 273 ' || p_status, 100000, 240) returning id into v_task;
  insert into public.task_holds (id, task_id, poster_id, worker_id, provider, status, offer_minor, charged_minor,
                                 fee_minor, commission_minor, worker_share_minor, paid_at, settled_at)
  values (v_hold, v_task, p_poster, p_worker, 'simulated', p_status, 100000, 103000, 3000, 103000 - 3000 - p_share,
          p_share, p_paid, p_settled);
  return v_hold;
end;
$$;

create or replace function pg_temp.led(p_hold uuid, p_kind text, p_amount bigint) returns void
language plpgsql as $$
begin
  insert into public.money_ledger (hold_id, task_id, user_id, kind, amount_minor, idem_key)
  values (p_hold, (select task_id from public.task_holds where id = p_hold), null, p_kind, p_amount,
          't273:' || p_kind || ':' || gen_random_uuid());
end;
$$;

do $$
declare
  v_p uuid := pg_temp.make_user();
  v_w uuid := pg_temp.make_user();
  v_now timestamptz := now();
  v_old timestamptz := now() - interval '400 days';
  h_ok uuid; h_no_paid uuid; h_bad_onhold uuid; h_zero_share uuid; h_unpaid uuid;
  h_rel_ok uuid; h_rel_bad uuid; h_ref_ok uuid; h_split_over uuid; h_settled_empty uuid; h_held uuid; h_far uuid;
  v_from date; v_to date;
  v_only_old bigint; v_only_new bigint; v_n_old bigint; v_n_new bigint;
  v_ranges date[][] := array[
    array[current_date - 1, current_date + 1],
    array[current_date - 500, current_date + 1],
    array[current_date - 30, current_date - 2],
    array[date '2000-01-01', date '2100-01-01']];
  i int;
begin
  -- Paid and balanced, still held: nothing to flag.
  h_ok := pg_temp.hold(v_p, v_w, 'held', 80000, v_now, null);
  perform pg_temp.led(h_ok, 'paid', 103000); perform pg_temp.led(h_ok, 'on_hold', 80000);
  -- Paid, no 'paid' row.
  h_no_paid := pg_temp.hold(v_p, v_w, 'held', 80000, v_now, null);
  perform pg_temp.led(h_no_paid, 'on_hold', 80000);
  -- Paid, on_hold wrong and recorded twice.
  h_bad_onhold := pg_temp.hold(v_p, v_w, 'held', 80000, v_now, null);
  perform pg_temp.led(h_bad_onhold, 'paid', 103000); perform pg_temp.led(h_bad_onhold, 'on_hold', 80000);
  perform pg_temp.led(h_bad_onhold, 'on_hold', 80000);
  -- Zero worker share: on_hold is not required.
  h_zero_share := pg_temp.hold(v_p, v_w, 'held', 0, v_now, null);
  perform pg_temp.led(h_zero_share, 'paid', 103000);
  -- Never paid: never checked.
  h_unpaid := pg_temp.hold(v_p, v_w, 'awaiting_payment', 80000, null, null);
  -- Released and balanced.
  h_rel_ok := pg_temp.hold(v_p, v_w, 'released', 80000, v_now, v_now);
  perform pg_temp.led(h_rel_ok, 'paid', 103000); perform pg_temp.led(h_rel_ok, 'on_hold', 80000);
  perform pg_temp.led(h_rel_ok, 'released', 80000); perform pg_temp.led(h_rel_ok, 'service_fee', 3000);
  perform pg_temp.led(h_rel_ok, 'commission', 20000);
  -- Released but commission missing.
  h_rel_bad := pg_temp.hold(v_p, v_w, 'released', 80000, v_now, v_now);
  perform pg_temp.led(h_rel_bad, 'paid', 103000); perform pg_temp.led(h_rel_bad, 'on_hold', 80000);
  perform pg_temp.led(h_rel_bad, 'released', 80000); perform pg_temp.led(h_rel_bad, 'service_fee', 3000);
  -- Refunded in full and balanced.
  h_ref_ok := pg_temp.hold(v_p, v_w, 'refunded', 80000, v_now, v_now);
  perform pg_temp.led(h_ref_ok, 'paid', 103000); perform pg_temp.led(h_ref_ok, 'on_hold', 80000);
  perform pg_temp.led(h_ref_ok, 'hold_cancelled', 80000); perform pg_temp.led(h_ref_ok, 'refunded', 103000);
  -- Split that sent out more than was paid.
  h_split_over := pg_temp.hold(v_p, v_w, 'split', 80000, v_now, v_now);
  perform pg_temp.led(h_split_over, 'paid', 103000); perform pg_temp.led(h_split_over, 'on_hold', 80000);
  perform pg_temp.led(h_split_over, 'refunded', 100000); perform pg_temp.led(h_split_over, 'fine_paid', 5000);
  -- Settled with no ledger rows at all (both checks fire).
  h_settled_empty := pg_temp.hold(v_p, v_w, 'released', 80000, v_now, null);
  -- Held hold with an 'out' row: never checked as settled.
  h_held := pg_temp.hold(v_p, v_w, 'held', 80000, v_now, null);
  perform pg_temp.led(h_held, 'paid', 103000); perform pg_temp.led(h_held, 'on_hold', 80000);
  perform pg_temp.led(h_held, 'released', 1);
  -- Far in the past and unbalanced: only in the wide ranges.
  h_far := pg_temp.hold(v_p, v_w, 'refunded', 80000, v_old, v_old);
  perform pg_temp.led(h_far, 'paid', 50000);
  -- Ledger rows with no hold at all.
  insert into public.money_ledger (hold_id, task_id, user_id, kind, amount_minor, idem_key)
  values (null, null, null, 'commission', 777, 't273:nohold:' || gen_random_uuid());

  for i in 1 .. array_length(v_ranges, 1) loop
    v_from := v_ranges[i][1];
    v_to := v_ranges[i][2];
    select count(*) into v_n_old from pg_temp.reconcile_rows_229(v_from, v_to);
    select count(*) into v_n_new from private.reconcile_rows(v_from, v_to);
    select count(*) into v_only_old from (
      select * from pg_temp.reconcile_rows_229(v_from, v_to) except all select * from private.reconcile_rows(v_from, v_to)) x;
    select count(*) into v_only_new from (
      select * from private.reconcile_rows(v_from, v_to) except all select * from pg_temp.reconcile_rows_229(v_from, v_to)) y;
    assert v_n_old = v_n_new and v_only_old = 0 and v_only_new = 0,
      format('range %s..%s: old %s rows, new %s rows, %s only in old, %s only in new',
             v_from, v_to, v_n_old, v_n_new, v_only_old, v_only_new);
  end loop;

  -- The new function flags exactly the seeded problems (today's range), so the equality above is not empty.
  assert (select array_agg(ref_id order by ref_id) from private.reconcile_rows(current_date - 1, current_date + 1)
           where check_code = 'hold_paid_not_in_ledger')
       = (select array_agg(x order by x) from unnest(array[h_no_paid, h_bad_onhold, h_settled_empty]) x),
    'hold_paid_not_in_ledger flags the wrong holds';
  assert (select array_agg(ref_id order by ref_id) from private.reconcile_rows(current_date - 1, current_date + 1)
           where check_code = 'hold_settled_unbalanced')
       = (select array_agg(x order by x) from unnest(array[h_rel_bad, h_split_over, h_settled_empty]) x),
    'hold_settled_unbalanced flags the wrong holds';
  assert exists (select 1 from private.reconcile_rows(current_date - 500, current_date + 1) where ref_id = h_far),
    'the old unbalanced hold must show in the wide range';

  -- Row order is kept (newest first).
  assert not exists (
    select 1 from (
      select at, lag(at) over (order by ord) as prev_at
        from (select r.at, row_number() over () as ord from private.reconcile_rows(date '2000-01-01', date '2100-01-01') r) z
    ) w where prev_at is not null and at > prev_at),
    'rows must stay newest first';

  raise notice 'reconcile_reads_ledger_once: all checks passed';
end;
$$;

rollback;
