-- Undo for 376_payee_matches_provider: my_money_mode() as migration 195 made it (payee of any provider).

create or replace function public.my_money_mode()
returns jsonb
language sql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
  select jsonb_build_object(
    'flow', case when private.plan_b_on() then 'plan_b' else 'wallet' end,
    'provider', private.money_provider(),
    'paused', private.money_paused(),
    'payee', (select jsonb_build_object('status', a.status, 'method', a.method, 'hint', a.method_hint, 'note', a.status_note)
                from public.payout_accounts a where a.user_id = auth.uid()));
$$;
revoke all on function public.my_money_mode() from public, anon;
grant execute on function public.my_money_mode() to authenticated;
