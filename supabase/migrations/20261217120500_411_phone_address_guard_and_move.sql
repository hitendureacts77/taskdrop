-- 411: placeholder sign-in addresses belong to phone accounts only, and earlier rows move to the reserved name.
--
-- 1. A placeholder address (410) is made by our server for a phone account, never by another sign-in provider. The
--    database now holds that rule itself, for both forms of the address, whichever way a row arrives:
--      * an identity from any provider other than email or phone may not carry one (new link or later change);
--      * an account may not change its own email to one;
--      * one number has one account: the second form of an address is refused while the first is in use.
--    The "before user created" hook says the same at sign-up, with a plain message.
-- 2. private.move_phone_addresses() moves accounts from the earlier form to the current one. It is run by the deploy
--    AFTER the Edge Functions (scripts/move-phone-addresses.mjs), so a phone sign-in keeps working all through.
--    Running it again changes nothing. Sessions, passwords and ids stay as they are.
--
-- Add-only, safe to run twice.

-- ------------------------------------------------------------------- guards --
create or replace function private.guard_identity_address()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.provider not in ('email', 'phone') and private.is_placeholder_address(new.identity_data ->> 'email') then
    raise exception 'This address cannot be used to sign in' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create or replace function private.guard_user_address()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_forms text[];
begin
  if tg_op = 'UPDATE' and private.is_placeholder_address(new.email_change)
     and new.email_change is distinct from old.email_change then
    raise exception 'This address cannot be used to sign in' using errcode = 'check_violation';
  end if;
  if not private.is_placeholder_address(new.email) then return new; end if;

  v_forms := private.sign_in_address_forms(new.email);
  if tg_op = 'UPDATE' then
    if new.email is not distinct from old.email then return new; end if;
    -- The two changes our own functions make: the same number on its other form, and a deleted account's parked address.
    if not (coalesce(lower(old.email) = any (v_forms), false)
            or split_part(new.email, '@', 1) = 'deleted-' || new.id::text) then
      raise exception 'This address cannot be used to sign in' using errcode = 'check_violation';
    end if;
  end if;

  if exists (select 1 from auth.users u where u.email = any (v_forms) and u.id <> new.id and u.is_sso_user = false) then
    raise exception 'An account with this number already exists' using errcode = 'unique_violation';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_identity_address(), private.guard_user_address() from public, anon, authenticated;

drop trigger if exists guard_identity_address on auth.identities;
create trigger guard_identity_address
  before insert or update on auth.identities
  for each row execute function private.guard_identity_address();

drop trigger if exists guard_user_address on auth.users;
create trigger guard_user_address
  before insert or update of email, email_change on auth.users
  for each row execute function private.guard_user_address();

-- 138 with the address rule first. Security definer now, to read the helper in private.
create or replace function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  u jsonb := event -> 'user';
begin
  if coalesce(u -> 'app_metadata' ->> 'provider', 'email') <> 'email' then
    if private.is_placeholder_address(u ->> 'email') then
      return jsonb_build_object('error', jsonb_build_object(
        'http_code', 403,
        'message', 'This address cannot be used to sign in.'
      ));
    end if;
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
$$;
revoke execute on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;

-- --------------------------------------------------------------------- move --
-- 103, unchanged but for one line: moving a placeholder address changes nothing about the person, so no event.
create or replace function private.evt_auth_user_updated()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_changed text[] := '{}';
begin
  if new.email is distinct from old.email
     and not (private.is_placeholder_address(new.email) and private.is_placeholder_address(old.email)) then
    v_changed := array_append(v_changed, 'email');
  end if;
  if new.phone is distinct from old.phone then v_changed := array_append(v_changed, 'phone'); end if;
  if cardinality(v_changed) = 0 then return new; end if;
  if not exists (select 1 from public.profiles p where p.id = new.id and p.deleted_at is null) then return new; end if;
  if not exists (select 1 from public.age_checks a where a.user_id = new.id and a.passed) then return new; end if;

  perform private.emit_event('user.updated', jsonb_build_object('user_id', new.id, 'changed', to_jsonb(v_changed)));
  return new;
exception when others then return new;
end;
$$;
revoke all on function private.evt_auth_user_updated() from public, anon, authenticated;

/**
 * Move every placeholder address from the earlier form to the current one, in auth.users and auth.identities together.
 * Returns how many rows moved, and how many stayed because the number already has an account on the current form.
 */
create or replace function private.move_phone_addresses()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_users integer;
  v_identities integer;
  v_left integer;
begin
  update auth.users u
     set email = regexp_replace(u.email, '[.]app$', '.invalid')
   where u.email ~ '@(phone|deleted)[.]taskdrop[.]app$'
     and not exists (select 1 from auth.users x where x.email = regexp_replace(u.email, '[.]app$', '.invalid'));
  get diagnostics v_users = row_count;

  -- The email identity follows its account. auth.identities.email is generated from identity_data.
  update auth.identities i
     set identity_data = jsonb_set(i.identity_data, '{email}', to_jsonb(u.email::text))
    from auth.users u
   where u.id = i.user_id
     and i.provider = 'email'
     and i.email ~ '@phone[.]taskdrop[.]app$'
     and u.email ~ '@phone[.]taskdrop[.]invalid$';
  get diagnostics v_identities = row_count;

  select count(*) into v_left from auth.users u where u.email ~ '@(phone|deleted)[.]taskdrop[.]app$';
  return jsonb_build_object('users', v_users, 'identities', v_identities, 'left', v_left);
end;
$$;
revoke all on function private.move_phone_addresses() from public, anon, authenticated;
