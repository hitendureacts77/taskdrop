-- Every function has a fixed search_path (migration 264, debug round 9, B182).
--
-- private.money_ledger_append_only and private.chat_grace had none; the security advisor warned
-- `function_search_path_mutable`. This checks both now have one, still do their job, and that no other
-- function in public or private (outside extensions) is missing one, the same rule the advisor uses.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/fix_search_path.test.sql

begin;

do $$
declare
  v_missing text;
begin
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'private' and p.proname = 'money_ledger_append_only'
                    and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')) then
    raise exception 'FAIL: private.money_ledger_append_only has no fixed search_path';
  end if;
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'private' and p.proname = 'chat_grace'
                    and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')) then
    raise exception 'FAIL: private.chat_grace has no fixed search_path';
  end if;

  -- Still the same answers.
  if private.chat_grace() <> interval '48 hours' then
    raise exception 'FAIL: chat_grace is %, expected 48 hours', private.chat_grace();
  end if;

  -- No other function in public or private is left without one (extension functions are not ours).
  select string_agg(n.nspname || '.' || p.proname, ', ' order by n.nspname, p.proname) into v_missing
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private')
     and p.prokind in ('f', 'p')
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c where c like 'search_path=%');
  if v_missing is not null then
    raise exception 'FAIL: functions without a fixed search_path: %', v_missing;
  end if;
end $$;

-- The money ledger stays append-only with the new search_path: an update of a row is still refused
-- (the trigger fires per row, so this runs only when the database has a ledger row).
do $$
begin
  if exists (select 1 from public.money_ledger) then
    begin
      update public.money_ledger set amount_minor = amount_minor
       where id = (select id from public.money_ledger limit 1);
      raise exception 'FAIL: money_ledger accepted an update';
    exception when raise_exception then
      if sqlerrm not like '%append-only%' then raise; end if;
    end;
  end if;
end $$;

select 'fix_search_path: all checks passed' as result;

rollback;
