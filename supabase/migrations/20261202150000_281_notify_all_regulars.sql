-- 281: "Send to my regulars" in one tap, and the heart on My regulars removes someone (owner video, 1 Dec 2026, row N).
--
-- The owner: "Instead of notifying each single person ... give me the option to share my task with my regulars, so
-- with one tap I can send a task to all my regulars." And: "this heart also is not working."
--
-- 1. public.notify_regulars_about_task(task): tells every regular about one open task through the same path as the
--    single "Notify about a task" (private.notify_helper_once, migration 230): same notification, same checks (only
--    the task's poster, task open, never a blocked or deleted person), and one notice per helper per task
--    (task_helper_notices primary key), so a second tap only reaches regulars not told yet. Limits: at most 50
--    regulars per tap, and at most 200 helper notices per poster in any 24 hours (single and batch together).
-- 2. public.regulars_removed + public.remove_regular(worker): the heart. Someone removed leaves My regulars and the
--    batch until the poster finishes another job with them (a newer finished job brings them back).
--
-- Who is a regular: someone paid for a finished job of this poster (assignment released on a COMPLETED or
-- AUTO_COMPLETED task), the same rule as the myRegulars read (supabase/functions/api/reads.ts).

-- ---- 1. removed regulars (one row per poster + helper) ---------------------------------------------------------

create table if not exists public.regulars_removed (
  poster_id  uuid not null references public.profiles (id) on delete cascade,
  worker_id  uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (poster_id, worker_id)
);
create index if not exists regulars_removed_worker_id_idx on public.regulars_removed (worker_id);
alter table public.regulars_removed enable row level security;
revoke all on table public.regulars_removed from public, anon, authenticated;
grant select on table public.regulars_removed to authenticated;
grant all on table public.regulars_removed to service_role;
-- A poster reads only their own removals (the myRegulars read filters with them); writes go through remove_regular.
drop policy if exists regulars_removed_own_read on public.regulars_removed;
create policy regulars_removed_own_read on public.regulars_removed
  for select to authenticated using (poster_id = (select auth.uid()));
comment on table public.regulars_removed is
  'People a poster removed from My regulars (the heart, migration 281). Hidden until a newer finished job with them.';

-- ---- 2. the regulars of a poster, most jobs first ---------------------------------------------------------------

create or replace function private.regulars_of(p_poster uuid, p_limit integer default 50)
returns table (worker_id uuid, jobs bigint, last_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with done as (
    select a.worker_id, count(*) as jobs, max(t.completed_at) as last_at
      from public.tasks t
      join public.assignments a on a.task_id = t.id and a.status = 'released'
     where t.poster_id = p_poster
       and t.status in ('COMPLETED', 'AUTO_COMPLETED')
       and a.worker_id <> p_poster
     group by a.worker_id
  )
  select d.worker_id, d.jobs, d.last_at
    from done d
   where not exists (
     select 1 from public.regulars_removed r
      where r.poster_id = p_poster and r.worker_id = d.worker_id
        and r.created_at >= coalesce(d.last_at, '-infinity'::timestamptz)
   )
   order by d.jobs desc, d.last_at desc nulls last, d.worker_id
   limit greatest(least(coalesce(p_limit, 50), 50), 0);
$$;
revoke all on function private.regulars_of(uuid, integer) from public, anon, authenticated;

-- ---- 3. one tap: tell all my regulars about an open task -------------------------------------------------------

create or replace function public.notify_regulars_about_task(p_task uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me      uuid := auth.uid();
  v_task    public.tasks;
  v_room    integer;
  v_worker  uuid;
  v_total   integer := 0;
  v_sent    integer := 0;
  v_already integer := 0;
  v_skipped integer := 0;
begin
  if v_me is null then
    raise exception 'Sign in first' using errcode = 'P0001';
  end if;
  select * into v_task from public.tasks where id = p_task;
  if v_task.id is null or v_task.poster_id is distinct from v_me then
    raise exception 'That task is not yours' using errcode = 'P0001';
  end if;
  if v_task.kind is distinct from 'request' or v_task.status is distinct from 'OPEN' then
    raise exception 'You can share a task only while it is open' using errcode = 'P0001';
  end if;

  -- One poster at a time: two taps at once cannot both pass the daily room check.
  perform pg_advisory_xact_lock(hashtextextended('notify_regulars:' || v_me::text, 0));
  v_room := 200 - (select count(*) from public.task_helper_notices n
                    where n.poster_id = v_me and n.created_at > now() - interval '24 hours')::integer;

  for v_worker in select r.worker_id from private.regulars_of(v_me, 50) r loop
    v_total := v_total + 1;
    if exists (select 1 from public.task_helper_notices n where n.task_id = p_task and n.worker_id = v_worker) then
      v_already := v_already + 1;
    elsif v_room <= 0 then
      v_skipped := v_skipped + 1;
    elsif private.notify_helper_once(p_task, v_worker) then
      v_sent := v_sent + 1;
      v_room := v_room - 1;
    else
      -- Blocked, deleted, or told a moment ago by another tap.
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  if v_total > 0 and v_sent = 0 and v_already = 0 and v_room <= 0 then
    raise exception 'You have notified a lot of people today. Try again tomorrow' using errcode = 'P0001';
  end if;
  return jsonb_build_object('sent', v_sent, 'already', v_already, 'skipped', v_skipped, 'total', v_total);
end;
$$;
revoke all on function public.notify_regulars_about_task(uuid) from public, anon;
grant execute on function public.notify_regulars_about_task(uuid) to authenticated;
comment on function public.notify_regulars_about_task(uuid) is
  'Send to my regulars (migration 281): one notification per regular about an open task, through notify_helper_once. '
  'Up to 50 regulars a tap, 200 helper notices per poster a day; each regular is told once per task.';

-- ---- 4. the heart: remove someone from My regulars -------------------------------------------------------------

create or replace function public.remove_regular(p_worker uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception 'Sign in first' using errcode = 'P0001';
  end if;
  if p_worker is null or p_worker = v_me
     or not exists (select 1 from public.profiles p where p.id = p_worker) then
    raise exception 'That person is not one of your regulars' using errcode = 'P0001';
  end if;
  insert into public.regulars_removed (poster_id, worker_id) values (v_me, p_worker)
  on conflict (poster_id, worker_id) do update set created_at = now();
  return jsonb_build_object('removed', true);
end;
$$;
revoke all on function public.remove_regular(uuid) from public, anon;
grant execute on function public.remove_regular(uuid) to authenticated;
comment on function public.remove_regular(uuid) is
  'The heart on My regulars (migration 281): hides this helper from the list and from Send to my regulars until a newer finished job with them.';
