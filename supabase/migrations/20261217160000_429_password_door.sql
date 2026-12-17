-- 429: a password is only ever checked by password-auth, where tries are counted.
--
-- Supabase Auth has a public password door of its own, beside ours, and its password hook needs a Team plan. So Auth
-- no longer holds the password a person types: it holds a long code made from it with a key (password-auth,
-- _shared/passwordDoor.ts). The typed password means nothing to Auth's own door; ours makes the code after counting
-- the try.
--
--   1. The key is made once, here, and stays in this database, so a restored backup still signs people in. Each
--      account gets its own key, worked out from it; only the server may ask for one.
--   2. An account that still holds the typed password moves to the code the next time its password is right. Its
--      sessions stay. app_metadata.password_form = 1 says it has moved.
--
-- Only adds. The earlier password-auth keeps working until the new one deploys; after that, do not go back to it:
-- it cannot sign in an account that has moved (they can still use Google, WhatsApp or a phone code).

create table if not exists private.password_door_key (
  id  boolean primary key default true check (id),
  key bytea   not null
);
comment on table private.password_door_key is
  '429: the key behind every stored password. One row, made by the migration. Never change or lose it: every password would stop working.';
insert into private.password_door_key (id, key) values (true, extensions.gen_random_bytes(32)) on conflict (id) do nothing;
alter table private.password_door_key enable row level security;
revoke all on private.password_door_key from public, anon, authenticated;

create or replace function public.password_door(p_user uuid)
returns table (user_key text, moved boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select encode(extensions.hmac(convert_to('password-door:' || u.id::text, 'UTF8'), k.key, 'sha256'), 'hex'),
         coalesce(u.raw_app_meta_data ->> 'password_form', '') = '1'
    from auth.users u
   cross join private.password_door_key k
   where u.id = p_user;
$$;
comment on function public.password_door(uuid) is
  '429: the key one account''s password code is made with, and whether the account has moved to the code. Server only.';

create or replace function public.move_password_behind_door(p_user uuid, p_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Only a code in the form passwordDoor.ts makes, so a typed password can never be stored here by mistake.
  if p_code is null or p_code !~ '^Td1-[A-Za-z0-9_-]{43}$' then
    raise exception 'Not a password code' using errcode = '22023';
  end if;
  -- An account that has moved already (a second device, or a change a moment ago) is left as it is.
  update auth.users u
     set encrypted_password = extensions.crypt(p_code, extensions.gen_salt('bf', 10)),
         raw_app_meta_data  = coalesce(u.raw_app_meta_data, '{}'::jsonb) || '{"password_form": 1}'::jsonb,
         updated_at         = now()
   where u.id = p_user
     and coalesce(u.encrypted_password, '') <> ''
     and coalesce(u.raw_app_meta_data ->> 'password_form', '') <> '1';
  return found;
end;
$$;
comment on function public.move_password_behind_door(uuid, text) is
  '429: stores the code in place of the typed password, right after that password signed in. Server only.';

revoke all on function public.password_door(uuid) from public, anon, authenticated;
revoke all on function public.move_password_behind_door(uuid, text) from public, anon, authenticated;
grant execute on function public.password_door(uuid) to service_role;
grant execute on function public.move_password_behind_door(uuid, text) to service_role;
