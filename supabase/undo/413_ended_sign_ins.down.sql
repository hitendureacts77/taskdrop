-- Undo 413 (ended sign-ins, adding a sign-in way).
begin;
drop trigger if exists tell_identity_added on auth.identities;
drop trigger if exists guard_identity_added on auth.identities;
drop function if exists private.tell_identity_added();
drop function if exists private.guard_identity_added();
drop function if exists private.is_added_identity(uuid, text, text);
drop policy if exists "open sign-in only" on realtime.messages;
drop policy if exists "task media: open sign-in only" on storage.objects;
drop function if exists private.session_is_open();

CREATE OR REPLACE FUNCTION public.register_push_token(p_token text, p_platform text DEFAULT 'android'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Sign in first';
  end if;
  if p_token is null or p_token !~ '^ExponentPushToken\[.+\]$' then
    raise exception 'Not an Expo push token';
  end if;
  insert into public.push_tokens (token, user_id, platform)
  values (p_token, v_uid, coalesce(p_platform, 'android'))
  on conflict (token) do update
    set user_id = excluded.user_id, platform = excluded.platform, updated_at = now();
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

  -- Ending everything also stops notifications to phones that are no longer signed in.
  if p_keep is null then
    delete from public.push_tokens where user_id = p_user;
  end if;
  return v_count;
end;
$function$
;

alter table public.push_tokens drop column if exists session_id;
commit;
