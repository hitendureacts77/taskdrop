-- Undo 411 (placeholder address rule and move): rows back to the earlier form, then the guards and the move removed and
-- the two functions as they were (138, 103). Run by a person, in one transaction, only in an emergency, BEFORE undo 410
-- and only together with the earlier phone-auth function.
begin;

update auth.users u
   set email = regexp_replace(u.email, '[.]invalid$', '.app')
 where u.email ~ '@(phone|deleted)[.]taskdrop[.]invalid$';
update auth.identities i
   set identity_data = jsonb_set(i.identity_data, '{email}', to_jsonb(u.email::text))
  from auth.users u
 where u.id = i.user_id and i.provider = 'email' and i.email ~ '@phone[.]taskdrop[.]invalid$';

drop trigger if exists guard_identity_address on auth.identities;
drop trigger if exists guard_user_address on auth.users;
drop function if exists private.guard_identity_address();
drop function if exists private.guard_user_address();
drop function if exists private.move_phone_addresses();

CREATE OR REPLACE FUNCTION public.hook_before_user_created(event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  u jsonb := event -> 'user';
begin
  if coalesce(u -> 'app_metadata' ->> 'provider', 'email') <> 'email' then
    return '{}'::jsonb;
  end if;
  if nullif(u ->> 'email_confirmed_at', '') is not null then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'Create your account in the TaskDrop app.'
  ));
end;
$function$
;

CREATE OR REPLACE FUNCTION private.evt_auth_user_updated()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  v_changed text[] := '{}';
begin
  if new.email is distinct from old.email then v_changed := array_append(v_changed, 'email'); end if;
  if new.phone is distinct from old.phone then v_changed := array_append(v_changed, 'phone'); end if;
  if cardinality(v_changed) = 0 then return new; end if;
  if not exists (select 1 from public.profiles p where p.id = new.id and p.deleted_at is null) then return new; end if;
  if not exists (select 1 from public.age_checks a where a.user_id = new.id and a.passed) then return new; end if;

  perform private.emit_event('user.updated', jsonb_build_object('user_id', new.id, 'changed', to_jsonb(v_changed)));
  return new;
exception when others then return new;
end;
$function$
;

commit;
