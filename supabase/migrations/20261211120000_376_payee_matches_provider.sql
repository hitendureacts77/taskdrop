-- 376: the worker's "Get paid" line follows the same rule as the poster's Pay button (e2e fix, 9 Dec 2026).
--
-- Bug: my_money_mode() reported any payout_accounts row as the worker's payee, whatever provider it was made for.
-- private.payee_ready() (and plan_b_checkout_terms) only accept a row made for the current money_provider. After a
-- provider switch (staging: simulated -> taskdrop_account, 9 Dec) a worker whose details were saved under the old
-- provider saw "Get paid is set up" and no Set up button, while every poster who hired them saw "Waiting for <name>
-- to add their UPI" with no way to pay: the hire could only expire.
--
-- Fix: the Money screen shows the payee only when it is for the current provider; otherwise it is null, so the
-- worker gets the Set up card and saving the details again makes a row for the current provider. The server's
-- check (payee_ready) is unchanged. Only replaces one read function; no data change.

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
                from public.payout_accounts a
               where a.user_id = auth.uid()
                 and a.provider = private.money_provider()));
$$;
revoke all on function public.my_money_mode() from public, anon;
grant execute on function public.my_money_mode() to authenticated;
