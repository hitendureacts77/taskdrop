-- 419: a worker is told every time the UPI ID or bank account their money goes to changes.
--
-- plan_b_save_destination (from 341) compares the old and new destination and sends the notice, which the bell shows
-- and every signed-in phone gets as a push (payee_status cannot be switched off). plan_b_save_payee (from 333) keeps
-- its own notice for payment companies that hold the details themselves.
-- Forward-only, safe to run twice, no data change. supabase/tests/payout_change_notice_419.test.sql.

create or replace function public.plan_b_save_destination(p_user uuid, p_method text, p_upi text, p_account_number text,
                                                          p_ifsc text, p_name text)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_old private.payout_destinations; -- 419
begin
  perform private.assert_service();
  if p_method not in ('upi', 'bank') then raise exception 'method is upi or bank'; end if;
  select * into v_old from private.payout_destinations where user_id = p_user for update; -- 419
  insert into private.payout_destinations as d (user_id, method, upi, account_number, ifsc, holder_name, updated_at)
  values (p_user, p_method,
          case when p_method = 'upi' then lower(trim(p_upi)) end,
          case when p_method = 'bank' then p_account_number end,
          case when p_method = 'bank' then upper(p_ifsc) end,
          trim(p_name), now())
  on conflict (user_id) do update
     set method = excluded.method, upi = excluded.upi, account_number = excluded.account_number,
         ifsc = excluded.ifsc, holder_name = excluded.holder_name,
         -- New details need a new RazorpayX fund account; the contact (the person) stays.
         razorpayx_fund_account_id = case
           when d.method is distinct from excluded.method or d.upi is distinct from excluded.upi
             or d.account_number is distinct from excluded.account_number or d.ifsc is distinct from excluded.ifsc
           then null else d.razorpayx_fund_account_id end,
         updated_at = now();
  -- 419: compared here, where the whole destination is known. The hint on the payee row is only a part of it.
  if v_old.user_id is not null and exists (
       select 1 from private.payout_destinations d
        where d.user_id = p_user
          and (d.method, d.upi, d.account_number, d.ifsc) is distinct from (v_old.method, v_old.upi, v_old.account_number, v_old.ifsc)) then
    perform private.notify(p_user, 'payee_status', 'Your UPI or bank details were changed',
      'Money we have not sent yet will go to '
        || case when p_method = 'upi' then 'UPI ••••' || substr(trim(p_upi), strpos(trim(p_upi), '@'))
                else 'Bank ••' || right(p_account_number, 4) end
        || '. If you did not do this, contact TaskDrop support now.');
  end if;
end;
$$;
revoke all on function public.plan_b_save_destination(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.plan_b_save_destination(uuid, text, text, text, text, text) to service_role;

create or replace function public.plan_b_save_payee(p_user uuid, p_provider text, p_account_id text,
                                                    p_status text, p_method text, p_hint text, p_note text default null)
returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_old      text;
  v_old_acc  text;
  v_old_hint text;
  v_ready    boolean;
begin
  perform private.assert_service();
  select a.status, a.provider_account_id, a.method_hint into v_old, v_old_acc, v_old_hint
    from public.payout_accounts a where a.user_id = p_user for update;
  v_ready := private.payee_ready(p_user);
  insert into public.payout_accounts as a (user_id, provider, provider_account_id, status, method, method_hint, status_note)
  values (p_user, p_provider, p_account_id, p_status, p_method, left(p_hint, 24), left(p_note, 200))
  on conflict (user_id) do update
    set provider = excluded.provider, provider_account_id = excluded.provider_account_id,
        status = excluded.status, method = coalesce(excluded.method, a.method),
        method_hint = coalesce(excluded.method_hint, a.method_hint),
        status_note = excluded.status_note, updated_at = now();
  -- 419: for TaskDrop's own account, plan_b_save_destination has already told it.
  -- 333: working details were replaced. The owner of the account always hears it, in case it was someone else.
  if v_old = 'active'
     and (v_old_acc is distinct from p_account_id or (p_hint is not null and v_old_hint is distinct from left(p_hint, 24)
               and p_provider <> 'taskdrop_account')) then
    perform private.notify(p_user, 'payee_status', 'Your UPI or bank details were changed',
      'Money for new tasks will go to ' || coalesce(nullif(left(p_hint, 24), ''), 'the new details')
        || '. If you did not do this, contact TaskDrop support now.');
  end if;
  -- 333: ready later than the first set-up (it was being checked, not accepted or paused): tell the worker.
  if p_status = 'active' and v_old is not null and v_old <> 'active' then
    perform private.payee_status_told(p_user, p_status);
  end if;
  -- 282: posters waiting to pay this worker can pay now (333: not again when they already could).
  if p_status = 'active' and not v_ready then
    perform private.plan_b_tell_waiting_posters(p_user);
  end if;
end;
$$;
revoke all on function public.plan_b_save_payee(uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.plan_b_save_payee(uuid, text, text, text, text, text, text) to service_role;
