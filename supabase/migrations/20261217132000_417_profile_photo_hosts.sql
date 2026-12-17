-- 417: a profile photo is a picture in TaskDrop's own store, or the one that comes with a Google sign-in.
--
-- The api (updateProfile) and this guard (from 172) follow the same rule. A stored link to any other address is
-- cleared, and the profile then shows the person's initials like any profile without a photo.
-- Forward-only, safe to run twice. supabase/tests/profile_photo_hosts_417.test.sql.

create or replace function private.guard_media_owner_path()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_path text;
begin
  if auth.uid() is null then
    return new;
  end if;

  if tg_table_name = 'profiles' then
    v_path := new.avatar_url;
    if v_path is not null and v_path not like 'media:%' and v_path !~ '^https://lh[0-9]\.googleusercontent\.com/' -- 417
       and not private.path_in_own_folder(new.id, v_path) then
      raise exception 'That picture is not one of your own files' using errcode = 'P0001';
    end if;
  elsif tg_table_name = 'messages' then
    if new.body like '::media::%' and new.body not like '::media::media:%'
       and not private.path_in_own_folder(new.sender_id, substr(new.body, length('::media::') + 1)) then
      raise exception 'That photo is not one of your own files' using errcode = 'P0001';
    end if;
  elsif tg_table_name = 'task_proofs' then
    if jsonb_typeof(new.files) = 'array' then
      for v_path in
        select f ->> 'path' from jsonb_array_elements(new.files) f
         where jsonb_typeof(f) = 'object' and jsonb_typeof(f -> 'path') = 'string'
      loop
        if v_path not like 'media:%' and not private.path_in_own_folder(new.worker_id, v_path) then
          raise exception 'A proof file is not one of your own files' using errcode = 'P0001';
        end if;
      end loop;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_media_owner_path() from public, anon, authenticated;

update public.profiles
   set avatar_url = null
 where avatar_url ~* '^\s*([a-z][a-z0-9+.-]*:|//)'
   and avatar_url not like 'media:%'
   and avatar_url !~ '^https://lh[0-9]\.googleusercontent\.com/';
