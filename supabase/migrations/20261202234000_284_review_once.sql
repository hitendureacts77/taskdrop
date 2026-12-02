-- 284 -- One review per person per task, and no silent re-posting.
--
-- Found by the owner on staging (2 Dec 2026): on a finished task the poster tapped Leave a review,
-- posted 5 stars, saw "Review posted", and the card still said Leave a review. Posting again said
-- "Review posted" again. The table already allowed one row per (task, author, side)
-- (unique (task_id, author_id, about_role), migration 001), but submit_review turned a second post into
-- a silent edit (on conflict do update), so every repeat looked like a new review. The owner: a person
-- reviews a task once.
--
-- What changes: submit_review refuses a second review by the same person for the same task with a
-- plain message ('You already reviewed this task'), raised as P0001 so the api passes the words to the
-- app. The same function serves both sides (poster rates worker, worker rates poster), so both are
-- guarded. A race between two taps is caught by the unique key and gets the same message.
--
-- Same inputs, same result row on the first review. Nothing is dropped or renamed.

create or replace function public.submit_review(
  p_task_id uuid,
  p_rating  smallint,
  p_comment text default null
)
returns public.reviews
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me       uuid := auth.uid();
  v_task     public.tasks;
  v_worker   uuid;
  v_subject  uuid;
  v_role     app_role;
  v_row      public.reviews;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'Rating must be between 1 and 5';
  end if;

  select * into v_task from public.tasks where id = p_task_id;
  if not found then
    raise exception 'Task not found';
  end if;

  select a.worker_id into v_worker
  from public.assignments a
  where a.task_id = p_task_id and a.status in ('started','released')
  order by a.created_at desc
  limit 1;

  if v_worker is null then
    raise exception 'This task has no worker to review yet';
  end if;

  -- Whoever is calling reviews the other side.
  if v_me = v_task.poster_id then
    v_subject := v_worker;
    v_role    := 'worker';
  elsif v_me = v_worker then
    v_subject := v_task.poster_id;
    v_role    := 'poster';
  else
    raise exception 'You were not part of this task';
  end if;

  -- Only a finished job can be reviewed.
  if v_task.status::text not in ('COMPLETED', 'AUTO_COMPLETED') then
    raise exception 'You can leave a review once the work is approved';
  end if;

  -- Once per person per task (migration 284).
  if exists (
    select 1 from public.reviews r
    where r.task_id = p_task_id and r.author_id = v_me and r.about_role = v_role
  ) then
    raise exception 'You already reviewed this task';
  end if;

  begin
    insert into public.reviews (task_id, author_id, subject_id, about_role, rating, comment)
    values (p_task_id, v_me, v_subject, v_role, p_rating, nullif(btrim(coalesce(p_comment, '')), ''))
    returning * into v_row;
  exception when unique_violation then
    -- Two taps at once: the second one lands here.
    raise exception 'You already reviewed this task';
  end;

  perform private.recompute_ratings(v_subject);

  return v_row;
end;
$$;
revoke all on function public.submit_review(uuid, smallint, text) from public;
revoke execute on function public.submit_review(uuid, smallint, text) from anon;
grant execute on function public.submit_review(uuid, smallint, text) to authenticated;
