-- Undo 313: phone-auth falls back to the GoTrue admin list lookup on its own.
drop function if exists public.phone_account_lookup(text);
