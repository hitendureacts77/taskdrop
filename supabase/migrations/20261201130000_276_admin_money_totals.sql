-- 276: the admin's money totals, added up by the database (full app review, finding E2).
--
-- The admin panel used to read every wallet, every paid payout, every open assignment and a range of the company
-- ledger, a thousand rows at a time, and add them up in JavaScript on each page load. These four functions give the
-- same numbers in one round trip each.
--
-- All four are for staff only: anyone else is refused, signed-out callers cannot run them at all. They run with the
-- CALLER's rights (security invoker), so the row rules still decide what is added up, exactly as for the reads they
-- replace: staff see every row and a Sales login is still money-blind (migration 099: only its own). They change
-- nothing.
--
-- Additive only: four new functions.

-- Users' money sitting in TaskDrop's account.
create or replace function public.admin_wallet_totals()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if private.is_admin() is not true then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  return (select jsonb_build_object(
           'walletBalances', coalesce(sum(w.balance_minor), 0),
           'clearing', coalesce(sum(w.clearing_minor), 0),
           'credits', coalesce(sum(w.credits_minor), 0),
           'walletsWithMoney', count(*) filter (where w.balance_minor + w.clearing_minor + coalesce(w.credits_minor, 0) > 0))
    from public.wallets w);
end;
$$;

-- What has actually reached workers: payouts marked paid, since p_today and ever. A payout counts on the day it was
-- sent; the row's last change when there is no sent time (the admin's paidAt rule).
create or replace function public.admin_payout_totals(p_today timestamptz)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if private.is_admin() is not true then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  return (select jsonb_build_object(
           'todayMinor', coalesce(sum(p.amount_minor) filter (where coalesce(p.sent_at, p.updated_at) >= p_today), 0),
           'todayCount', count(*) filter (where coalesce(p.sent_at, p.updated_at) >= p_today),
           'totalMinor', coalesce(sum(p.amount_minor), 0),
           'totalCount', count(*))
    from public.payouts p
   where p.status = 'paid');
end;
$$;

-- What TaskDrop booked since a moment, from the company ledger.
create or replace function public.admin_earned_since(p_since timestamptz)
returns bigint
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if private.is_admin() is not true then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  return (select coalesce(sum(l.amount_minor), 0)::bigint
    from public.platform_ledger l
   where l.created_at >= p_since);
end;
$$;

-- Money held for hired jobs: assigned or started assignments, split by whether the poster has paid (funded_at).
-- p_hide_test leaves out the staging test data (fake seed people fa4e0001-*, jobs titled "[e2e]").
create or replace function public.admin_escrow_totals(p_hide_test boolean default false)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if private.is_admin() is not true then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  return (select jsonb_build_object(
           'fundedCount', count(*) filter (where t.funded_at is not null),
           'fundedMinor', coalesce(sum(a.escrow_minor) filter (where t.funded_at is not null), 0),
           'unfundedCount', count(*) filter (where t.funded_at is null),
           'unfundedMinor', coalesce(sum(a.escrow_minor) filter (where t.funded_at is null), 0))
    from public.assignments a
    left join public.tasks t on t.id = a.task_id
   where a.status in ('assigned', 'started')
     and (not coalesce(p_hide_test, false)
          or not (a.worker_id::text like 'fa4e0001-%'
                  or coalesce(t.poster_id::text, '') like 'fa4e0001-%'
                  or coalesce(t.title, '') ~* '^\s*\[e2e\]')));
end;
$$;

revoke all on function public.admin_wallet_totals(), public.admin_payout_totals(timestamptz),
  public.admin_earned_since(timestamptz), public.admin_escrow_totals(boolean) from public, anon, authenticated;
grant execute on function public.admin_wallet_totals(), public.admin_payout_totals(timestamptz),
  public.admin_earned_since(timestamptz), public.admin_escrow_totals(boolean) to authenticated, service_role;
