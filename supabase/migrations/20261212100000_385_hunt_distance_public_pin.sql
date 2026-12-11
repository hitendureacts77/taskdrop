-- 385 -- Hunt finds: a finder's distance is measured from the public (rounded) pin, never the poster's exact one.
--
-- Hole H84 (2.14 hunt round, 12 Dec 2026). hunt_finds_for_task (337) returned distance_km measured from the
-- poster's exact private pin (task_private) to every caller, finders included. hunt_send_find accepts any pin and
-- up to 3 finds per Hunt, so a finder could send 3 pins, read back 3 exact distances and work out where the poster
-- is to about 100 m. The public pin (tasks.loc_lat/loc_lng, 074) is rounded to about 1 km on purpose.
--
-- Now: the poster still sees the distance from their own exact pin; everyone else (a finder on their own find)
-- gets the distance from the public rounded pin, which they can already read. Nothing else in 337's body changes.
--
-- Add-only (create or replace) and safe to run twice.

create or replace function public.hunt_finds_for_task(p_task uuid)
returns table (
  id uuid, task_id uuid, finder_id uuid, finder_name text, finder_rating numeric, finder_rating_count integer,
  created_at timestamptz, status text, decided_at timestamptz, decline_reason text, asked_part text, asked_at timestamptz,
  distance_km numeric, has_photo boolean, has_place boolean, has_pin boolean, has_price boolean,
  mine boolean, unlocked boolean,
  photo_path text, place_name text, lat double precision, lng double precision, price_note text, note text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me     uuid := auth.uid();
  v_poster uuid;
  v_lat    double precision;
  v_lng    double precision;
  v_hold   public.task_holds;
  v_live   uuid;
  v_ended  timestamptz;
begin
  if v_me is null then
    raise exception 'Not signed in' using errcode = 'P0001';
  end if;
  -- 385: the exact pin only for the poster; anyone else measures from the public rounded pin.
  select t.poster_id,
         case when t.poster_id = v_me then coalesce(tp.loc_lat, t.loc_lat) else t.loc_lat end,
         case when t.poster_id = v_me then coalesce(tp.loc_lng, t.loc_lng) else t.loc_lng end
    into v_poster, v_lat, v_lng
    from public.tasks t
    left join public.task_private tp on tp.task_id = t.id
   where t.id = p_task and t.hunt_window is not null;
  if v_poster is null then
    return;
  end if;
  -- 337: the find whose payment is being waited for reads 'waiting' (it is 'pending' in the table, and is so again
  -- by itself when the hire ends unpaid). On a pending find, decided_at says when the last hire ended.
  v_hold := private.task_hold(p_task);
  if v_hold.status in ('awaiting_payment', 'held') then v_live := v_hold.id; end if;
  v_ended := private.hunt_hire_ended(p_task);

  return query
    select f.id, f.task_id, f.finder_id,
           p.display_name, p.worker_rating_avg::numeric, p.worker_rating_count::integer,
           f.created_at,
           case when f.status = 'pending' and f.hold_id = v_live then 'waiting' else f.status end,
           case when f.status = 'pending' then v_ended else f.decided_at end, f.decline_reason, f.asked_part, f.asked_at,
           private.hunt_km(v_lat, v_lng, f.lat, f.lng),
           f.photo_path is not null, f.place_name is not null, f.lat is not null, f.price_note is not null,
           f.finder_id = v_me,
           (f.finder_id = v_me or f.status = 'accepted'),
           case when f.finder_id = v_me or f.status = 'accepted' then f.photo_path end,
           case when f.finder_id = v_me or f.status = 'accepted' then f.place_name end,
           case when f.finder_id = v_me or f.status = 'accepted' then f.lat end,
           case when f.finder_id = v_me or f.status = 'accepted' then f.lng end,
           case when f.finder_id = v_me or f.status = 'accepted' then f.price_note end,
           case when f.finder_id = v_me or f.status = 'accepted' then f.note end
      from public.hunt_finds f
      left join public.profiles p on p.id = f.finder_id
     where f.task_id = p_task
       and (v_poster = v_me or f.finder_id = v_me)
     order by f.created_at;
end;
$$;

revoke all on function public.hunt_finds_for_task(uuid) from public, anon;
grant execute on function public.hunt_finds_for_task(uuid) to authenticated;
