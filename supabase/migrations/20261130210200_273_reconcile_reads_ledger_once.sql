-- 273: the admin money check reads the money ledger once per call (full app review G2).
--
-- private.reconcile_rows (latest 229, behind admin_reconcile and the daily money
-- check) summed public.money_ledger in a LATERAL sub-query for every hold, twice
-- (once for "paid hold not in ledger", once for "settled hold unbalanced"). On
-- staging that was ~190 full ledger scans per call before 262 added an index on
-- hold_id, and is still two index look-ups per hold (≈1,600 per call for ~800
-- holds) now.
--
-- Now one CTE adds the ledger up once, grouped by hold, and both hold checks join
-- to it. Every other check, every column, the text of every detail and the order
-- are unchanged; supabase/tests/reconcile_reads_ledger_once.test.sql proves the
-- rows are identical to 229's on a seeded set covering every hold case.
-- Same signature, owner, security definer, search_path and grants. Forward-only.

create or replace function private.reconcile_rows(p_from date, p_to date)
returns table (check_code text, severity text, ref_type text, ref_id uuid, amount_minor bigint, at timestamptz, detail text)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return query
  with ledger as (
    select m.hold_id,
           sum(m.amount_minor) filter (where m.kind = 'paid') as paid,
           sum(m.amount_minor) filter (where m.kind = 'on_hold') as on_hold,
           sum(m.amount_minor) filter (where m.kind in ('released', 'service_fee', 'commission', 'refunded', 'fine_paid')) as out_minor
      from public.money_ledger m
     where m.hold_id is not null
     group by m.hold_id
  )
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
    left join ledger l on l.hold_id = h.id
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
    left join ledger l on l.hold_id = h.id
   where h.status in ('released', 'refunded', 'split')
     and h.paid_at is not null
     and coalesce(l.out_minor, 0) <> h.charged_minor
     and (coalesce(h.settled_at, h.updated_at) at time zone 'Asia/Kolkata')::date between p_from and p_to
  order by 6 desc;
end;
$$;
revoke all on function private.reconcile_rows(date, date) from public, anon, authenticated;
