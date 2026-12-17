-- Undo 429 (password door). Run by a person, only in an emergency, and only before any account has moved.
-- Once accounts have moved, the key is needed to sign them in: this refuses rather than lock people out.
begin;
do $$
begin
  if exists (select 1 from auth.users where raw_app_meta_data ->> 'password_form' = '1') then
    raise exception 'Accounts have moved to password codes. Keep 429 and the key, and fix forward.';
  end if;
end $$;
drop function if exists public.move_password_behind_door(uuid, text);
drop function if exists public.password_door(uuid);
drop table if exists private.password_door_key;
commit;
