-- Undo 435 (password changes). Run by a person, in one transaction, only in an emergency. No data was changed by 435.
-- password-auth calls allow_password_change: put the earlier function back first, or password changes answer an error.
begin;
drop trigger if exists guard_password_change on auth.users;
drop function if exists private.guard_password_change();
drop function if exists public.allow_password_change(uuid);
drop table if exists private.password_change_allowed;
commit;
