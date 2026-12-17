-- 410: one place in the database for the sign-in address of a phone account.
--
-- A phone account has no email of its own, so it signs in on a placeholder address built from its number
-- (phone-auth). From now on that address is on the reserved name phone.taskdrop.invalid (RFC 2606): an internal name,
-- never a real email. Earlier accounts used phone.taskdrop.app.
--
-- Until now several functions each spelled the address out. They now share the helpers below, which read BOTH forms,
-- so the order of a deploy (database, then Edge Functions, then the rest) does not matter:
--   * an account is found by its number whichever form it is on;
--   * the under-18 lock (308) and its support fixes (335, 350) match in both forms, so a lock written on one form
--     still holds on the other;
--   * a deleted account's parked address is on the reserved name too.
-- The rows themselves are moved by private.move_phone_addresses() (411).
--
-- Each function below is its live definition with only the address lines changed. Add-only, safe to run twice.

-- ----------------------------------------------------------------- helpers --
/** The sign-in address of a phone account, from its 10 digits. Matches _shared/phoneAddress.ts. */
create or replace function private.phone_sign_in_address(p_digits text)
returns text
language sql
immutable
set search_path = ''
as $$ select 'p' || p_digits || '@phone.taskdrop.invalid' $$;

/** Every form of an address an account may sit on: the current and the earlier one for a phone address, else itself. */
create or replace function private.sign_in_address_forms(p_email text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case
    when e.v ~ '^[^@]+@phone[.]taskdrop[.](app|invalid)$'
      then array[split_part(e.v, '@', 1) || '@phone.taskdrop.invalid', split_part(e.v, '@', 1) || '@phone.taskdrop.app']
    else array[e.v]
  end
  from (select lower(btrim(p_email)) as v) e
$$;

/** The 10 digits inside a phone account's sign-in address, in either form; null for any other address. */
create or replace function private.phone_of_sign_in_address(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$ select substring(lower(btrim(p_email)) from '^p([0-9]{10})@phone[.]taskdrop[.](?:app|invalid)$') $$;

/** Is this one of our placeholder addresses (phone or deleted account, either form) and not a person's own email? */
create or replace function private.is_placeholder_address(p_email text)
returns boolean
language sql
immutable
set search_path = ''
as $$ select coalesce(lower(btrim(p_email)) ~ '@([a-z0-9-]+[.])*taskdrop[.](app|invalid)$', false) $$;

revoke all on function private.phone_sign_in_address(text), private.sign_in_address_forms(text),
  private.phone_of_sign_in_address(text), private.is_placeholder_address(text) from public, anon, authenticated;

-- ------------------------------------------------------- phone-auth lookups --
/**
 * The account of a phone number: its id, the address it signs in with today, whether that is confirmed, and whether it
 * is staff. A confirmed account comes first, then the current form. Service role only (phone-auth).
 */
create or replace function public.phone_account_find(p_phone text)
returns table (id uuid, email text, email_confirmed_at timestamptz, is_admin boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.email::text, u.email_confirmed_at,
         exists (select 1 from public.user_roles r where r.user_id = u.id and r.role = 'admin')
    from auth.users u
   where p_phone ~ '^[0-9]{10}$'
     and u.email = any (private.sign_in_address_forms(private.phone_sign_in_address(p_phone)))
     and u.is_sso_user = false
   order by u.email_confirmed_at is null, u.email <> private.phone_sign_in_address(p_phone)
   limit 1;
$$;
revoke all on function public.phone_account_find(text) from public, anon, authenticated;
grant execute on function public.phone_account_find(text) to service_role;

-- The two lookups by address (078, 313) stay for a phone-auth deployed before this one.
create or replace function public.phone_account_lookup(p_email text)
returns table (id uuid, email_confirmed_at timestamptz, is_admin boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id,
         u.email_confirmed_at,
         exists (select 1 from public.user_roles r where r.user_id = u.id and r.role = 'admin')
    from auth.users u
   where u.email = any (private.sign_in_address_forms(p_email))
     and u.is_sso_user = false
   order by u.email_confirmed_at is null, u.email <> lower(p_email)
   limit 1;
$$;
revoke all on function public.phone_account_lookup(text) from public, anon, authenticated;
grant execute on function public.phone_account_lookup(text) to service_role;

create or replace function public.phone_account_is_admin(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from auth.users u
      join public.user_roles r on r.user_id = u.id and r.role = 'admin'
     where lower(u.email) = any (private.sign_in_address_forms(p_email))
  );
$$;
revoke all on function public.phone_account_is_admin(text) from public, anon, authenticated;
grant execute on function public.phone_account_is_admin(text) to service_role;

-- --------------------------------------- functions that spelled the address --
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into public.profiles (id, display_name)
    values (
      new.id,
      left(coalesce(
        nullif(btrim(new.raw_user_meta_data->>'display_name'), ''),
        nullif(btrim(new.raw_user_meta_data->>'full_name'), ''),
        nullif(btrim(new.raw_user_meta_data->>'name'), ''),
        case
          when new.email ilike '%@privaterelay.appleid.com' then null
          when private.is_placeholder_address(new.email) then null
          else nullif(split_part(new.email, '@', 1), '')
        end,
        'New user'
      ), 80)
    );
  insert into public.wallets (user_id) values (new.id);
  insert into public.user_roles (user_id, role) values (new.id, 'poster'), (new.id, 'worker');
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.task_contact_phone(p_task_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_me    uuid := auth.uid();
  v_task  public.tasks;
  v_other uuid;
  v_email text;
begin
  if v_me is null then
    raise exception 'Sign in first';
  end if;

  select * into v_task from public.tasks where id = p_task_id;
  if not found then
    raise exception 'Task not found';
  end if;

  if v_task.status not in ('TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED',
                           'COMPLETED', 'AUTO_COMPLETED', 'DISPUTED') then
    raise exception 'Contact details unlock when the work starts';
  end if;

  if v_task.poster_id = v_me then
    select a.worker_id into v_other
      from public.assignments a
     where a.task_id = p_task_id
       and a.status in ('assigned', 'started', 'released')
     order by a.created_at desc
     limit 1;
  elsif exists (
    select 1 from public.assignments a
     where a.task_id = p_task_id
       and a.worker_id = v_me
       and a.status in ('assigned', 'started', 'released')
  ) then
    v_other := v_task.poster_id;
  else
    raise exception 'This is not your task';
  end if;

  if v_other is null then
    return null;
  end if;

  -- A block stops contact (B61).
  if private.blocked_between(v_me, v_other) then
    return null;
  end if;

  select u.email into v_email from auth.users u where u.id = v_other;
  -- Null for an account that does not sign in by phone.
  return '+91' || private.phone_of_sign_in_address(v_email);
end;
$function$
;

CREATE OR REPLACE FUNCTION private.age_subject_hashes(p_email text, p_phone text)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_key    bytea := (select k.key from private.age_refusal_key k where k.id);
  v_email  text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_digits text := right(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), 10);
  v_out    text[] := '{}';
begin
  if v_key is null then raise exception 'age refusal key missing'; end if;
  if v_email is not null then
    -- A phone address counts in each of its forms (410).
    select v_out || array_agg(encode(extensions.hmac(convert_to('email:' || f, 'UTF8'), v_key, 'sha256'), 'hex')) into v_out
      from unnest(private.sign_in_address_forms(v_email)) f;
  end if;
  if length(v_digits) = 10 then
    v_out := v_out || encode(extensions.hmac(convert_to('phone:' || v_digits, 'UTF8'), v_key, 'sha256'), 'hex');
    -- A phone account signs in as this address (phone-auth), so the number alone finds it too.
    select v_out || array_agg(encode(extensions.hmac(convert_to('email:' || f, 'UTF8'), v_key, 'sha256'), 'hex')) into v_out
      from unnest(private.sign_in_address_forms(private.phone_sign_in_address(v_digits))) f;
  end if;
  return v_out;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.age_proved_hashes(p_user uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (select private.age_subject_hashes(
              case when u.email_confirmed_at is not null then u.email end,
              case when u.phone_confirmed_at is not null and u.phone <> '' then u.phone
                   -- A phone account's number is in its sign-in address (phone-auth).
                   when u.email_confirmed_at is not null then private.phone_of_sign_in_address(u.email) end)
       from auth.users u where u.id = p_user),
    '{}');
$function$
;

CREATE OR REPLACE FUNCTION public.admin_find_person_by_contact(p_contact text)
 RETURNS TABLE(user_id uuid, display_name text, username text, deleted boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
      from (select u.id from auth.users u where u.email = any (private.sign_in_address_forms(v_email)) and u.is_sso_user = false limit 5) x;
  else
    select array_agg(x.id) into v_ids
      from (
        select u.id from auth.users u where u.phone = any (v_phones)
        union
        select u.id from auth.users u
         where v_local is not null and u.email = any (private.sign_in_address_forms(private.phone_sign_in_address(v_local))) and u.is_sso_user = false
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
$function$
;

CREATE OR REPLACE FUNCTION public.admin_fix_birth_date(p_birth_date date, p_reason text, p_user uuid DEFAULT NULL::uuid, p_phone text DEFAULT NULL::text, p_email text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_me     uuid := auth.uid();
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
  v_reason text := left(btrim(coalesce(p_reason, '')), 400);
  v_email  text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_digits text := nullif(right(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), 10), '');
  v_user   uuid := p_user;
  v_hashes text[];
  v_susp   public.user_suspensions;
  v_out    text;
begin
  perform private.require_age_staff();
  if v_reason = '' then raise exception 'Say how you checked their age'; end if;
  if p_birth_date is null or p_birth_date > v_today or p_birth_date < date '1900-01-01' then
    raise exception 'Enter a real date of birth';
  end if;
  if extract(year from age(v_today, p_birth_date)) < 18 then
    raise exception 'That date is under 18, so they stay locked out';
  end if;
  if v_digits is not null and length(v_digits) <> 10 then raise exception 'Enter the whole 10-digit number'; end if;
  if v_user is null and v_digits is null and v_email is null then
    raise exception 'Give the account, the phone number or the email';
  end if;

  if v_user is null then
    begin
      select u.id into strict v_user
        from auth.users u
       where (v_email is not null and u.email_confirmed_at is not null and lower(u.email) = any (private.sign_in_address_forms(v_email)))
          or (v_digits is not null and u.email_confirmed_at is not null and u.email = any (private.sign_in_address_forms(private.phone_sign_in_address(v_digits))))
          or (v_digits is not null and u.phone_confirmed_at is not null and u.phone in (v_digits, '91' || v_digits, '+91' || v_digits));
    exception
      when no_data_found then v_user := null;
      when too_many_rows then raise exception 'More than one account uses that. Open the right person and fix it there.';
    end;
  elsif not exists (select 1 from auth.users where id = v_user) then
    raise exception 'That account does not exist';
  end if;

  if v_user is not null then
    if exists (select 1 from public.profiles where id = v_user and deleted_at is not null) then
      raise exception 'That account is deleted, so it stays closed';
    end if;
    perform private.pass_age_check(v_user, p_birth_date, v_me);
    select * into v_susp from public.user_suspensions where user_id = v_user and lifted_at is null for update;
    if not found then
      v_out := 'account';
    elsif v_susp.suspended_by is null and v_susp.reason like 'Under the minimum age%' then
      update public.user_suspensions
         set lifted_at = now(), lifted_by = v_me, lift_note = 'Birth date corrected by support'
       where id = v_susp.id;
      update auth.users set banned_until = null where id = v_user;
      perform private.notify(v_user, 'announcement', 'Your account is active again',
        'We corrected your date of birth. You can use TaskDrop as normal.', null);
      v_out := 'account';
    else
      v_out := 'still_suspended';
    end if;
  else
    v_hashes := private.age_subject_hashes(v_email, v_digits);
    delete from private.age_fixes where expires_at < now();
    insert into private.age_fixes (subject_hash, birth_date, fixed_by)
    select distinct h, p_birth_date, v_me from unnest(v_hashes) as h
    on conflict (subject_hash) do update
      set birth_date = excluded.birth_date, fixed_by = excluded.fixed_by, expires_at = excluded.expires_at;
    update private.age_refusals
       set cleared_at = now(), cleared_by = v_me
     where subject_hash = any (v_hashes) and cleared_at is null;
    v_out := 'next_sign_in';
  end if;

  insert into public.admin_audit_log (actor, actor_kind, action, target_table, target_id, detail)
  values (v_me, 'admin', 'people.fix_birth_date', 'event', coalesce(v_user::text, 'no account yet'), v_reason);
  return v_out;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.delete_account(p_user uuid, p_by uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_me       uuid := p_user;
  v_blockers jsonb;
  v_keeps    boolean;
  v_files    jsonb;
begin
  if v_me is null then raise exception 'No account given'; end if;
  if not exists (select 1 from public.profiles where id = v_me) then
    raise exception 'That account does not exist';
  end if;
  if exists (select 1 from public.profiles where id = v_me and deleted_at is not null) then
    raise exception 'This account is already deleted';
  end if;

  -- Hold the wallet and the account's tasks still while deciding, so money
  -- cannot arrive or a task cannot move between the check and the scrub.
  perform 1 from public.wallets where user_id = v_me for update;
  perform 1 from public.tasks where poster_id = v_me and status not in ('COMPLETED', 'AUTO_COMPLETED', 'CANCELLED') for update;
  perform 1 from public.assignments where worker_id = v_me and status in ('assigned', 'started') for update;

  v_blockers := private.account_deletion_blockers(v_me, p_by is not null);
  if jsonb_array_length(v_blockers) > 0 then
    raise exception '%', v_blockers -> 0 ->> 'message';
  end if;

  v_keeps := exists (select 1 from public.payments where user_id = v_me)
          or exists (select 1 from public.payouts  where user_id = v_me)
          or exists (select 1 from public.tasks    where poster_id = v_me and status <> 'OPEN')
          or exists (select 1 from public.assignments where worker_id = v_me);

  -- Open requests nobody paid for: closed.
  update public.tasks
     set status = 'CANCELLED', completed_at = now()
   where poster_id = v_me and status = 'OPEN';

  -- Every request of theirs that nobody paid for: emptied of what they wrote,
  -- and its chat removed. (A paid one is a money record and stays whole.)
  delete from public.messages m
   using public.tasks t
   where m.task_id = t.id and t.poster_id = v_me and t.funded_at is null;
  update public.tasks
     set title = 'Removed', description = '', media_path = null, media_kind = null,
         loc_lat = null, loc_lng = null, loc_label = null
   where poster_id = v_me and funded_at is null
     and (title <> 'Removed' or description <> '' or media_path is not null or loc_label is not null
          or loc_lat is not null or loc_lng is not null);

  -- Everything they said in anyone's chat.
  delete from public.messages where sender_id = v_me;

  -- Quotes that never became a job.
  delete from public.bids b
   where b.worker_id = v_me
     and not b.is_locked
     and not exists (select 1 from public.assignments a where a.bid_id = b.id)
     and not exists (select 1 from public.tasks t where t.locked_bid_id = b.id);

  -- Files to remove: everything in the account's folder that no kept record
  -- points to (a finished task's photo, a proof of work).
  select coalesce(jsonb_agg(o.name), '[]'::jsonb) into v_files
    from storage.objects o
   where o.bucket_id = 'task-media'
     and o.name like v_me::text || '/%'
     and not exists (select 1 from public.tasks t
                      where t.poster_id = v_me and t.media_path = o.name and t.status <> 'CANCELLED')
     and not exists (select 1 from public.task_proofs p
                      where p.worker_id = v_me and strpos(p.files::text, o.name) > 0);

  update public.profiles
     set display_name = 'Deleted user', username = null, avatar_url = null, bio = null, worker_bio = null,
         skills = '{}', languages = '{}', intent = null, payout_upi = null, referral_code = null,
         loc_lat = null, loc_lng = null, loc_label = null,
         last_seen_at = null, live_until = null, deleted_at = now()
   where id = v_me;

  delete from public.profile_private     where user_id = v_me;
  delete from public.age_checks          where user_id = v_me;
  delete from public.push_tokens         where user_id = v_me;
  delete from public.app_devices         where user_id = v_me;
  delete from public.saved_tasks         where user_id = v_me;
  delete from public.notifications       where user_id = v_me;
  delete from public.feedback            where user_id = v_me;
  delete from public.places_quota        where user_id = v_me;
  delete from public.crm_user_tags       where user_id = v_me;
  delete from public.referrals           where referred_id = v_me or referrer_id = v_me;
  delete from public.blocks              where blocker_id = v_me or blocked_id = v_me;
  delete from private.api_rate           where user_id = v_me;
  delete from public.payout_destinations where user_id = v_me;  -- payouts keep their own copy of where money went
  if not exists (select 1 from public.payouts where user_id = v_me and status = 'paid') then
    delete from public.payout_profiles where user_id = v_me;     -- PAN and legal name stay only for tax records
  end if;

  -- CRM rows about the person. Staff-only tables guard who may change them;
  -- if a staff member deletes their own account that guard can refuse, and
  -- the deletion must still go through, so a refusal here is not fatal.
  begin
    delete from public.crm_leads  where user_id = v_me;
    delete from public.crm_owners where user_id = v_me;
    delete from public.crm_tasks  where user_id = v_me;
  exception when insufficient_privilege then
    null;
  end;

  -- Sign-in: nothing left to sign in with, nothing signed in. The address is
  -- unique per account and cannot receive mail.
  update auth.users
     set email = 'deleted-' || v_me::text || '@deleted.taskdrop.invalid',
         phone = null, phone_change = '', email_change = '',
         encrypted_password = '',
         raw_user_meta_data = '{}'::jsonb,
         raw_app_meta_data = jsonb_build_object('provider', 'deleted', 'providers', '[]'::jsonb),
         banned_until = now() + interval '100 years',
         updated_at = now()
   where id = v_me;
  delete from auth.identities       where user_id = v_me;
  delete from auth.mfa_factors      where user_id = v_me;
  delete from auth.one_time_tokens  where user_id = v_me;
  delete from auth.sessions         where user_id = v_me;
  delete from auth.refresh_tokens   where user_id = v_me::text;

  insert into public.account_deletions (user_id, kept_money_records, files_listed)
  values (v_me, v_keeps, jsonb_array_length(v_files));
  update public.account_deletions
     set deleted_by = p_by, reason = left(nullif(btrim(coalesce(p_reason, '')), ''), 500)
   where user_id = v_me;

  -- Inngest drops the person from anything it keeps (CRM sheets, mailing lists).
  perform private.emit_event('user.deleted', jsonb_build_object('user_id', v_me, 'by_admin', p_by is not null));

  return jsonb_build_object('files', v_files);
end;
$function$
;
