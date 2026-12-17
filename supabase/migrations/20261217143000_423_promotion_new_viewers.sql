-- 423: accounts made in the last day fill at most half of the top shows one promotion aims for in a day
-- (settings.promotion_bidding.new_viewer_share, 0.5 of target_shows_day). Past that they still see the list, without a
-- new charge; everyone else is served as before. The price, the order and the other limits are unchanged.
--
-- Undo: supabase/undo/423_promotion_new_viewers.down.sql.

-- From 203.
create or replace function public.promoted_live(p_kind text, p_lat double precision, p_lng double precision,
                                                p_radius_km numeric, p_surface text default 'list',
                                                p_task_ids uuid[] default null)
returns table (task_id uuid, promotion_id uuid, poster_id uuid, top boolean, place integer)
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $fn$
#variable_conflict use_column
declare
  v_me      uuid := auth.uid();
  v_surface text := case when p_surface in ('list', 'home', 'map', 'search', 'alert', 'detail') then p_surface else 'other' end;
  v_ids     uuid[] := case when p_task_ids is null then null else p_task_ids[1:500] end;
  v_slots   integer := greatest(private.promo_cfg('top_slots', 2)::int, 0);
  v_floor   bigint := greatest(private.promo_cfg('floor_minor', 20)::bigint, 1);
  v_target  numeric := greatest(private.promo_cfg('target_shows_day', 100), 1);
  v_cap     integer := private.promo_cfg('viewer_top_per_day', 3)::int;
  v_repeat  interval := make_interval(mins => private.promo_cfg('repeat_minutes', 10)::int);
  v_day     timestamptz := private.promo_day_start();
  -- 423: an account is new for its first day.
  v_new     boolean := not exists (select 1 from public.profiles p
                                    where p.id = auth.uid() and p.created_at <= now() - interval '1 day');
  v_new_cap integer;
  v_top     uuid[] := '{}';
  r         record;
begin
  if v_me is null or p_kind not in ('request', 'service') then return; end if;
  v_new_cap := greatest(ceil(v_target * least(private.promo_cfg('new_viewer_share', 0.5), 1))::int, 1);
  -- One auction at a time per viewer, so two lists opening together cannot charge twice.
  perform pg_advisory_xact_lock(hashtextextended('promo-auction:' || v_me::text, 0));

  -- Places this viewer was shown in the last few minutes keep their place without a new charge.
  for r in
    select c.promotion_id
      from private.promo_candidates(v_me, p_kind, p_lat, p_lng, p_radius_km, v_ids) c
      join lateral (select e.created_at as at, e.place from public.ad_events e
                     where e.promotion_id = c.promotion_id and e.viewer_id = v_me and e.top
                       and e.kind = 'impression' and e.created_at > now() - v_repeat
                     order by e.created_at desc limit 1) h on true
     order by h.place nulls last, h.at desc
     limit v_slots
  loop
    v_top := v_top || r.promotion_id;
  end loop;

  -- One account cannot run up charges without end: past ad_impression_viewer_day charged top shows today,
  -- it still sees the list (and places it already has) but nothing new is charged.
  if coalesce(array_length(v_top, 1), 0) < v_slots
     and v_surface <> 'map'          -- the map has no top places: every promoted pin is bigger, nothing is charged
     and (select count(*) from public.ad_events e
           where e.viewer_id = v_me and e.top and e.kind = 'impression' and e.cost_minor > 0
             and e.created_at >= v_day) < private.setting_num('ad_impression_viewer_day', 300) then
    for r in
      with c as (
        select c.promotion_id, c.km, p,
               (select count(*) from public.ad_events e
                 where e.promotion_id = c.promotion_id and e.viewer_id = v_me and e.top
                   and e.kind = 'impression' and e.created_at >= v_day) as mine_today,
               (select count(*) from public.ad_events e
                 where e.promotion_id = c.promotion_id and e.top and e.kind = 'impression'
                   and e.created_at >= v_day) as top_today,
               (select count(*) from public.ad_events e
                 where e.promotion_id = c.promotion_id and e.top and e.kind = 'impression') as top_all,
               (select count(*) from public.ad_events e
                 where e.promotion_id = c.promotion_id and e.kind = 'click') as clicks
          from private.promo_candidates(v_me, p_kind, p_lat, p_lng, p_radius_km, v_ids) c
          join public.task_promotions p on p.id = c.promotion_id
         where not (c.promotion_id = any (v_top))
      ), b as (
        select c.*, t.o_allow, t.o_spent_today,
               least(t.o_allow - t.o_spent_today, (c.p).amount_minor - (c.p).spent_minor) as can_spend,
               -- Automatic bid: today's budget over the shows we aim for, halved when ahead of the clock.
               greatest(v_floor::numeric,
                        (t.o_allow / v_target)
                        * case when t.o_spent_today > t.o_allow * t.o_elapsed + t.o_allow * 0.1 then 0.5 else 1 end) as bid0,
               (case when c.km is null then 0.5 else 1 / (1 + c.km / 3) end)
               * (0.5 + 10 * least((c.clicks + 1)::numeric / (c.top_all + 20), 0.15)) as match
          from c cross join lateral private.promo_today(c.p) t
         where c.mine_today < v_cap
           -- 423: new accounts together fill at most their share of one promotion's day; the rest of it is kept for
           -- everyone else.
           and (not v_new or (
                 select count(*) from public.ad_events e
                   left join public.profiles vp on vp.id = e.viewer_id
                  where e.promotion_id = c.promotion_id and e.top and e.kind = 'impression' and e.cost_minor > 0
                    and e.created_at >= v_day
                    and (vp.id is null or vp.deleted_at is not null or vp.created_at > e.created_at - interval '1 day')
               ) < v_new_cap)
      ), e as (
        select b.*, least(b.bid0, b.can_spend::numeric) as bid
          from b where b.can_spend >= v_floor
      ), ranked as (
        select e.promotion_id, e.bid, e.match, e.can_spend,
               row_number() over w as rn,
               lead(e.bid * e.match) over w as next_score
          from e
        window w as (order by e.bid * e.match desc, e.top_today, e.km nulls last, e.promotion_id)
      )
      select ranked.promotion_id,
             least(ceil(ranked.bid)::bigint, ranked.can_spend,
                   greatest(v_floor, ceil(coalesce(ranked.next_score, 0) / ranked.match)::bigint)) as price
        from ranked
       where ranked.rn <= v_slots - coalesce(array_length(v_top, 1), 0)
       order by ranked.rn
    loop
      -- Charge only while the budget allows it (two viewers at the same moment cannot overspend).
      update public.task_promotions
         set spent_minor = spent_minor + r.price, updated_at = now()
       where id = r.promotion_id and spent_minor + r.price <= amount_minor;
      if found then
        insert into public.ad_events (promotion_id, task_id, viewer_id, kind, cost_minor, surface, top, place)
        select r.promotion_id, p.task_id, v_me, 'impression', r.price, v_surface, true,
               coalesce(array_length(v_top, 1), 0) + 1
          from public.task_promotions p where p.id = r.promotion_id;
        v_top := v_top || r.promotion_id;
        perform private.promo_tell_paused(r.promotion_id);
      end if;
    end loop;
  end if;

  for r in select c.* from private.promo_candidates(v_me, p_kind, p_lat, p_lng, p_radius_km, v_ids) c loop
    task_id := r.task_id; promotion_id := r.promotion_id; poster_id := r.poster_id;
    top := r.promotion_id = any (v_top);
    if top then
      place := array_position(v_top, r.promotion_id);
    else
      place := null;
    end if;
    return next;
  end loop;
end;
$fn$;
