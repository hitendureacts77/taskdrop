-- Undo 428 (names kept for the team): the three functions as they were, then the rule and its check removed.
-- Run by a person, in one transaction, only in an emergency. Names that 428 replaced are not brought back: each
-- person was told and can set a name again.
begin;

drop trigger if exists profiles_team_names on public.profiles;
drop function if exists private.guard_team_names();

create or replace function private.who(p_user uuid, p_fallback text)
returns text
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select coalesce(
    (select s.f
       from (select split_part(btrim(p.display_name), ' ', 1) as f
               from public.profiles p
              where p.id = p_user and p.deleted_at is null) s
      where length(s.f) between 2 and 20
        and s.f !~ '[0-9@._:/]'
        and lower(s.f) not in ('new', 'deleted', 'tasker', 'guest', 'user')),
    p_fallback)
$$;

create or replace function private.notify_helper_once(p_task uuid, p_worker uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.tasks;
  v_who  text;
  v_rows int;
begin
  select * into v_task from public.tasks where id = p_task;
  if v_task.id is null or not private.can_notify_helper(v_task.poster_id, p_worker) then
    return false;
  end if;
  insert into public.task_helper_notices (task_id, worker_id, poster_id)
  values (p_task, p_worker, v_task.poster_id)
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return false;
  end if;
  select coalesce(nullif(btrim(display_name), ''), 'A customer') into v_who
    from public.profiles where id = v_task.poster_id;
  perform private.notify(p_worker, 'task_shared',
    v_who || ' shared a task with you',
    '"' || left(v_task.title, 60) || '". It is open to everyone. Send an offer if you can help.',
    p_task);
  return true;
end;
$$;

create or replace function public.username_taken(p_username text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select auth.uid() is not null
     and exists (select 1 from public.profiles p
                  where p.username = lower(btrim(p_username)) and p.id <> auth.uid());
$$;

drop function if exists private.staff_like_name(text);

commit;
