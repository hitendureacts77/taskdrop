-- 307: deleting an account also forgets the person's crew chat lines and their private earning goals
-- (bug hunt, 4 Dec).
--
-- The bug: private.delete_account (087, 268) removes every task-chat message the person sent
-- ("delete from public.messages where sender_id = v_me") and blanks the profile, but
--   * crew chat (public.crew_messages, migration 134) was never added: everything the person wrote
--     in a crew's group chat stays, readable by the crew, under "Deleted user";
--   * two owner-only profile fields added later were never added to the blanking list:
--     earn_goal (179, why they earn: business / gig / other) and weekly_goal_minor (their weekly
--     earning target). docs/SECURITY_COLUMNS.md and column_decisions.test.sql call both private.
--     Staging, 4 Dec: 42 deleted profiles still hold one or both.
--
-- The fix, in the style of the other erase-on-delete triggers (task_questions_erase,
-- feedback_board_erase, map_forget_closed), so it runs whichever path sets deleted_at (self or admin):
--   * private.profile_deleted_forget_goals: BEFORE UPDATE OF deleted_at, clears the two fields on the
--     row being deleted (no second write to profiles).
--   * private.crew_messages_erase: AFTER UPDATE OF deleted_at, deletes the person's crew messages.
--   * a one-off tidy for accounts deleted before this migration.
-- Nothing else changes. Forward-only, idempotent. supabase/tests/deletion_forgets_crew_and_goals.test.sql.

create or replace function private.profile_deleted_forget_goals()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.deleted_at is null and new.deleted_at is not null then
    new.earn_goal := null;
    new.weekly_goal_minor := null;
  end if;
  return new;
end;
$$;
revoke all on function private.profile_deleted_forget_goals() from public, anon, authenticated;

drop trigger if exists profiles_deleted_forget_goals on public.profiles;
create trigger profiles_deleted_forget_goals
  before update of deleted_at on public.profiles
  for each row execute function private.profile_deleted_forget_goals();

create or replace function private.crew_messages_erase()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.deleted_at is null and new.deleted_at is not null then
    delete from public.crew_messages where sender_id = new.id;
  end if;
  return null;
end;
$$;
revoke all on function private.crew_messages_erase() from public, anon, authenticated;

drop trigger if exists crew_messages_erase on public.profiles;
create trigger crew_messages_erase
  after update of deleted_at on public.profiles
  for each row execute function private.crew_messages_erase();

-- Accounts deleted before this migration.
update public.profiles
   set earn_goal = null, weekly_goal_minor = null
 where deleted_at is not null
   and (earn_goal is not null or weekly_goal_minor is not null);

delete from public.crew_messages m
 using public.profiles p
 where p.id = m.sender_id and p.deleted_at is not null;
