-- 437: no session for an account that holds a Google (or other outside) sign-in on a phone placeholder address.
-- Hole H107, one-tap login plan step S1 (docs/design/one-tap-login/PLAN.md).
--
-- Phone and WhatsApp accounts sign in on a placeholder address built from their number (410):
-- p<number>@phone.taskdrop.invalid today, p<number>@phone.taskdrop.app before 17 Dec. TaskDrop does NOT own
-- taskdrop.app (owner, 19 Dec 2026). Whoever does could make a Google Workspace user p<number>@phone.taskdrop.app.
-- Supabase links a new Google sign-in to an existing account with the same verified email, and the "before user
-- created" hook (138) does not run on a link, so that Google sign-in would open the phone account of that number.
--
-- First layer, already live (411): a trigger on auth.identities refuses any provider other than email or phone
-- carrying a placeholder address, on insert and update, and the accounts moved to the reserved .invalid name.
-- This is the second layer, for anything the first misses (a row from before 411, a trigger switched off for
-- a restore, a later GoTrue change in how links are written): Supabase's "Custom Access Token" hook runs every
-- time a token is issued (sign-in AND every refresh), and refuses it while such an identity is on the account.
--
-- A real Gmail is never refused, so linking a phone account and a Google account on purpose (decision D2) stays
-- possible. Every other token goes out unchanged: the hook adds and removes no claims.
--
-- Turned on in the project's Auth settings, not here (the owner says yes first):
--   hook_custom_access_token_enabled = true
--   hook_custom_access_token_uri     = pg-functions://postgres/public/hook_custom_access_token
--
-- Add-only, safe to run twice.

create or replace function public.hook_custom_access_token(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from auth.identities i
    where i.user_id = (event ->> 'user_id')::uuid
      and i.provider not in ('email', 'phone')
      and (private.is_placeholder_address(i.identity_data ->> 'email')
           or private.is_placeholder_address(i.email))
  ) then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403,
      'message', 'This sign-in cannot be used for TaskDrop. Sign in with WhatsApp instead.'
    ));
  end if;
  return event;
end;
$$;

comment on function public.hook_custom_access_token(jsonb) is
  'Auth hook (custom access token): refuses a token while the account holds an outside sign-in (Google, ...) on a phone placeholder address. Hole H107, migration 437.';

revoke execute on function public.hook_custom_access_token(jsonb) from public, anon, authenticated;
grant execute on function public.hook_custom_access_token(jsonb) to supabase_auth_admin;
