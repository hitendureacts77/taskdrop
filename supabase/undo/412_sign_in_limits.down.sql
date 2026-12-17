-- Undo 412 (sign-in limits). Put the earlier phone-auth and password-auth back first: the current ones call these.
begin;
drop function if exists public.take_password_attempt(text, text);
drop function if exists public.settle_password_attempt(bigint, text);
drop function if exists public.take_code_guess(text, text, integer);
alter table public.auth_codes drop column if exists asked_from, drop column if exists other_attempts;
commit;
