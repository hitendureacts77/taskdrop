-- 424: a RazorpayX fund account is kept only for the payout details it was made for.
--
-- Making one takes an outside call, and the worker may save new details meanwhile. The new function is told the details
-- the fund account was made for and compares them with the row it updates, in one statement: the same details keep the
-- id, other details keep none, so the next payout makes a fund account for the new ones (as plan_b_save_destination
-- already does, migration 341). The contact is the person and is always kept. The old three-argument function stays
-- until nothing calls it.
--
-- Undo: supabase/undo/424_fund_account_matches.down.sql.

create or replace function public.plan_b_save_razorpayx_ids(
  p_user uuid, p_contact_id text, p_fund_account_id text,
  p_method text, p_upi text, p_account_number text, p_ifsc text
)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  perform private.assert_service();
  update private.payout_destinations d
     set razorpayx_contact_id = coalesce(p_contact_id, d.razorpayx_contact_id),
         razorpayx_fund_account_id = case
           when d.method is not distinct from p_method and d.upi is not distinct from p_upi
             and d.account_number is not distinct from p_account_number and d.ifsc is not distinct from p_ifsc
           then coalesce(p_fund_account_id, d.razorpayx_fund_account_id) else d.razorpayx_fund_account_id end,
         updated_at = now()
   where d.user_id = p_user;
end;
$$;
revoke all on function public.plan_b_save_razorpayx_ids(uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.plan_b_save_razorpayx_ids(uuid, text, text, text, text, text, text) to service_role;
