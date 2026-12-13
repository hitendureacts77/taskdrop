-- 401 -- A full admin's account cannot be deleted while they are still an admin (hole H102; 2.14 admin hunt, 12 Dec 2026).
--
-- admin_delete_account (087, own-account guard 124) refused only the caller's own account. admin_set_staff (097)
-- refuses to remove the last full admin, but deleting their account was a way round it: one full admin could delete
-- the others and be the only one left. Now the target must have their admin access removed first (Settings, Team),
-- which goes through admin_set_admin and its own checks. Everything else in the function is as it was.
--
-- Add-only (create or replace) and safe to run twice.

create or replace function public.admin_delete_account(p_user uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_admin    uuid := auth.uid();
  v_claims   jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  v_required boolean;
  v_out      jsonb;
begin
  perform private.require_admin_staff();
  if not private.is_admin() then raise exception 'Admins only'; end if;
  if p_reason is null or btrim(p_reason) = '' then raise exception 'Say why, so the next admin knows'; end if;
  if p_user = v_admin then raise exception 'Delete your own account from the app, after removing your admin role'; end if;
  -- H102: another admin's account goes only after their admin access does.
  if private.has_role(p_user, 'admin') then
    raise exception 'This person is an admin. Remove their admin access first (Settings, Team), then delete the account';
  end if;

  select s.value = 'true'::jsonb into v_required from public.settings s where s.key = 'admin_require_mfa';
  if coalesce(v_required, true) and coalesce(v_claims ->> 'aal', '') <> 'aal2' then
    raise exception 'Verify your authenticator code first (Security page in the admin panel)'
      using errcode = '42501';
  end if;

  v_out := private.delete_account(p_user, v_admin, p_reason);

  insert into public.admin_audit_log (actor, actor_kind, action, target_table, target_id, detail)
  values (v_admin, 'admin', 'account.delete', 'profiles', p_user::text, left(btrim(p_reason), 500));

  return v_out;
end;
$function$;
