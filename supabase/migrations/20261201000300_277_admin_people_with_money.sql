-- 277: the admin's "Money in wallet" people list, one page at a time from the database (full app review, E10).
--
-- The list used to read every wallet holding money, then every one of those profiles, then sort and cut the page in
-- JavaScript. This answers one page and the total in one round trip, with the same rules: a wallet with a balance or
-- money clearing (credits alone do not count), deleted accounts left out, largest balance first, then by id.
--
-- For staff only: anyone else is refused, signed-out callers cannot run it at all. Runs with the CALLER's rights
-- (security invoker), so the row rules still decide which wallets and people it sees, exactly as for the reads it
-- replaces (a Sales login stays money-blind, migration 099: only its own). It changes nothing.
--
-- Additive only: one new function.

-- p_search: already escaped for ILIKE by the caller ('' or null for none); matched against name and username.
-- p_restrict: only these people (a tag, the suspended); null for everyone.
-- p_hide_test: leave out the staging test data (fake seed ids fa4e0001-*, names starting "e2e").
create or replace function public.admin_people_with_money(
  p_search    text    default null,
  p_restrict  uuid[]  default null,
  p_hide_test boolean default false,
  p_limit     integer default 30,
  p_offset    integer default 0
)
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
  return (
  with matched as materialized (
    select p.id, p.display_name, p.username, p.loc_label, p.created_at, p.last_seen_at, p.live_until,
           p.worker_onboarded_at, p.worker_rating_avg, p.worker_rating_count, p.poster_rating_avg,
           p.poster_rating_count, p.deleted_at, w.balance_minor, w.clearing_minor
      from public.wallets w
      join public.profiles p on p.id = w.user_id
     where (w.balance_minor > 0 or w.clearing_minor > 0)
       and p.deleted_at is null
       and (p_restrict is null or w.user_id = any (p_restrict))
       and (coalesce(p_search, '') = ''
            or p.display_name ilike '%' || p_search || '%'
            or p.username ilike '%' || p_search || '%')
       and (not coalesce(p_hide_test, false)
            or ((p.id < 'fa4e0001-0000-0000-0000-000000000000'::uuid or p.id > 'fa4e0001-ffff-ffff-ffff-ffffffffffff'::uuid)
                and p.display_name not ilike 'e2e%'))
  ),
  page as (
    select * from matched
     order by balance_minor desc, id
     limit least(greatest(coalesce(p_limit, 30), 0), 1000)
    offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
           'total', (select count(*) from matched),
           'rows', coalesce((select jsonb_agg(to_jsonb(page) order by page.balance_minor desc, page.id) from page), '[]'::jsonb)));
end;
$$;

revoke all on function public.admin_people_with_money(text, uuid[], boolean, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_people_with_money(text, uuid[], boolean, integer, integer) to authenticated, service_role;
