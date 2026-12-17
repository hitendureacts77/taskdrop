-- 414: two checks read only what is proved.
--
-- 1. The under-18 lock uses the email and number a person has proved, not what their profile data says.
-- 2. The staff rule for "their own row" reads the row before a change as well as after it.

create or replace function private.age_user_hashes(p_user uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select private.age_proved_hashes(p_user);
$$;

CREATE OR REPLACE FUNCTION private.require_staff_permission()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor  uuid := auth.uid();
  v_claims jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  v_area   text := tg_argv[0];
  v_row    jsonb := to_jsonb(coalesce(new, old));
  v_old    jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  v_role   text;
  v_mfa    boolean;
  -- Their own row: on a change, before it as well as after it (414).
  v_own    boolean;
begin
  if v_actor is null or coalesce(v_claims ->> 'role', '') = 'service_role' then
    return coalesce(new, old);
  end if;
  v_role := private.staff_role(v_actor);
  if v_role is null then
    return coalesce(new, old); -- not an admin: RLS and the RPCs decide, as before
  end if;

  v_own := coalesce((v_row ->> 'user_id')::uuid = v_actor, false)
           and (tg_op <> 'UPDATE' or coalesce((v_old ->> 'user_id')::uuid = v_actor, false));

  -- An admin is also a person, acting on their own account.
  if tg_table_name = 'payouts' and v_own
     and (tg_op = 'INSERT'
          or (tg_op = 'UPDATE' and v_row ->> 'status' = 'cancelled' and v_old ->> 'status' = 'requested')) then
    return coalesce(new, old);
  end if;
  if tg_table_name in ('wallet_adjustments', 'support_tickets', 'account_deletions')
     and v_own then
    return coalesce(new, old);
  end if;
  if tg_table_name = 'user_roles' and v_own and v_row ->> 'role' <> 'admin'
     and (tg_op <> 'UPDATE' or v_old ->> 'role' <> 'admin') then
    return coalesce(new, old); -- becoming a poster or worker
  end if;
  if tg_table_name = 'support_messages' and not coalesce((v_row ->> 'from_staff')::boolean, false)
     and (tg_op <> 'UPDATE' or not coalesce((v_old ->> 'from_staff')::boolean, false)) then
    return coalesce(new, old); -- writing on their own help request
  end if;
  -- Anyone on staff may switch their own alerts on or off (their role stays
  -- what it is; admin_set_staff upserts, so this can arrive as an INSERT).
  if tg_table_name = 'admin_staff' and tg_op <> 'DELETE' and v_own
     and v_row ->> 'staff_role' = v_role then
    return new;
  end if;

  if not private.staff_can(v_actor, v_area) then
    raise exception 'Your staff role (%) can''t do this. Ask a full admin.', v_role
      using errcode = '42501';
  end if;

  -- Changing someone's staff role is a change of power: it needs the
  -- authenticator code too, like granting admin (migration 080).
  if tg_table_name = 'admin_staff' then
    select s.value = 'true'::jsonb into v_mfa from public.settings s where s.key = 'admin_require_mfa';
    if coalesce(v_mfa, true) and coalesce(v_claims ->> 'aal', '') <> 'aal2' then
      raise exception 'Verify your authenticator code first (Security page in the admin panel)'
        using errcode = '42501';
    end if;
  end if;
  return coalesce(new, old);
end;
$function$
;

CREATE OR REPLACE FUNCTION private.require_admin_mfa()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor    uuid := auth.uid();
  v_claims   jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  v_row      jsonb := to_jsonb(coalesce(new, old));
  v_old      jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  v_required boolean;
begin
  if v_actor is null or coalesce(v_claims ->> 'role', '') = 'service_role' then
    return coalesce(new, old);
  end if;
  if not coalesce(private.has_role(v_actor, 'admin'), false) then
    return coalesce(new, old);
  end if;

  -- An admin is also a person: their own withdrawal request, or cancelling it.
  if tg_table_name = 'payouts' and (v_row ->> 'user_id')::uuid = v_actor
     and (tg_op = 'INSERT'
          or (tg_op = 'UPDATE' and (v_old ->> 'user_id')::uuid = v_actor and v_row ->> 'status' = 'cancelled' and v_old ->> 'status' = 'requested')) then
    return coalesce(new, old);
  end if;

  -- Switching the requirement on never needs a code.
  if tg_table_name = 'settings' and tg_op <> 'DELETE'
     and v_row ->> 'key' = 'admin_require_mfa' and v_row -> 'value' = 'true'::jsonb then
    return new;
  end if;

  select s.value = 'true'::jsonb into v_required from public.settings s where s.key = 'admin_require_mfa';
  if coalesce(v_required, true) and coalesce(v_claims ->> 'aal', '') <> 'aal2' then
    raise exception 'Verify your authenticator code first (Security page in the admin panel)'
      using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$function$
;
