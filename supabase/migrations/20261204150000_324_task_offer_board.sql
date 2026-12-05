-- 324: task_offer_board -- workers see the other offers on an open task (owner video notes, 4 Dec 2026, V08b).
--
-- The customer sees every offer on their task with its price. A worker deciding what to offer now sees the
-- same list, in a safe shape: each offer's price, when it was sent, the time it needs, and the worker's
-- name and rating. Nothing else leaves this function:
--
--   never the offer's message (it goes only to the customer), the proposed new date, a phone number,
--   a place, last seen, a worker id or an offer id.
--
-- The row rule on public.bids stays as it is (only the worker who sent an offer and the task's customer
-- may read the row). This security definer function is the one other way in, and it answers only when
-- all of these hold; otherwise it answers an empty list:
--
--   * the caller is signed in (guests get nothing; the api's guest door never runs it either);
--   * the task is an OPEN request (not a service listing, not a City Hunt: a Hunt takes finds, not
--     offers, and its finds stay private, migration 158);
--   * the caller may see the task: it is not hidden by moderation and the customer and the caller have
--     not blocked each other (the same rule as tasks_read, migration 297, for an open task); the
--     customer always may;
--   * while a Regulars head start runs (preferred_until, migration 134), only the caller's own offer
--     shows, so nobody learns what the regular offered before the task opens to everyone.
--
-- Offers from a deleted account, a suspended account (an open user_suspensions row) or someone the
-- caller has blocked, or who blocked the caller, are left out; the caller's own offer always shows.
-- Cheapest first (then oldest); at most 30 rows plus the caller's own offer if it is further down.
-- `total` counts every offer the caller may see, so the app can say "30 of 41".
--
-- Read through the api as the signed-in caller (op listTaskOffers), so the api's per-person read limit
-- applies like every other read. Executable by signed-in people only. Same rules as every migration
-- before Phase 9: only adds.

create or replace function public.task_offer_board(p_task uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_me    uuid := auth.uid();
  v_empty constant jsonb := jsonb_build_object('total', 0, 'offers', '[]'::jsonb);
  v_cap   constant int := 30;
  v_task  record;
  v_out   jsonb;
begin
  if v_me is null or p_task is null then
    return v_empty;
  end if;

  select t.id, t.poster_id, t.status, t.kind, t.hunt_window, t.hunt_until, t.preferred_until
    into v_task
    from public.tasks t
   where t.id = p_task;

  if not found
     or v_task.status <> 'OPEN'
     or v_task.kind <> 'request'
     or v_task.hunt_window is not null
     or v_task.hunt_until is not null then
    return v_empty;
  end if;

  if v_task.poster_id <> v_me
     and (private.task_is_hidden(p_task) or private.blocked_between(v_me, v_task.poster_id)) then
    return v_empty;
  end if;

  with visible as (
    select b.price_minor,
           b.created_at,
           b.time_limit_minutes,
           (b.worker_id = v_me) as mine,
           p.display_name,
           p.worker_rating_avg,
           p.worker_rating_count
      from public.bids b
      join public.profiles p on p.id = b.worker_id
     where b.task_id = p_task
       and p.deleted_at is null
       and (
             b.worker_id = v_me
             or (
                  not exists (select 1 from public.user_suspensions s
                               where s.user_id = b.worker_id and s.lifted_at is null)
                  and not private.blocked_between(v_me, b.worker_id)
                  and (v_task.poster_id = v_me
                       or v_task.preferred_until is null
                       or v_task.preferred_until <= now())
                )
           )
  ),
  ranked as (
    select v.*,
           row_number() over (order by v.price_minor, v.created_at) as rn,
           count(*) over () as total
      from visible v
  )
  select jsonb_build_object(
           'total', coalesce(max(r.total), 0),
           'offers', coalesce(
             jsonb_agg(
               jsonb_build_object(
                 'price_minor',         r.price_minor,
                 'created_at',          r.created_at,
                 'time_limit_minutes',  r.time_limit_minutes,
                 'mine',                r.mine,
                 'display_name',        r.display_name,
                 'worker_rating_avg',   r.worker_rating_avg,
                 'worker_rating_count', r.worker_rating_count
               ) order by r.rn
             ) filter (where r.rn <= v_cap or r.mine),
             '[]'::jsonb)
         )
    into v_out
    from ranked r;

  return coalesce(v_out, v_empty);
end;
$fn$;

comment on function public.task_offer_board(uuid) is
  'Workers see the other offers on an open request: price, sent at, time needed, name, rating. Never the message, ids, contacts or place (migration 324).';

revoke all on function public.task_offer_board(uuid) from public, anon;
grant execute on function public.task_offer_board(uuid) to authenticated, service_role;
