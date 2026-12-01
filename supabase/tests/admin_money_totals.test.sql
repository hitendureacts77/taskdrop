-- Migrations 276 and 277 (full app review, E2 and E10): the admin's money totals and the "Money in wallet" list.
-- Each total must equal the old row-by-row sum, under the same row rules: staff see everything, a Sales login and an
-- ordinary person add up only their own, and signed-out callers cannot run the functions. Rolls back; leaves nothing.
--
-- private.is_admin() is true for any session whose session_user is postgres (migration 040), which is what psql is,
-- so it is replaced for this transaction by the rule PostgREST callers get (the admin role in user_roles), as in
-- role_doors.test.sql.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/admin_money_totals.test.sql

begin;

create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = 'public' as
$$ select coalesce(private.has_role(auth.uid(), 'admin'), false) $$;

create or replace function pg_temp.as_user(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
end;
$$;

do $$
declare
  v_fn text;
begin
  foreach v_fn in array array[
    'public.admin_wallet_totals()', 'public.admin_payout_totals(timestamptz)', 'public.admin_earned_since(timestamptz)',
    'public.admin_escrow_totals(boolean)', 'public.admin_people_with_money(text, uuid[], boolean, integer, integer)']
  loop
    if has_function_privilege('anon', v_fn::regprocedure, 'execute') then
      raise exception 'FAIL: signed-out callers can run %', v_fn;
    end if;
    if not has_function_privilege('authenticated', v_fn::regprocedure, 'execute') then
      raise exception 'FAIL: a signed-in staff member cannot run %', v_fn;
    end if;
    if (select p.prosecdef from pg_proc p where p.oid = v_fn::regprocedure) then
      raise exception 'FAIL: % runs with the owner''s rights, so the row rules would not apply', v_fn;
    end if;
  end loop;
end $$;

do $$
declare
  v_admin   uuid := gen_random_uuid();
  v_sales   uuid := gen_random_uuid();
  v_poster  uuid := gen_random_uuid();
  v_worker  uuid := gen_random_uuid();
  v_gone    uuid := gen_random_uuid();
  v_credit  uuid := gen_random_uuid();
  v_seed    uuid := ('fa4e0001-' || substr(gen_random_uuid()::text, 10))::uuid;
  v_all     uuid[];
  v_task    uuid;
  v_bid     uuid;
  v_i       integer;
  v_got     jsonb;
  v_want    jsonb;
  v_before  jsonb;
  v_esc     jsonb;
  v_esc_h   jsonb;
  v_today   timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_earned  bigint;
  v_sum     bigint;
  r         record;
  b bigint; c bigint; cr bigint; n bigint; tm bigint; tc bigint; am bigint; ac bigint;
begin
  v_all := array[v_poster, v_worker, v_gone, v_credit, v_seed];

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select x, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'mt+' || x || '@taskdrop.test', '', now(), now(), now()
    from unnest(v_all || array[v_admin, v_sales]) x;
  insert into public.profiles (id, display_name)
  select x, 'Zzmt ' || left(x::text, 13) from unnest(v_all || array[v_admin, v_sales]) x
  on conflict (id) do update set display_name = excluded.display_name;
  update public.profiles set display_name = 'Zzmt under_score' where id = v_worker;
  update public.profiles set deleted_at = now() where id = v_gone;
  insert into public.user_roles (user_id, role)
  select x, 'admin'::app_role from unnest(array[v_admin, v_sales]) x
  on conflict do nothing;
  insert into public.admin_staff (user_id, staff_role) values (v_sales, 'sales')
  on conflict (user_id) do update set staff_role = excluded.staff_role;

  -- Escrow before this test's own jobs, to check what they add.
  perform pg_temp.as_user(v_admin);
  set local role authenticated;
  v_before := public.admin_escrow_totals(false);
  v_esc_h := public.admin_escrow_totals(true);
  reset role;
  -- Back to the operator for the fixtures: with a person's claims left set, the app's own limits would apply to them.
  perform set_config('request.jwt.claims', '', true);

  insert into public.wallets (user_id) select x from unnest(v_all || array[v_admin, v_sales]) x
  on conflict (user_id) do nothing;
  update public.wallets set balance_minor = 500, clearing_minor = 0,   credits_minor = 0   where user_id = v_poster;
  update public.wallets set balance_minor = 900, clearing_minor = 100, credits_minor = 40  where user_id = v_worker;
  update public.wallets set balance_minor = 9000, clearing_minor = 0,  credits_minor = 0   where user_id = v_gone;
  update public.wallets set balance_minor = 0,   clearing_minor = 0,   credits_minor = 250 where user_id = v_credit;
  update public.wallets set balance_minor = 700, clearing_minor = 0,   credits_minor = 0   where user_id = v_seed;
  update public.wallets set balance_minor = 300, clearing_minor = 0,   credits_minor = 0   where user_id = v_sales;

  insert into public.payouts (user_id, amount_minor, status, destination, updated_at, sent_at) values
    (v_worker, 11000, 'paid', 'upi:mt@okbank', now(), now() - interval '3 days'),       -- sent earlier: not today
    (v_worker, 12000, 'paid', 'upi:mt@okbank', now() - interval '3 days', now()),       -- sent today
    (v_worker, 13000, 'paid', 'upi:mt@okbank', now(), null),                            -- no sent time: last change
    (v_worker, 14000, 'paid', 'upi:mt@okbank', now() - interval '3 days', null),
    (v_worker, 15000, 'requested', 'upi:mt@okbank', now(), null);

  insert into public.platform_ledger (kind, amount_minor, note, created_at) values
    ('adjustment', 700, 'mt fixture', now()),
    ('adjustment', -200, 'mt fixture', now() - interval '2 days'),
    ('adjustment', 9999, 'mt fixture', now() - interval '40 days');

  -- Four hired jobs: funded and not, one of them an "[e2e]" job, one a finished assignment that must not count.
  for v_i in 1..4 loop
    insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
    values (v_poster, 'services', case when v_i = 3 then '[e2e] mt job' else 'mt job ' || v_i end, 100000, 240)
    returning id into v_task;
    insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes)
    values (v_task, v_worker, 100000, 240) returning id into v_bid;
    insert into public.assignments (task_id, bid_id, worker_id, status, escrow_minor)
    values (v_task, v_bid, v_worker, (case when v_i = 4 then 'released' when v_i = 2 then 'started' else 'assigned' end)::public.assignment_status, 1000 * v_i);
    if v_i in (1, 3) then
      update public.tasks set funded_at = now() where id = v_task;
    end if;
  end loop;

  -- ---- the admin: every total equals the row-by-row sum ----------------------------------------------------------
  perform pg_temp.as_user(v_admin);
  set local role authenticated;

  b := 0; c := 0; cr := 0; n := 0;
  for r in select balance_minor, clearing_minor, credits_minor from public.wallets loop
    b := b + r.balance_minor; c := c + r.clearing_minor; cr := cr + r.credits_minor;
    if r.balance_minor + r.clearing_minor + r.credits_minor > 0 then n := n + 1; end if;
  end loop;
  v_want := jsonb_build_object('walletBalances', b, 'clearing', c, 'credits', cr, 'walletsWithMoney', n);
  v_got := public.admin_wallet_totals();
  if v_got <> v_want or b < 11400 then raise exception 'FAIL: wallet totals %, expected %', v_got, v_want; end if;

  tm := 0; tc := 0; am := 0; ac := 0;
  for r in select amount_minor, updated_at, sent_at from public.payouts where status = 'paid' loop
    am := am + r.amount_minor; ac := ac + 1;
    if coalesce(r.sent_at, r.updated_at) >= v_today then tm := tm + r.amount_minor; tc := tc + 1; end if;
  end loop;
  v_want := jsonb_build_object('todayMinor', tm, 'todayCount', tc, 'totalMinor', am, 'totalCount', ac);
  v_got := public.admin_payout_totals(v_today);
  if v_got <> v_want or am < 50000 or tm < 25000 then raise exception 'FAIL: payout totals %, expected %', v_got, v_want; end if;

  v_sum := 0;
  for r in select amount_minor from public.platform_ledger where created_at >= now() - interval '30 days' loop
    v_sum := v_sum + r.amount_minor;
  end loop;
  v_earned := public.admin_earned_since(now() - interval '30 days');
  if v_earned <> v_sum then raise exception 'FAIL: earned since %, expected %', v_earned, v_sum; end if;
  if public.admin_earned_since(now() + interval '1 day') <> 0 then raise exception 'FAIL: earned in the future is not 0'; end if;

  -- This test added 1000 + 3000 funded and 2000 not funded; the released one counts nowhere.
  v_esc := public.admin_escrow_totals(false);
  if (v_esc ->> 'fundedCount')::int - (v_before ->> 'fundedCount')::int <> 2
     or (v_esc ->> 'fundedMinor')::bigint - (v_before ->> 'fundedMinor')::bigint <> 4000
     or (v_esc ->> 'unfundedCount')::int - (v_before ->> 'unfundedCount')::int <> 1
     or (v_esc ->> 'unfundedMinor')::bigint - (v_before ->> 'unfundedMinor')::bigint <> 2000 then
    raise exception 'FAIL: escrow totals went from % to %', v_before, v_esc;
  end if;
  -- Hiding test data leaves out the "[e2e]" job (3000, funded).
  v_got := public.admin_escrow_totals(true);
  if (v_got ->> 'fundedMinor')::bigint - (v_esc_h ->> 'fundedMinor')::bigint <> 1000
     or (v_got ->> 'unfundedMinor')::bigint - (v_esc_h ->> 'unfundedMinor')::bigint <> 2000 then
    raise exception 'FAIL: escrow totals with test data hidden went from % to %', v_esc_h, v_got;
  end if;

  -- ---- the "Money in wallet" list --------------------------------------------------------------------------------
  -- Largest balance first; the deleted person and the credits-only wallet are left out.
  v_got := public.admin_people_with_money('', v_all, false, 30, 0);
  if (v_got ->> 'total')::int <> 3
     or (select array_agg((x.e ->> 'id')::uuid order by x.i) from jsonb_array_elements(v_got -> 'rows') with ordinality x(e, i))
        <> array[v_worker, v_seed, v_poster] then
    raise exception 'FAIL: money list is %', v_got;
  end if;
  if (v_got -> 'rows' -> 0 ->> 'balance_minor')::bigint <> 900 or (v_got -> 'rows' -> 0 ->> 'clearing_minor')::bigint <> 100
     or v_got -> 'rows' -> 0 ->> 'display_name' <> 'Zzmt under_score' then
    raise exception 'FAIL: first row of the money list is %', v_got -> 'rows' -> 0;
  end if;
  -- A later page, and one past the end, still know the total.
  v_got := public.admin_people_with_money(null, v_all, false, 2, 2);
  if (v_got ->> 'total')::int <> 3 or jsonb_array_length(v_got -> 'rows') <> 1 or (v_got -> 'rows' -> 0 ->> 'id')::uuid <> v_poster then
    raise exception 'FAIL: second page is %', v_got;
  end if;
  v_got := public.admin_people_with_money(null, v_all, false, 30, 90);
  if (v_got ->> 'total')::int <> 3 or jsonb_array_length(v_got -> 'rows') <> 0 then
    raise exception 'FAIL: a page past the end is %', v_got;
  end if;
  -- Hiding test data drops the seed person; a search matches the escaped text only; nobody restricted to means nobody.
  v_got := public.admin_people_with_money('', v_all, true, 30, 0);
  if (v_got ->> 'total')::int <> 2 then raise exception 'FAIL: test data not hidden: %', v_got; end if;
  v_got := public.admin_people_with_money('UNDER\_SCORE', null, false, 30, 0);
  if (v_got ->> 'total')::int <> 1 or (v_got -> 'rows' -> 0 ->> 'id')::uuid <> v_worker then
    raise exception 'FAIL: search found %', v_got;
  end if;
  if (public.admin_people_with_money(null, array[]::uuid[], false, 30, 0) ->> 'total')::int <> 0 then
    raise exception 'FAIL: an empty list of people matched someone';
  end if;
  reset role;

  -- ---- Sales is money-blind: only its own wallet, nobody's payouts, no ledger -------------------------------------
  perform pg_temp.as_user(v_sales);
  set local role authenticated;
  v_got := public.admin_wallet_totals();
  if v_got <> jsonb_build_object('walletBalances', 300, 'clearing', 0, 'credits', 0, 'walletsWithMoney', 1) then
    raise exception 'FAIL: Sales adds up other people''s wallets: %', v_got;
  end if;
  if (public.admin_payout_totals(v_today) ->> 'totalCount')::int <> 0 then raise exception 'FAIL: Sales sees payouts'; end if;
  if public.admin_earned_since(now() - interval '30 days') <> 0 then raise exception 'FAIL: Sales sees the company ledger'; end if;
  v_got := public.admin_people_with_money(null, v_all || array[v_sales], false, 30, 0);
  if (v_got ->> 'total')::int <> 1 or (v_got -> 'rows' -> 0 ->> 'id')::uuid <> v_sales then
    raise exception 'FAIL: Sales sees other people''s money: %', v_got;
  end if;
  reset role;

  -- ---- an ordinary person: only their own -------------------------------------------------------------------------
  perform pg_temp.as_user(v_poster);
  set local role authenticated;
  v_got := public.admin_wallet_totals();
  if v_got <> jsonb_build_object('walletBalances', 500, 'clearing', 0, 'credits', 0, 'walletsWithMoney', 1) then
    raise exception 'FAIL: an ordinary person adds up other wallets: %', v_got;
  end if;
  if (public.admin_payout_totals(v_today) ->> 'totalCount')::int <> 0 then raise exception 'FAIL: another person''s payouts are counted'; end if;
  if public.admin_earned_since(now() - interval '30 days') <> 0 then raise exception 'FAIL: an ordinary person sees the company ledger'; end if;
  v_got := public.admin_people_with_money(null, v_all, false, 30, 0);
  if (v_got ->> 'total')::int <> 1 or (v_got -> 'rows' -> 0 ->> 'id')::uuid <> v_poster then
    raise exception 'FAIL: an ordinary person sees other people''s money: %', v_got;
  end if;
  reset role;

  raise notice 'admin_money_totals: all assertions passed';
end $$;

rollback;
