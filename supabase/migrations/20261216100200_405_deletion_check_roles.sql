-- 405: what stops an account being deleted is shown only to staff who deal with it (debug ledger L2-5).
--
-- admin_account_deletion_check (087) asked only "is this staff", so Sales and the read-only Viewer could read, for
-- any person, the amounts held or owed that block a deletion. Full admins, Finance and Support keep the full answer.
-- The other roles get the same shape with one plain line, so the admin page still works and shows no amount. They
-- could never delete an account (admin_delete_account needs a full admin).
--
-- admin_live_counters (091) is left as it is on purpose: it returns totals only (people online, open tasks), never a
-- person or an amount, and it is the first thing every role sees on the admin Home.
--
-- Add-only (create or replace, same name, input and output; the grants stay) and safe to run twice. No data change.

CREATE OR REPLACE FUNCTION public.admin_account_deletion_check(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  -- 405: a signed-in staff member's role decides. No signed-in person means the service key or the SQL prompt.
  if auth.uid() is not null and private.staff_role(auth.uid()) not in ('admin', 'finance', 'support') then
    return jsonb_build_array(jsonb_build_object(
      'code', 'STAFF_ROLE',
      'message', 'Only a full admin can delete an account.'));
  end if;
  return private.account_deletion_blockers(p_user, true);
end;
$function$;
