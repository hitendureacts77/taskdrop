-- 313: one indexed lookup for phone-auth (review finding F5).
--
-- phone-auth found the account on a phone-derived email through GoTrue's admin
-- list endpoint with a `filter`, a partial-match scan of auth.users over HTTP,
-- and then asked phone_account_is_admin (migration 078) in a second round trip.
-- This answers both in one call, through the unique index on auth.users.email
-- (users_email_partial_key, where is_sso_user = false). GoTrue stores emails in
-- lower case, and phone addresses are generated in lower case.
--
-- Service role only (the edge function). Returns no row when there is no account.

create or replace function public.phone_account_lookup(p_email text)
returns table (id uuid, email_confirmed_at timestamptz, is_admin boolean)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select u.id,
         u.email_confirmed_at,
         exists (select 1 from public.user_roles r where r.user_id = u.id and r.role = 'admin')
    from auth.users u
   where u.email = lower(p_email)
     and u.is_sso_user = false
   limit 1;
$$;

revoke all on function public.phone_account_lookup(text) from public, anon, authenticated;
grant execute on function public.phone_account_lookup(text) to service_role;
