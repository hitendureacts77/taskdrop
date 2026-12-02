-- 297: one set-based read rule on public.tasks (full app review G1).
--
-- Reading tasks ran three SELECT policies (tasks_select_visible, and the restrictive
-- tasks_hide_blocked and tasks_hide_moderated), which call private.user_bid_on_task,
-- private.user_assigned_task, private.blocked_between, private.task_is_hidden and
-- private.has_assignment once per row. Each is a security definer SQL function with
-- its own sub-query, so Find work, the map and every count got slower in step with
-- the number of tasks (staging: 335 open tasks, 24.5 ms for a normal user).
--
-- Now one permissive policy, tasks_read, holds exactly the same rule:
--   visible = tasks_select_visible AND tasks_hide_blocked AND tasks_hide_moderated
-- with every per-row helper replaced by a set the query works out once (an InitPlan,
-- because each is wrapped in `(select ...)`):
--   private.my_bid_task_ids()       tasks the caller has bid on       (was user_bid_on_task)
--   private.my_assigned_task_ids()  tasks the caller is assigned to   (was user_assigned_task / has_assignment)
--   private.my_blocked_people()     people blocked either way         (was blocked_between)
--   private.hidden_task_ids()       tasks hidden by moderation        (was task_is_hidden)
-- Each returns a non-null array with no nulls, and '{}' when signed out, so every
-- comparison is plain true or false, as before. tasks.poster_id and tasks.id are
-- NOT NULL, so `poster_id <> all (...)` and `id = any (...)` match the old answers.
--
-- supabase/tests/tasks_read_rule.test.sql rebuilds the three old policies in the same
-- transaction and proves that every role (poster, bidder, assigned worker, either side
-- of a block, a stranger, an admin) sees exactly the same rows, for every status,
-- hidden or not, before and after.
--
-- The old helper functions stay (other policies and functions use them; migrations
-- only add). Like them, the new helpers are executable by signed-in people only.
-- Forward-only.

create or replace function private.my_bid_task_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct b.task_id), '{}')
    from public.bids b
   where b.worker_id = auth.uid() and b.task_id is not null;
$$;

create or replace function private.my_assigned_task_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct a.task_id), '{}')
    from public.assignments a
   where a.worker_id = auth.uid() and a.task_id is not null;
$$;

create or replace function private.my_blocked_people()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct x.other), '{}')
    from (
      select b.blocked_id as other from public.blocks b where b.blocker_id = auth.uid()
      union all
      select b.blocker_id from public.blocks b where b.blocked_id = auth.uid()
    ) x
   where x.other is not null;
$$;

create or replace function private.hidden_task_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct m.task_id), '{}')
    from public.content_hidden m
   where m.task_id is not null;
$$;

revoke all on function private.my_bid_task_ids() from public, anon;
revoke all on function private.my_assigned_task_ids() from public, anon;
revoke all on function private.my_blocked_people() from public, anon;
revoke all on function private.hidden_task_ids() from public, anon;
grant execute on function private.my_bid_task_ids() to authenticated;
grant execute on function private.my_assigned_task_ids() to authenticated;
grant execute on function private.my_blocked_people() to authenticated;
grant execute on function private.hidden_task_ids() to authenticated;

-- Swap the three policies for one, in this one transaction, so no read ever runs with
-- neither (or both) in place.
drop policy if exists tasks_read on public.tasks;
create policy tasks_read on public.tasks
  for select
  using (
    -- was tasks_select_visible: open, mine, admin, or I bid on it / work on it
    (    status = 'OPEN'
      or poster_id = (select auth.uid())
      or (select private.is_admin())
      or id = any ((select private.my_bid_task_ids())::uuid[])
      or id = any ((select private.my_assigned_task_ids())::uuid[]))
    -- was tasks_hide_blocked: an open task from someone I blocked, or who blocked me, is hidden
    and (    status <> 'OPEN'
          or poster_id = (select auth.uid())
          or poster_id <> all ((select private.my_blocked_people())::uuid[])
          or (select private.is_admin()))
    -- was tasks_hide_moderated: a hidden task shows only to its poster, its worker and admins
    and (    id <> all ((select private.hidden_task_ids())::uuid[])
          or poster_id = (select auth.uid())
          or id = any ((select private.my_assigned_task_ids())::uuid[])
          or (select private.is_admin()))
  );

drop policy if exists tasks_select_visible on public.tasks;
drop policy if exists tasks_hide_blocked on public.tasks;
drop policy if exists tasks_hide_moderated on public.tasks;
