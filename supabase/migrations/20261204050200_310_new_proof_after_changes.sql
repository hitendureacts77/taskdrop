-- 310: after "Ask for changes", Mark done needs NEW proof (owner decision, 3 Dec 2026: "yes").
--
-- The hole: request_revision (011, 291) sends the job back as REVISION_REQUESTED, but mark_work_done (057)
-- only checks that the worker has *some* proof row on the task. The app sends a proof row with every Mark
-- done, and after a changes request its form can still hold the words and files sent last time, so the same
-- proof went straight back to the poster, and a direct api call needed no new proof at all.
--
-- The fix, server-side:
--   * tasks.revision_requested_at: when the poster last asked for changes. Set only by request_revision
--     (no grant to authenticated, so nobody writes it directly; the 073 column guard is unchanged).
--     Parties only in supabase/functions/api/columns.ts and column_decisions.test.sql.
--   * request_revision: as in 291, plus `revision_requested_at = now()`.
--   * mark_work_done: as in 057, plus: on REVISION_REQUESTED, a proof row written after the request that
--     brings something new: a file not in any earlier proof of the task, or words different from every
--     earlier proof. Otherwise it is refused with P0001, the message the app shows, and DETAIL
--     NEW_PROOF_NEEDED (the code; passed on by the api like the wallet shortfall's detail).
--   * Jobs already waiting on changes when this runs get revision_requested_at = now(): the worker adds
--     one new photo or note before marking done again (staging only, fake data).
-- The earlier proof rows stay untouched and readable: they are the job's history.
-- Forward-only, idempotent. Grants unchanged (create or replace keeps them, 020/047).
-- supabase/tests/new_proof_after_changes.test.sql.

alter table public.tasks
  add column if not exists revision_requested_at timestamptz;

comment on column public.tasks.revision_requested_at is
  'When the poster last asked for changes (request_revision). Mark done on REVISION_REQUESTED needs proof written after it. Set by the database only.';

update public.tasks
   set revision_requested_at = now()
 where status = 'REVISION_REQUESTED'
   and revision_requested_at is null;

create or replace function public.request_revision(
  p_task_id uuid,
  p_note    text default null
)
returns public.tasks
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me   uuid := auth.uid();
  v_task public.tasks;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;

  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then
    raise exception 'Task not found';
  end if;
  if v_task.poster_id <> v_me then
    raise exception 'Only the poster can ask for changes';
  end if;
  if v_task.status <> 'WORK_DONE' then
    raise exception 'There is no submitted work to send back';
  end if;

  update public.tasks
     set status = 'REVISION_REQUESTED',
         -- The worker gets the review window back; the clock restarts from now.
         work_done_at = null,
         auto_complete_at = null,
         -- Mark done now needs proof written after this moment (310).
         revision_requested_at = now()
   where id = p_task_id
  returning * into v_task;

  if v_note is not null then
    begin
      insert into public.messages (task_id, sender_id, body)
      values (p_task_id, v_me, left('Changes asked: ' || v_note, 4000));
    exception when others then
      null;
    end;
  end if;

  return v_task;
end;
$$;

-- Marking done needs proof; after a changes request, new proof.
create or replace function public.mark_work_done(p_task_id uuid)
returns tasks
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_task public.tasks; v_days numeric;
begin
  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then raise exception 'Task not found'; end if;
  if not exists (select 1 from public.assignments
                  where task_id = p_task_id and worker_id = auth.uid() and status = 'started') then
    raise exception 'You are not the worker on this task';
  end if;
  if v_task.status not in ('TASK_STARTED','OVERDUE','REVISION_REQUESTED') then
    raise exception 'This task is not in progress';
  end if;
  if not exists (select 1 from public.task_proofs where task_id = p_task_id and worker_id = auth.uid()) then
    raise exception 'Add proof of work first: say what you did, with photos or documents';
  end if;
  -- After "Ask for changes": a proof not older than the request, with a file or words no other proof up to
  -- the request had. (A real request and the next proof are separate calls, so the earlier proof is always
  -- strictly older; ">=" and "o.id <> n.id" only matter when both happen in one transaction, as in tests.)
  if v_task.status = 'REVISION_REQUESTED' and not exists (
       select 1
         from public.task_proofs n
        where n.task_id = p_task_id
          and n.worker_id = auth.uid()
          and n.created_at >= coalesce(v_task.revision_requested_at, '-infinity'::timestamptz)
          and (
            not exists (select 1 from public.task_proofs o
                         where o.task_id = p_task_id
                           and o.id <> n.id
                           and o.created_at <= coalesce(v_task.revision_requested_at, '-infinity'::timestamptz)
                           and btrim(o.summary) = btrim(n.summary))
            or exists (select 1 from jsonb_array_elements(n.files) nf
                        where not exists (select 1 from public.task_proofs o, jsonb_array_elements(o.files) ef
                                           where o.task_id = p_task_id
                                             and o.id <> n.id
                                             and o.created_at <= coalesce(v_task.revision_requested_at, '-infinity'::timestamptz)
                                             and ef->>'path' = nf->>'path'))
          )
     ) then
    raise exception 'Add a new photo or note showing the changes'
      using errcode = 'P0001', detail = 'NEW_PROOF_NEEDED';
  end if;

  v_days := private.setting_num('review_window_days', 3);

  update public.tasks
     set status = 'WORK_DONE',
         work_done_at = now(),
         auto_complete_at = now() + (v_days || ' days')::interval
   where id = p_task_id
  returning * into v_task;

  return v_task;
end $function$;
