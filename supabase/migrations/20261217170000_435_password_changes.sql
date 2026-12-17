-- 435: a password is only changed through password-auth.
--
-- Supabase Auth lets a signed-in session set a new password on a public address of its own. password-auth asks for
-- proof first (the current password, or a fresh sign-in by phone or Google), counts the tries and tells the person.
-- So Auth may change the password of an existing account only right after the server said it may, once.
--
-- Not affected: new accounts, signing in, and database functions such as account deletion. Setting a password in the
-- Supabase dashboard or with the service key needs allow_password_change first (scripts/test-logins.mjs does it).

create table if not exists private.password_change_allowed (
  user_id uuid primary key references auth.users (id) on delete cascade,
  until   timestamptz not null
);
comment on table private.password_change_allowed is
  '435: one password change Supabase Auth may make now. Written by password-auth, used up by the change.';
alter table private.password_change_allowed enable row level security;
revoke all on private.password_change_allowed from public, anon, authenticated;

create or replace function public.allow_password_change(p_user uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.password_change_allowed as a (user_id, until) values (p_user, now() + interval '30 seconds')
  on conflict (user_id) do update set until = excluded.until;
$$;
comment on function public.allow_password_change(uuid) is
  '435: lets Supabase Auth change this account''s password once, within 30 seconds. Server only.';
revoke all on function public.allow_password_change(uuid) from public, anon, authenticated;
grant execute on function public.allow_password_change(uuid) to service_role;

create or replace function private.guard_password_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- session_user is the role that opened the connection: Auth's own, not a database function's.
  if session_user = 'supabase_auth_admin'
     and new.encrypted_password is distinct from old.encrypted_password
     and coalesce(new.encrypted_password, '') <> '' then
    delete from private.password_change_allowed a where a.user_id = new.id and a.until > now();
    if not found then
      raise exception 'Change the password in Account & settings.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
comment on function private.guard_password_change() is '435: see the migration.';
revoke all on function private.guard_password_change() from public, anon, authenticated;

drop trigger if exists guard_password_change on auth.users;
create trigger guard_password_change before update of encrypted_password on auth.users
  for each row execute function private.guard_password_change();
