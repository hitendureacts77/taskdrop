-- 308 -- Under-18 lock: a turned-away person cannot come back with an older date.
--
-- Owner decision, 3 Dec 2026 ("do it the way Instagram/Facebook do"). Found the same day: someone
-- who types an under-18 birth date can go back and type an older one. Meta refuses the sign-up, then
-- refuses any retry from that device or for that identity; an age, once recorded, only goes up
-- through an age check or an appeal, never by retyping.
--
-- Migration 082 already answers once per account, but an empty account that is too young is deleted
-- outright, and every row about it goes with it. Signing up again with the same phone number (or the
-- same Google address) made a fresh account that was asked afresh. From now on:
--
--   * every turn-away also records the account's sign-in identities (its email -- phone accounts sign
--     in as p<number>@phone.taskdrop.app -- and its phone number, when it has one) in
--     private.age_refusals, as a keyed hash. The phone number, the email and the birth date are never
--     stored there, logged or sent anywhere;
--   * record_birth_date refuses any account whose identity was refused before, whatever date it is
--     given, so the same number on another phone, or a deleted-and-remade account, is refused too.
--     Nothing else about 082 changes: an empty account is still deleted, one with history is still
--     suspended;
--   * only staff in the people area (admin, Support) can clear a refusal, after an age check or an
--     appeal: admin_clear_age_refusal(). It marks the refusal cleared (who and when), and lets an
--     existing account answer the question again.
--
-- The app also remembers a turn-away on the device itself (apps/mobile/src/lib/ageLock.ts), so a
-- retry on the same phone or browser is refused before an account or a text exists.
--
-- Add-only and safe to run twice.

-- ------------------------------------------------------------------ tables --
-- The key the identities are hashed with. Made once, here; readable only by the database owner and the
-- SECURITY DEFINER functions below. Without it a hash cannot be matched to a number by guessing.
create table if not exists private.age_refusal_key (
  id  boolean primary key default true check (id),
  key bytea   not null
);
insert into private.age_refusal_key (id, key)
values (true, extensions.gen_random_bytes(32))
on conflict (id) do nothing;
alter table private.age_refusal_key enable row level security;
revoke all on private.age_refusal_key from public, anon, authenticated;

create table if not exists private.age_refusals (
  subject_hash text primary key,                 -- hex HMAC-SHA256 of 'email:<address>' or 'phone:<10 digits>'
  refused_at   timestamptz not null default now(),
  cleared_at   timestamptz,                      -- set by admin_clear_age_refusal after an age check or appeal
  cleared_by   uuid
);
comment on table private.age_refusals is
  'Sign-in identities the age check turned away (keyed hashes only). Written by record_birth_date, cleared by admin_clear_age_refusal.';
alter table private.age_refusals enable row level security;
revoke all on private.age_refusals from public, anon, authenticated;

-- ----------------------------------------------------------------- helpers --
/** The keyed hashes for an email and/or a phone number. Phone numbers are compared on their last 10 digits. */
create or replace function private.age_subject_hashes(p_email text, p_phone text)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_key    bytea := (select k.key from private.age_refusal_key k where k.id);
  v_email  text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_digits text := right(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), 10);
  v_out    text[] := '{}';
begin
  if v_key is null then raise exception 'age refusal key missing'; end if;
  if v_email is not null then
    v_out := v_out || encode(extensions.hmac(convert_to('email:' || v_email, 'UTF8'), v_key, 'sha256'), 'hex');
  end if;
  if length(v_digits) = 10 then
    v_out := v_out || encode(extensions.hmac(convert_to('phone:' || v_digits, 'UTF8'), v_key, 'sha256'), 'hex');
    -- A phone account signs in as this address (phone-auth), so the number alone finds it too.
    v_out := v_out || encode(extensions.hmac(convert_to('email:p' || v_digits || '@phone.taskdrop.app', 'UTF8'), v_key, 'sha256'), 'hex');
  end if;
  return v_out;
end;
$$;
revoke all on function private.age_subject_hashes(text, text) from public, anon, authenticated;

/** The keyed hashes of one account's sign-in identities. */
create or replace function private.age_user_hashes(p_user uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select private.age_subject_hashes(u.email, coalesce(nullif(u.phone, ''), u.raw_user_meta_data ->> 'phone'))
       from auth.users u where u.id = p_user),
    '{}');
$$;
revoke all on function private.age_user_hashes(uuid) from public, anon, authenticated;

-- -------------------------------------------------------------------- rpc --
/**
 * Record the caller's date of birth (082). Returns 'ok', or 'blocked' when the caller is under the
 * minimum age or one of their sign-in identities was turned away before (308). Answering a second
 * time changes nothing and returns the first answer's outcome.
 */
create or replace function public.record_birth_date(p_birth_date date)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_min_age constant smallint := 18;
  v_me     uuid := auth.uid();
  -- The app's people are in India; a birthday starts on their calendar day.
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
  v_prev   public.age_checks;
  v_used   boolean;
  v_hashes text[];
  v_refused boolean;
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  if p_birth_date is null or p_birth_date > v_today or p_birth_date < date '1900-01-01' then
    raise exception 'Enter your real date of birth';
  end if;

  select * into v_prev from public.age_checks where user_id = v_me;
  if found then
    return case when v_prev.passed then 'ok' else 'blocked' end;
  end if;

  v_hashes := private.age_user_hashes(v_me);
  v_refused := exists (select 1 from private.age_refusals r
                        where r.subject_hash = any (v_hashes) and r.cleared_at is null);

  if not v_refused and extract(year from age(v_today, p_birth_date)) >= c_min_age then
    insert into public.age_checks (user_id, birth_date, passed, min_age)
    values (v_me, p_birth_date, true, c_min_age);
    -- A new account (not yet through setup) is now a sign-up worth announcing.
    -- Accounts that predate the check answer it once too; they are not new.
    if exists (select 1 from public.profiles where id = v_me and onboarded_at is null) then
      perform private.emit_event('user.signed_up', jsonb_build_object('user_id', v_me));
    end if;
    return 'ok';
  end if;

  -- Too young, or turned away before. Remember the identities first: the account may be deleted below.
  insert into private.age_refusals (subject_hash)
  select distinct h from unnest(v_hashes) as h where h is not null
  on conflict (subject_hash) do update
    set refused_at = now(), cleared_at = null, cleared_by = null;

  -- Does anything in this account involve other people or money?
  v_used := exists (select 1 from public.tasks    where poster_id = v_me)
         or exists (select 1 from public.bids     where worker_id = v_me)
         or exists (select 1 from public.payments where user_id = v_me)
         or exists (select 1 from public.payouts  where user_id = v_me)
         or exists (select 1 from public.wallets  where user_id = v_me
                      and (balance_minor <> 0 or clearing_minor <> 0 or credits_minor <> 0))
         or exists (select 1 from public.user_roles where user_id = v_me and role = 'admin');

  if not v_used then
    delete from auth.users where id = v_me;
    return 'blocked';
  end if;

  insert into public.age_checks (user_id, birth_date, passed, min_age)
  values (v_me, p_birth_date, false, c_min_age);
  insert into public.user_suspensions (user_id, reason)
  select v_me, 'Under the minimum age (self-declared at the age check). Settle any money, then delete the account.'
   where not exists (select 1 from public.user_suspensions where user_id = v_me and lifted_at is null);
  -- The same lock-out crm_suspend_user applies: no sign-in, no refresh, no pushes.
  update auth.users set banned_until = now() + interval '100 years' where id = v_me;
  delete from auth.sessions where user_id = v_me;
  delete from auth.refresh_tokens where user_id = v_me::text;
  delete from public.push_tokens where user_id = v_me;
  return 'blocked';
end;
$$;

revoke all on function public.record_birth_date(date) from public, anon;
grant execute on function public.record_birth_date(date) to authenticated;

/**
 * Clear an age refusal after an age check or an appeal (people-area staff only). Give the account, or
 * -- for a refused account that was deleted -- the phone number or email it signed in with. An
 * existing account's failed answer is removed too, so it is asked again; lifting a suspension stays a
 * separate step (crm_unsuspend_user). Returns how many refusals were cleared.
 */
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
  perform private.require_people_staff();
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
  return v_n;
end;
$$;

revoke all on function public.admin_clear_age_refusal(uuid, text, text) from public, anon;
grant execute on function public.admin_clear_age_refusal(uuid, text, text) to authenticated;
