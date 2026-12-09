-- Migration 372: today's shared AI total, for the 70% Sentry warning (security pass 9 Dec 2026).
--
-- The AI caps already live here (migrations 266 and 314): a daily cap per person (ai_user_daily_cap, 10 for the post
-- helper; 20 chat checks per sender), a daily cap per kind (ai_chat_daily_cap 200, brief 3) and one daily total for
-- the whole app (ai_daily_cap, 800), counted in private.day_counts, which no app user can read or write. The
-- database alerts staff at 80% and at 100%. This adds one read so the Edge Functions can tell Sentry at 70%
-- (_shared/aiSpend.ts). Read only: it changes no count and no cap.

create or replace function public.ai_total_today()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
begin
  perform private.assert_service_caller();
  return jsonb_build_object(
    'used', private.day_count('ai_total', private.sms_today(), ''),
    'cap',  private.ai_total_cap());
end;
$$;

revoke all on function public.ai_total_today() from public, anon, authenticated;
grant execute on function public.ai_total_today() to service_role;
