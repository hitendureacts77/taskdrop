-- Undo 417 (profile photo addresses): the guard as 172 left it. Links that were cleared are not brought back.
-- Run by a person, in one transaction, only in an emergency.
begin;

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
    if v_path is not null and v_path not like 'media:%' and v_path !~* '^https?://'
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

commit;
