-- 311: deleting an account also removes the person's City Hunt finds (owner decision, 3 Dec).
--
-- Until now public.hunt_finds rows (migration 158) stayed after an account was deleted: the place name,
-- pin, price note and note the person typed, still shown to the poster of the Hunt. Account deletion
-- only sets profiles.deleted_at (087, 108, 268), so, in the style of 307 (crew chat) and the other
-- erase-on-delete triggers, this runs whichever path sets deleted_at (self or admin):
--   * private.hunt_finds_erase: AFTER UPDATE OF deleted_at on profiles, deletes the person's finds.
--   * a one-off tidy for accounts deleted before this migration.
-- Find photos: delete_account already removes every file in the account's own task-media folder that no
-- kept record points to, and the find rows were the only thing pointing at them, so nothing new is
-- needed for storage. Counts and the per-task find lists are computed live from hunt_finds
-- (hunt_finds_for_task, 158), so they follow the rows. Nothing else changes. Forward-only, idempotent.
-- supabase/tests: guarded by apps/mobile/src/lib/deletionHuntFindsGuards.test.ts.

create or replace function private.hunt_finds_erase()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.deleted_at is null and new.deleted_at is not null then
    delete from public.hunt_finds where finder_id = new.id;
  end if;
  return null;
end;
$$;
revoke all on function private.hunt_finds_erase() from public, anon, authenticated;

drop trigger if exists hunt_finds_erase on public.profiles;
create trigger hunt_finds_erase
  after update of deleted_at on public.profiles
  for each row execute function private.hunt_finds_erase();

-- Accounts deleted before this migration.
delete from public.hunt_finds f
 using public.profiles p
 where p.id = f.finder_id and p.deleted_at is not null;
