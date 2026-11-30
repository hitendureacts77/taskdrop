-- 271: find a person by phone number or email (full app review 30 Nov 2026, E1).
--
-- A customer rings or writes in with only a number or an address. This answers "whose account is that?" for staff.
--   * Who: only the Admin and Support staff roles, the two that may see full contacts (the admin's rule, hunt H33).
--     Finance, Sales, Viewer, customers, the signed-out role and the service key are refused.
--   * What: an exact match only (no part of a number, no wildcard), on the sign-in tables' indexed columns. It returns
--     the account's id, name, username and whether it is deleted. It never returns a phone number or an email.
--   * Record: every lookup is written to the audit log inside this function, so a direct call is recorded too. The
--     typed number or address is NOT stored, only "phone" or "email" and what was found.
--   * Limit: 20 lookups a minute for each staff member.
--
-- Phone sign-ups have no Auth phone: their sign-in address is p<10 digits>@phone.taskdrop.app (phone-auth).
-- Only adds.

create or replace function public.admin_find_person_by_contact(p_contact text)
returns table (user_id uuid, display_name text, username text, deleted boolean)
language plpgsql
volatile
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_raw    text := btrim(coalesce(p_contact, ''));
  v_kind   text;
  v_email  text;
  v_digits text;
  v_local  text;
  v_phones text[];
  v_ids    uuid[];
  v_id     uuid;
begin
  if auth.uid() is null or not private.is_admin() then raise exception 'Admins only'; end if;
  if coalesce(private.staff_role(auth.uid()), '') not in ('admin', 'support') then
    raise exception 'Only Admin and Support can find a person by phone or email' using errcode = '42501';
  end if;
  if char_length(v_raw) > 254 then raise exception 'That is too long to be a phone number or an email'; end if;

  if position('@' in v_raw) > 0 then
    v_kind := 'email';
    v_email := lower(v_raw);
    if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'Type the whole email address'; end if;
  else
    v_kind := 'phone';
    v_digits := regexp_replace(v_raw, '[^0-9]', '', 'g');
    if v_raw !~ '^\+?[0-9 ().-]+$' or char_length(v_digits) not between 10 and 15 then
      raise exception 'Type the whole phone number (10 digits or more)';
    end if;
    -- The Indian ways of writing one mobile number: 98450 12345, 098450 12345, +91 98450 12345.
    v_local := case
      when char_length(v_digits) = 10 then v_digits
      when char_length(v_digits) = 11 and left(v_digits, 1) = '0' then right(v_digits, 10)
      when char_length(v_digits) = 12 and left(v_digits, 2) = '91' then right(v_digits, 10)
    end;
    v_phones := array[v_digits];
    if v_local is not null then v_phones := v_phones || ('91' || v_local) || v_local; end if;
  end if;

  if not public.api_rate_hit(auth.uid(), 'admin-find-contact', 20, 60) then
    raise exception 'You are going too fast. Please wait a moment and try again.';
  end if;

  -- Each branch uses a unique index of auth.users (email where not SSO; phone).
  if v_kind = 'email' then
    select array_agg(x.id) into v_ids
      from (select u.id from auth.users u where u.email = v_email and u.is_sso_user = false limit 5) x;
  else
    select array_agg(x.id) into v_ids
      from (
        select u.id from auth.users u where u.phone = any (v_phones)
        union
        select u.id from auth.users u
         where v_local is not null and u.email = 'p' || v_local || '@phone.taskdrop.app' and u.is_sso_user = false
        limit 5
      ) x;
  end if;

  select array_agg(p.id order by p.id) into v_ids from public.profiles p where p.id = any (coalesce(v_ids, '{}'::uuid[]));

  if v_ids is null then
    perform public.admin_log_event('people.find_by_contact', null, format('Looked up a person by %s: no match', v_kind));
    return;
  end if;
  foreach v_id in array v_ids loop
    perform public.admin_log_event('people.find_by_contact', 'user:' || v_id, format('Looked up a person by %s: found', v_kind));
  end loop;

  return query
    select p.id, p.display_name::text, p.username::text, p.deleted_at is not null
      from public.profiles p
     where p.id = any (v_ids)
     order by (p.deleted_at is not null), p.id;
end;
$fn$;
revoke all on function public.admin_find_person_by_contact(text) from public, anon, service_role;
grant execute on function public.admin_find_person_by_contact(text) to authenticated;

comment on function public.admin_find_person_by_contact(text) is
  'E1 (271): exact lookup of a person by phone or email for the Admin and Support staff roles; audited, rate limited.';
