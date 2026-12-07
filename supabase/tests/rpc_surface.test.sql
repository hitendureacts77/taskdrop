-- Who may call what. Asserted against the real grants and the real RPCs.
--
-- Migration 047 closed a hole: settle_cleared_earnings() was SECURITY DEFINER,
-- checked nothing at all, and authenticated held EXECUTE on it, so any signed-in
-- user could drive a row-locking write across every task in the table. These
-- assertions fail against 046 and pass against 047. Migration 339 dropped the
-- sweep and the other wallet functions: they must stay gone (section 3).
--
-- Everything runs inside one transaction that is rolled back, so the test
-- leaves no rows behind.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rpc_surface.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_admin() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end;
$$;

-- ---- 1. grant posture ------------------------------------------------------
-- These are plain catalog reads, so they run before any fixture exists.
do $$
declare
  fn      text;
  granted boolean;
  -- Every function the client, the edge functions or scripts/payouts.mjs
  -- actually calls. If one of these loses its grant, the app breaks.
  must_be_callable text[] := array[
    'activate_promotion', 'cancel_promotion', 'cancel_task',
    'confirm_release', 'lock_bid', 'mark_work_done', 'my_stats', 'open_dispute',
    'platform_stats', 'request_revision',
    'start_promotion', 'start_task',
    'submit_review', 'ad_auction',
    'record_ad_impression', 'record_ad_click', 'my_campaign_stats', 'remove_listing',
    'escrow_refund_due', 'admin_payout_queue',
    'admin_resolve_dispute', 'admin_set_admin', 'platform_earnings',
    'record_birth_date', 'set_task_address',
    'crew_overview', 'worker_proof_photos', 'my_streaks', 'set_task_repeat', 'set_task_due', 'raise_task_topup',
    'my_money_mode', 'my_task_hold', 'my_money_ledger', 'my_task_money'
  ];
  -- Service role only. A grant here is the hole 047 closed.
  must_not_be_callable text[] := array[
    'settle_finished_campaigns',
    'fund_task_from_payment', 'record_escrow_refund',
    'set_app_secret', 'app_secrets',
    'plan_b_mark_paid', 'plan_b_claim_move', 'plan_b_record_move', 'plan_b_expire_unpaid', 'plan_b_config'
  ];
begin
  foreach fn in array must_be_callable loop
    select bool_or(has_function_privilege('authenticated', p.oid, 'EXECUTE'))
      into granted
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = fn;

    if granted is null then
      raise exception 'FAIL: public.%() does not exist -- has it been renamed?', fn;
    end if;
    if not granted then
      raise exception 'FAIL: authenticated cannot execute public.%(), which the app calls', fn;
    end if;
  end loop;

  foreach fn in array must_not_be_callable loop
    select bool_or(has_function_privilege('authenticated', p.oid, 'EXECUTE'))
      into granted
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = fn;

    if granted then
      raise exception 'FAIL: authenticated can execute public.%(), which is service-role only', fn;
    end if;
  end loop;
end;
$$;

-- ---- 2. the SECURITY DEFINER view is gone ----------------------------------
do $$
begin
  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = 'sponsored_tasks' and c.relkind = 'v'
  ) then
    raise exception 'FAIL: the sponsored_tasks SECURITY DEFINER view is back';
  end if;
end;
$$;

-- ---- 3. the wallet functions can move nothing (migration 339) ---------------
do $$
declare
  fn text;
begin
  -- No wallet function runs with the owner's rights any more: each one only refuses or answers nothing.
  foreach fn in array array[
    'cancel_withdrawal', 'pay_task_from_wallet',
    'settle_cleared_earnings', 'settle_my_cleared_earnings', 'set_default_payout_destination',
    'my_payout_profile', 'save_payout_profile', 'settle_payout',
    'admin_mark_payout', 'admin_set_payout_method', 'fund_task_from_wallet', 'move_card_payment_to_wallet'
  ] loop
    if exists (select 1 from pg_proc p
                where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
                  and p.proname = fn and p.prosecdef) then
      raise exception 'FAIL: %() is SECURITY DEFINER again', fn;
    end if;
  end loop;
  foreach fn in array array['public.settle_cleared_earnings()', 'public.settle_payout(uuid, text, text, text)',
    'public.admin_mark_payout(uuid, text, text)', 'public.admin_set_payout_method(text)'] loop
    if has_function_privilege('authenticated', fn, 'execute') or has_function_privilege('service_role', fn, 'execute') then
      raise exception 'FAIL: % can be called again', fn;
    end if;
  end loop;
  raise notice 'rpc_surface: all assertions passed';
end;
$$;

rollback;
