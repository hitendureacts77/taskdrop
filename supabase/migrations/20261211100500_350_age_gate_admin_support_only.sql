-- 350 -- Age gate: only Admin and Support can lift it, and every lift is written to the audit log
-- (admin end to end, area P, plan task 1.41).
--
-- Found 9 Dec 2026: migration 308 says "only staff in the people area (admin, Support) can clear a refusal" and
-- 335 says "Support corrects a birth date", but both functions used private.require_people_staff(), which also
-- lets Sales through. Sales works with leads and customers, not with the legal 18+ check, so Sales could lift an
-- age refusal or set a birth date. And admin_clear_age_refusal wrote no audit line at all (no trigger covers
-- private.age_refusals or public.age_checks), so a lifted refusal left no trace of who did it.
--
-- This migration:
--   * adds private.require_age_staff(): a live admin session whose staff role is Admin or Support;
--   * admin_clear_age_refusal and admin_fix_birth_date use it (admin_fix_birth_date is otherwise unchanged);
--   * admin_clear_age_refusal now writes an audit line: who, which account (never the phone number or the email),
--     and how many refusals it cleared.
--
-- Add-only (create or replace) and safe to run twice.

create or replace function private.require_age_staff()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  if coalesce(private.staff_role(auth.uid()), '') not in ('admin', 'support') then
    raise exception 'Your staff role (%) can''t do this. Only Admin and Support can lift the age check.',
      private.staff_role(auth.uid())
      using errcode = '42501';
  end if;
end;
$$;
revoke all on function private.require_age_staff() from public, anon, authenticated;

create or replace function public.admin_clear_age_refusal(
  p_user  uuid default null,
  p_phone text default null,
  p_email text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hashes text[];
  v_n      integer;
begin
  perform private.require_age_staff();
  if p_user is null and nullif(btrim(coalesce(p_phone, '')), '') is null
     and nullif(btrim(coalesce(p_email, '')), '') is null then
    raise exception 'Give the account, the phone number or the email';
  end if;

  v_hashes := private.age_subject_hashes(p_email, p_phone);
  if p_user is not null then
    v_hashes := v_hashes || private.age_user_hashes(p_user);
    delete from public.age_checks where user_id = p_user and not passed;
  end if;

  update private.age_refusals
     set cleared_at = now(), cleared_by = auth.uid()
   where subject_hash = any (v_hashes) and cleared_at is null;
  get diagnostics v_n = row_count;

  -- Who lifted it and for which account. Never the phone number or the email.
  insert into public.admin_audit_log (actor, actor_kind, action, target_table, target_id, detail)
  values (auth.uid(), 'admin', 'people.clear_age_refusal', 'event',
          coalesce(p_user::text, 'no account'), format('Cleared %s age refusal(s)', v_n));
  return v_n;
end;
$$;
revoke all on function public.admin_clear_age_refusal(uuid, text, text) from public, anon;
grant execute on function public.admin_clear_age_refusal(uuid, text, text) to authenticated;

create or replace function public.admin_fix_birth_date(
  p_birth_date date,
  p_reason     text,
  p_user       uuid default null,
  p_phone      text default null,
  p_email      text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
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
       where (v_email is not null and u.email_confirmed_at is not null and lower(u.email) = v_email)
          or (v_digits is not null and u.email_confirmed_at is not null and u.email = 'p' || v_digits || '@phone.taskdrop.app')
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
$$;
revoke all on function public.admin_fix_birth_date(date, text, uuid, text, text) from public, anon;
grant execute on function public.admin_fix_birth_date(date, text, uuid, text, text) to authenticated;
