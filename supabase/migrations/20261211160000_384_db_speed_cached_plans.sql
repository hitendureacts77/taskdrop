-- 384: faster staging database calls (plan task 2.29, lane dbspeed). Nothing anyone sees changes.
--
-- pg_stat_statements on staging (since 5 Dec) put these near the top by total time. EXPLAIN (ANALYZE, BUFFERS)
-- showed the work is small; the cost is the planner, run again on every call:
--
--   * public.my_task_money is a SECURITY DEFINER `language sql` function. Postgres 17 never inlines those and
--     plans their body again on every call: about 5.6 ms of planning (781 buffer hits) for 2 ms of work
--     (pg_stat_statements: 767 buffer hits a call). As plpgsql the plan is cached for the connection.
--   * private.promo_candidates is the same kind of function, and public.promoted_live calls it three times per
--     list, about 2.3 ms of planning each. As plpgsql its plan is cached too.
--   * private.promo_cfg and private.setting_num, the settings readers promoted_live calls about seven times.
--
-- Left as they are, on purpose: admin_reconcile / private.reconcile_rows is already plpgsql (cached plan) and runs
-- in 17-19 ms warm; a narrower ledger sum gave the same rows but ran slower (24-27 ms), so it is not here.
-- private.require_gateway costs about 0.03 ms warm (one vault read); avoiding the vault read would mean keeping a
-- copy of the key's hash elsewhere that stays valid after a key change, so it is not changed.
--
-- Results are unchanged: each body is the previous definition copied exactly (my_task_money: migration 334;
-- promo_candidates: 337; promo_cfg: 203; setting_num: 006), with only the language changed (and columns
-- qualified where a plpgsql parameter could clash). Checked on staging before applying: same output for the same
-- inputs (see the PR). Signatures, return types, volatility, SECURITY DEFINER, fixed search_path and grants are
-- unchanged (CREATE OR REPLACE keeps the owner and grants). No data change, no index added or dropped.

-- 1. my_task_money (migration 334), language sql -> plpgsql.
create or replace function public.my_task_money(p_task_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
begin
  return (
  select coalesce(jsonb_object_agg(t.id, jsonb_build_object(
      'status', case when h.status = 'failed' then h.failed_from else h.status end,
      'paid_at', h.paid_at,
      'charged_minor', h.charged_minor,
      'worker_share_minor', h.worker_share_minor,
      'release_minor', h.release_minor,
      'refund_minor', h.refund_minor,
      'payee', case when h.status = 'awaiting_payment' then
                 case when private.payee_ready(h.worker_id) then 'ready'
                      when exists (select 1 from public.payout_accounts a
                                    where a.user_id = h.worker_id and a.status = 'pending') then 'checking'
                      else 'missing' end
               end,
      'by_invite', h.status = 'awaiting_payment'
                   and exists (select 1 from public.task_funds f where f.task_id = t.id and f.hold_id = h.id),
      'worker_left', h.paid_at is not null and t.funded_at is null and t.poster_id = (select auth.uid())
                     and exists (select 1 from public.cancellations_log c
                                  where c.task_id = t.id and c.cancelled_by::text = 'worker'),
      'round', r.status)), '{}'::jsonb)
    from public.tasks t
    left join lateral (
      select x.* from public.task_holds x
       where x.task_id = t.id and (x.poster_id = (select auth.uid()) or x.worker_id = (select auth.uid()))
       order by (x.status in ('awaiting_payment', 'held')) desc, (x.paid_at is not null) desc, x.created_at desc
       limit 1) h on true
    left join lateral (
      select f.status from public.task_funds f
       where f.task_id = t.id and t.poster_id = (select auth.uid()) and t.status = 'OPEN'
         and f.status in ('awaiting_payment', 'authorized')
       limit 1) r on true
   where (select auth.uid()) is not null
     and t.id = any(p_task_ids[1:1000])
     and (h.id is not null or r.status is not null));
end;
$$;

-- 2. promo_candidates (migration 337), language sql -> plpgsql. Output order (order by p.starts_at, limit 200) is kept:
-- RETURN QUERY hands the rows back in the order the query produced them.
create or replace function private.promo_candidates(p_viewer uuid, p_kind text, p_lat double precision,
  p_lng double precision, p_radius_km numeric, p_task_ids uuid[])
returns table(promotion_id uuid, task_id uuid, poster_id uuid, km numeric)
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
#variable_conflict use_column
begin
  return query
  select p.id, p.task_id, t.poster_id,
         case when t.loc_lat is null or p_lat is null or p_lng is null then null
              else round(private.hunt_km(p_lat, p_lng, t.loc_lat, t.loc_lng)::numeric, 1) end
    from public.task_promotions p
    join public.tasks t on t.id = p.task_id
   where p_kind in ('request', 'service')
     and t.kind::text = p_kind
     and p.status = 'active' and p.starts_at <= now()
     and p.amount_minor - p.spent_minor >= greatest(private.promo_cfg('floor_minor', 20)::bigint, 1)   -- money for one more show
     and now() < private.promo_last_end(p)
     and t.status::text = 'OPEN'
     and (t.hunt_until is null or t.hunt_until > now())   -- 337: an ended Hunt takes no finds
     and t.poster_id is distinct from p_viewer
     and p.user_id is distinct from p_viewer
     and not private.blocked_between(p_viewer, t.poster_id)
     and (p_task_ids is null or t.id = any (p_task_ids))
     and (t.loc_lat is null
          or (p_lat is not null and p_lng is not null
              and private.hunt_km(p_lat, p_lng, t.loc_lat, t.loc_lng) <= least(greatest(coalesce(p_radius_km, 10), 1), 100)))
   order by p.starts_at
   limit 200;
end;
$$;

-- 3. The two settings readers promoted_live calls about seven times a list (promo_cfg 5x, setting_num 1x, plus
-- promo_cfg inside promo_candidates), about 0.15-0.2 ms of planning each. Same language change, same bodies
-- (migration 203; setting_num: migration 006 with the search_path set later), columns qualified because plpgsql
-- parameters share the namespace.
create or replace function private.promo_cfg(p_key text, p_fallback numeric)
returns numeric
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  return coalesce((
    select case when jsonb_typeof(s.value -> p_key) = 'number' and (s.value ->> p_key)::numeric >= 0
                then (s.value ->> p_key)::numeric end
      from public.settings s where s.key = 'promotion_bidding'), p_fallback);
end;
$$;

create or replace function private.setting_num(k text, fallback numeric)
returns numeric
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  return coalesce((select (s.value #>> '{}')::numeric from public.settings s where s.key = k), fallback);
end;
$$;

