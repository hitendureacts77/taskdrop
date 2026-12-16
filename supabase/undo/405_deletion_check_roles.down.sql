-- Undo for 405_deletion_check_roles: every staff role gets the full answer again (087).

CREATE OR REPLACE FUNCTION public.admin_account_deletion_check(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  return private.account_deletion_blockers(p_user, true);
end;
$function$;
