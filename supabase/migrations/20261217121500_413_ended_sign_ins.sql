-- 413: an ended sign-in stops everywhere, and a new sign-in way needs a recent sign-in.
--
-- 1. A phone's notification address remembers the sign-in it was registered in, so signing the other devices out
--    stops their notifications too.
-- 2. Files and live updates ask for a sign-in that still exists. The api already does (142).
-- 3. Adding Google or Apple to an account needs a sign-in from the last 15 minutes, and the person is told.

-- ------------------------------------------------------------------------------------------------ 1. push tokens --

alter table public.push_tokens add column if not exists session_id uuid;
comment on column public.push_tokens.session_id is
  '413: the sign-in (auth.sessions) this token was registered in. Null: registered before 413.';

CREATE OR REPLACE FUNCTION public.register_push_token(p_token text, p_platform text DEFAULT 'android'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_sid uuid;
begin
  if v_uid is null then
    raise exception 'Sign in first';
  end if;
  if p_token is null or p_token !~ '^ExponentPushToken\[.+\]$' then
    raise exception 'Not an Expo push token';
  end if;
  begin
    v_sid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  exception when others then
    v_sid := null;
  end;
  insert into public.push_tokens (token, user_id, platform, session_id)
  values (p_token, v_uid, coalesce(p_platform, 'android'), v_sid)
  on conflict (token) do update
    set user_id = excluded.user_id, platform = excluded.platform, session_id = excluded.session_id,
        updated_at = now();
end;
$function$
;

CREATE OR REPLACE FUNCTION private.end_sessions(p_user uuid, p_keep uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_count integer;
begin
  select count(*) into v_count from auth.sessions
   where user_id = p_user and (p_keep is null or id <> p_keep);

  update public.profiles
     set sessions_revoked_at = now(), sessions_keep_session = p_keep
   where id = p_user;

  delete from auth.refresh_tokens
   where user_id = p_user::text and (p_keep is null or session_id is distinct from p_keep);
  delete from auth.sessions
   where user_id = p_user and (p_keep is null or id <> p_keep);

  -- Notifications stop on every phone that is no longer signed in (413: the one that stays keeps its own).
  delete from public.push_tokens
   where user_id = p_user and (p_keep is null or session_id is distinct from p_keep);
  return v_count;
end;
$function$
;

-- ------------------------------------------------------------------------------------ 2. files and live updates --

create or replace function private.session_is_open()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_sid text := auth.jwt() ->> 'session_id';
begin
  -- Every token Supabase Auth gives a person names its session. A server call has none.
  if coalesce(v_sid, '') = '' then return true; end if;
  return exists (select 1 from auth.sessions s where s.id = v_sid::uuid and s.user_id = auth.uid());
exception when invalid_text_representation then
  return false;
end;
$$;
comment on function private.session_is_open() is
  '413: is the sign-in this token belongs to still there? Signing out, a suspension and a deletion all remove it.';
revoke all on function private.session_is_open() from public, anon;
grant execute on function private.session_is_open() to authenticated;

drop policy if exists "task media: open sign-in only" on storage.objects;
create policy "task media: open sign-in only" on storage.objects
  as restrictive for all to authenticated
  using (bucket_id <> 'task-media' or (select private.session_is_open()))
  with check (bucket_id <> 'task-media' or (select private.session_is_open()));

drop policy if exists "open sign-in only" on realtime.messages;
create policy "open sign-in only" on realtime.messages
  as restrictive for select to authenticated
  using ((select private.session_is_open()));

-- ---------------------------------------------------------------------------------------- 3. adding a sign-in way --

-- True when this identity is being added by hand to an account that is already there: its email is neither the
-- account's own nor one already on it. (A new account, and Supabase's own match on the same email, are not.)
create or replace function private.is_added_identity(p_user uuid, p_provider text, p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_provider not in ('email', 'phone')
     and not exists (
           select 1 from auth.users u
            where u.id = p_user
              and (u.is_anonymous or lower(coalesce(u.email, '')) = lower(coalesce(p_email, ''))))
     and not exists (
           select 1 from auth.identities i
            where i.user_id = p_user and p_email is not null and lower(i.email) = lower(p_email));
$$;
revoke all on function private.is_added_identity(uuid, text, text) from public, anon, authenticated;

create or replace function private.guard_identity_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.is_added_identity(new.user_id, new.provider, new.identity_data ->> 'email')
     and not exists (
       select 1
         from auth.sessions s
         join auth.mfa_amr_claims c on c.session_id = s.id
        where s.user_id = new.user_id
          and c.updated_at > now() - interval '15 minutes'
          -- A second factor on an older sign-in, or keeping one open, is not signing in.
          and c.authentication_method not in ('totp', 'token_refresh', 'anonymous')
          and c.authentication_method not like 'mfa%') then
    raise exception 'Sign in again first, then add this sign-in within 15 minutes' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_identity_added() from public, anon, authenticated;

drop trigger if exists guard_identity_added on auth.identities;
create trigger guard_identity_added before insert on auth.identities
  for each row execute function private.guard_identity_added();

create or replace function private.tell_identity_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.provider in ('email', 'phone')
     or not exists (select 1 from auth.identities i where i.user_id = new.user_id and i.id <> new.id) then
    return null;
  end if;
  begin
    perform private.notify(new.user_id, 'security',
      case new.provider when 'google' then 'Google sign-in was added to your account'
                        when 'apple' then 'Apple sign-in was added to your account'
                        else 'A new sign-in was added to your account' end,
      'Not you? Sign out of all devices in Account & settings, then contact support.');
  exception when others then
    raise warning 'tell_identity_added: %', sqlerrm; -- the sign-in itself must not fail on a notice
  end;
  return null;
end;
$$;
revoke all on function private.tell_identity_added() from public, anon, authenticated;

drop trigger if exists tell_identity_added on auth.identities;
create trigger tell_identity_added after insert on auth.identities
  for each row execute function private.tell_identity_added();
