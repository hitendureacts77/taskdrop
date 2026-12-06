-- 333: the logic around a task (plan 1.36, owner 6 Dec 2026: "I want my app to be logically correct").
--
--   1. Repeat: the next copy keeps "per hour, day or month" and the Only on TaskDrop kind. Nothing is posted
--      again after a reported problem, or for a suspended customer. The notice no longer promises the last
--      worker "the first 10 minutes" (gone since 230). Repeat cannot be switched on a finished task: it did nothing.
--   2. An emergency alert is never held back by the fair test. In quiet hours it goes at once, only to people
--      seen in the last 30 minutes. If nobody was awake it may still go at 8 am, never after its time passed.
--   3. City Hunt under pay per task: no find can be accepted (lock_bid, 195), so no new Hunt, no new find and no
--      promotion of a Hunt. Hunts already posted stay readable. With the wallet flow nothing changes.
--   4. A paid promotion no longer ends when its task is hired, only when the task is finished or cancelled (or
--      its days are over). It is not shown while the task is not open. No money rule changes.
--   5. A worker hears when their UPI or bank is ready, not accepted or paused; customers waiting to pay hear
--      when it was not accepted. Only when the status really changes, so a repeated webhook tells nobody twice.
--   7. The worker of a cancelled task can read its chat until it is deleted, like the customer (215 promised
--      both). Not a worker who left, and not once the task opened again.
--   8. My numbers and streaks count what a worker really got from a split decision, not the full price.
--   9. "Send <worker> a task" also tells a worker with skills who was never hired by this customer.
--  10. Flash Drop alerts skip people who blocked the customer, or whom the customer blocked.
--      (6 and 11 of the same pass are in the app and the money function.)
--
-- Forward-only and additive: one new private column, three private functions; every public function keeps its
-- signature and grants.
-- ---------------------------------------------------------------- 1: repeat

create or replace function private.repeat_finished_task()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_step   interval := case new.repeat_every when 'month' then interval '1 month' else interval '7 days' end;
  v_due    timestamptz := coalesce(new.due_at, now()) + v_step;
  v_worker uuid := private.task_worker(new.id);
  v_where  public.task_private;
  v_new    uuid;
  v_told   uuid;
  -- A top-up raise can leave a total the count does not divide; the copy is then a price for the whole task.
  v_unit   text := case when new.price_unit <> 'task' and coalesce(new.price_qty, 0) > 0
                         and new.benchmark_minor % (new.price_qty * 100) = 0 then new.price_unit else 'task' end;
begin
  -- 333: never after a reported problem, and never for a suspended customer.
  if old.status = 'DISPUTED'
     or exists (select 1 from auth.users u where u.id = new.poster_id and u.banned_until > now()) then
    return new;
  end if;
  while v_due < now() + interval '2 hours' loop
    v_due := v_due + v_step;
  end loop;
  select * into v_where from public.task_private where task_id = new.id;

  -- Finishing a job must never fail because its next copy could not be posted.
  begin
    insert into public.tasks (
      poster_id, pillar, title, description, benchmark_minor, time_limit_minutes, flag,
      media_kind, media_path, media_seconds, loc_label, loc_lat, loc_lng, category, skills,
      difficulty, assignment_mode, due_at, milestones, kind, topup_pct, live_answer,
      repeat_every, repeated_from, preferred_worker_id, want_photos, photos_public,
      price_unit, price_qty, idea_kind
    ) values (
      new.poster_id, new.pillar, new.title, new.description, new.benchmark_minor, new.time_limit_minutes, 'none',
      new.media_kind, new.media_path, new.media_seconds, new.loc_label,
      coalesce(v_where.loc_lat, new.loc_lat), coalesce(v_where.loc_lng, new.loc_lng),
      new.category, new.skills, new.difficulty, 'bids', v_due, new.milestones, new.kind,
      new.topup_pct, new.live_answer, new.repeat_every, new.id, v_worker, new.want_photos, new.photos_public,
      v_unit, case when v_unit = 'task' then null else new.price_qty end, new.idea_kind
    ) returning id, preferred_worker_id into v_new, v_told;

    if v_where.address is not null then
      update public.task_private set address = v_where.address where task_id = v_new;
    end if;

    perform private.notify(new.poster_id, 'repeat_posted',
      'Posted again: "' || left(new.title, 60) || '"',
      'Your repeating task is up for ' || to_char(v_due at time zone 'Asia/Kolkata', 'Dy DD Mon, HH12:MI AM')
        || case when v_told is null then '. It is open to everyone.'
                else '. It is open to everyone, and we told the worker who did it last.' end,
      v_new);
  exception when others then
    raise warning 'repeat_finished_task: could not post again for task %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

create or replace function public.set_task_repeat(p_task_id uuid, p_every text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception 'Not signed in' using errcode = 'P0001';
  end if;
  if p_every is not null and p_every not in ('week', 'month') then
    raise exception 'Repeat every week or every month' using errcode = 'P0001';
  end if;
  update public.tasks
     set repeat_every = p_every
   where id = p_task_id and poster_id = v_me and crew_id is null
     and status not in ('COMPLETED', 'AUTO_COMPLETED', 'CANCELLED');  -- 333: a finished task's next copy has its own switch
  if not found then
    raise exception 'This task can no longer be changed' using errcode = 'P0001';
  end if;
  return p_every;
end;
$$;

-- ---------------------------------------------------------------- 2: emergency alerts

alter table private.task_alert_tasks add column if not exists emergency boolean not null default false;
comment on column private.task_alert_tasks.emergency is
  'Posted as an emergency (333). Kept here because the task loses its emergency flag when its time passes (331).';

create or replace function private.task_alerts_pick(p_task uuid)
returns table (user_id uuid, km numeric)
language sql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
  with t as (
    select * from public.tasks where id = p_task
  ), cfg as (
    select greatest(private.setting_num('task_alerts_radius_km', 10), 1)::numeric as radius,
           greatest(private.setting_num('task_alerts_active_days', 7), 1)::integer as days,
           least(greatest(private.setting_num('task_alerts_per_task', 10), 0), 50)::integer as per_task,
           least(greatest(private.setting_num('task_alerts_day_ceiling', 5), 0), 5)::integer as ceiling,
           private.ist_day_start() as day0,
           -- 333: at night only an emergency is sent, and only to people who are awake.
           (t.flag::text = 'emergency' and private.task_alerts_quiet_now()) as awake_only
      from t
  ), c as (
    select pr.id,
           pr.last_seen_at,
           case when t.loc_lat is null or t.loc_lng is null then null
                else private.hunt_km(t.loc_lat, t.loc_lng, pr.loc_lat, pr.loc_lng)::numeric end as km,
           (t.category is not null and exists (
              select 1 from public.assignments a join public.tasks t2 on t2.id = a.task_id
               where a.worker_id = pr.id and t2.category = t.category
                 and (a.status::text = 'released' or t2.status::text in ('COMPLETED', 'AUTO_COMPLETED')))) as did,
           (t.category is not null and exists (
              select 1 from public.bids b join public.tasks t2 on t2.id = b.task_id
               where b.worker_id = pr.id and t2.category = t.category and t2.id <> t.id)) as offered,
           ((t.category is not null and t.category = any (pr.skills))
             or (coalesce(t.skills, '{}') <> '{}' and pr.skills && t.skills)) as skill
      from t
     cross join cfg
      join public.profiles pr on pr.id <> t.poster_id
      left join public.notification_settings s on s.user_id = pr.id
     where pr.id is distinct from t.preferred_worker_id
       and pr.deleted_at is null
       and pr.last_seen_at > now() - make_interval(days => cfg.days)
       and (not cfg.awake_only or pr.last_seen_at > now() - interval '30 minutes')
       and (t.loc_lat is null or t.loc_lng is null
            or (pr.loc_lat is not null and pr.loc_lng is not null
                and abs(pr.loc_lat - t.loc_lat) < cfg.radius / 90.0
                and abs(pr.loc_lng - t.loc_lng) < cfg.radius / 80.0
                and private.hunt_km(t.loc_lat, t.loc_lng, pr.loc_lat, pr.loc_lng) <= cfg.radius))
       and coalesce(s.alerts_on, private.has_finished_task(pr.id))
       and (s.alerts_paused_until is null or s.alerts_paused_until <= now())
       and not exists (select 1 from auth.users u where u.id = pr.id and u.banned_until > now())
       and not private.blocked_between(pr.id, t.poster_id)
       and not exists (select 1 from public.bids b where b.task_id = t.id and b.worker_id = pr.id)
       and not exists (select 1 from private.task_alert_log l where l.task_id = t.id and l.user_id = pr.id)
       and (select count(*) from private.task_alert_log l where l.user_id = pr.id and l.sent_at >= cfg.day0)
           < least(coalesce(s.alerts_per_day, 3), cfg.ceiling)
  )
  select c.id, round(c.km, 1)
    from c cross join cfg
   where c.did or c.offered or c.skill
   order by (c.did::int * 3 + c.offered::int + c.skill::int
             + case when c.km is null then 0 else greatest(0, 1 - c.km / cfg.radius) end
             + case when c.last_seen_at > now() - interval '5 minutes' then 1 else 0 end) desc,
            c.last_seen_at desc
   limit (select per_task from cfg);
$fn$;

create or replace function private.task_alerts_run(p_task uuid)
returns uuid[]
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  v_task  public.tasks;
  v_state text;
  v_quiet boolean;
  v_ids   uuid[] := '{}';
  v_id    uuid;
  v_title text;
  v_area  text;
  v_where text;
  v_emergency boolean;
  r       record;
begin
  v_quiet := private.task_alerts_quiet_now();
  select * into v_task from public.tasks where id = p_task;
  if not found or v_task.kind <> 'request' then
    return v_ids;
  end if;
  select state, emergency into v_state, v_emergency from private.task_alert_tasks where task_id = p_task for update;
  v_emergency := coalesce(v_emergency, false) or v_task.flag::text = 'emergency';

  if v_task.status::text <> 'OPEN' then
    if v_state = 'waiting' then
      update private.task_alert_tasks set state = 'closed', decided_at = now() where task_id = p_task;
    end if;
    return v_ids;
  end if;

  if v_state is null then
    -- Decided once, when the task is first seen.
    if not private.task_alerts_switch_on() then
      insert into private.task_alert_tasks (task_id, posted_at, state) values (p_task, v_task.created_at, 'off');
      return v_ids;
    end if;
    if v_task.flash_until is not null or coalesce(v_task.crew_slot, 1) > 1 then
      insert into private.task_alert_tasks (task_id, posted_at, state) values (p_task, v_task.created_at, 'skipped');
      return v_ids;
    end if;
    -- 333: an emergency is never in the fair-test group.
    if not v_emergency and random() * 100 < least(greatest(private.setting_num('task_alerts_holdback_pct', 10), 0), 50) then
      insert into private.task_alert_tasks (task_id, posted_at, state) values (p_task, v_task.created_at, 'held_back');
      return v_ids;
    end if;
    insert into private.task_alert_tasks (task_id, posted_at, state, emergency)
    values (p_task, v_task.created_at, case when v_quiet then 'waiting' else 'none' end, v_emergency);
    if v_quiet and not v_emergency then  -- 333: an emergency goes out now, to people who are awake
      return v_ids;
    end if;
  elsif v_state = 'waiting' then
    if v_quiet then
      return v_ids;
    end if;
    if not private.task_alerts_switch_on() then
      update private.task_alert_tasks set state = 'off', decided_at = now() where task_id = p_task;
      return v_ids;
    end if;
    -- 333: an emergency whose time has passed is not news in the morning.
    if v_emergency and (v_task.due_lapsed_at is not null
                        or coalesce(v_task.due_at, v_task.created_at + interval '2 hours') <= now()) then
      update private.task_alert_tasks set state = 'closed', decided_at = now() where task_id = p_task;
      return v_ids;
    end if;
  else
    return v_ids;  -- already decided
  end if;

  v_title := left(btrim(v_task.title), 60);
  v_area := private.guest_area_label(v_task.loc_label);
  for r in select * from private.task_alerts_pick(p_task) loop
    v_where := case
      when r.km is null then ''
      else coalesce(' in ' || nullif(v_area, 'Remote'), '') || ', '
           || case when r.km < 1 then 'less than 1 km away' else round(r.km)::integer || ' km away' end
    end;
    insert into public.notifications (user_id, kind, title, body, task_id)
    values (r.user_id, 'task_alert',
            case when v_task.flag::text = 'emergency' then
                   case when r.km is null then 'Emergency: online task' else 'Emergency near you' end
                 when r.km is null then 'New online task for you' else 'New task near you' end,
            '"' || v_title || '"' || v_where
              || case when v_task.flag::text = 'emergency' then '. They need help now. Open it to send your offer.'
                      else '. Open it to send your offer.' end,
            p_task)
    returning id into v_id;
    insert into private.task_alert_log (task_id, user_id, notification_id)
    values (p_task, r.user_id, v_id)
    on conflict (task_id, user_id) do nothing;
    v_ids := v_ids || v_id;
  end loop;

  update private.task_alert_tasks
     -- 333: an emergency nobody was awake for stays waiting; the morning sends it only if its time has not passed.
     set state = case when cardinality(v_ids) > 0 then 'sent' when v_quiet then 'waiting' else 'none' end,
         alerted = cardinality(v_ids),
         decided_at = now()
   where task_id = p_task;
  return v_ids;
end;
$fn$;

-- ---------------------------------------------------------------- 3: City Hunt waits while pay per task is on

create or replace function private.shape_hunt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_needs text[];
  v_until timestamptz;
begin
  if new.hunt_window is null then
    new.hunt_until := null;
    new.hunt_needs := null;
    return new;
  end if;

  -- 333: under pay per task no find can be accepted (lock_bid, 195), so no new Hunt starts.
  if private.plan_b_on() then
    raise exception 'Hunts are paused for now. Post it as a normal task and workers will send you offers.' using errcode = 'P0001';
  end if;

  if new.hunt_window not in ('2h', 'today', '3d') then
    raise exception 'Pick how long the Hunt runs: 2 hours, today or 3 days' using errcode = 'P0001';
  end if;
  if new.kind is distinct from 'request' then
    raise exception 'Only a request can be a Hunt' using errcode = 'P0001';
  end if;
  if new.flash_until is not null
     or new.assignment_mode::text = 'auto'
     or new.crew_id is not null
     or new.repeat_every is not null
     or new.preferred_worker_id is not null
     or coalesce(new.live_answer, false) then
    raise exception 'A Hunt cannot be combined with Flash Drop, Auto-hire, Crew, Repeat, Regulars or Live answer'
      using errcode = 'P0001';
  end if;

  select coalesce(array_agg(distinct n order by n), '{}'::text[]) into v_needs
    from unnest(coalesce(new.hunt_needs, '{}'::text[])) n;
  if cardinality(v_needs) = 0 or not (v_needs <@ array['photo', 'place', 'pin', 'price']::text[]) then
    raise exception 'Choose what a find must show: a photo, the place name, a pin or the price' using errcode = 'P0001';
  end if;
  if 'pin' = any (v_needs) and (new.loc_lat is null or new.loc_lng is null) then
    raise exception 'A pin on the map needs a task at a place' using errcode = 'P0001';
  end if;

  v_until := case new.hunt_window
    when '2h' then now() + interval '2 hours'
    when '3d' then now() + interval '3 days'
    else (((now() at time zone 'Asia/Kolkata')::date + time '23:59') at time zone 'Asia/Kolkata')
  end;
  -- "Today" posted in the last minutes of the day still gets a short window.
  v_until := greatest(v_until, now() + interval '15 minutes');

  new.hunt_needs := v_needs;
  new.hunt_until := v_until;
  -- The Hunt's deadline is its end, so every open-task list (signed in or guest) drops it then.
  new.due_at := v_until;
  return new;
end;
$$;

create or replace function public.hunt_send_find(
  p_task       uuid,
  p_photo_path text,
  p_place_name text,
  p_lat        double precision,
  p_lng        double precision,
  p_price_note text,
  p_note       text
)
returns public.hunt_finds
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me    uuid := auth.uid();
  v_task  public.tasks;
  v_photo text := nullif(btrim(coalesce(p_photo_path, '')), '');
  v_place text := left(nullif(btrim(coalesce(p_place_name, '')), ''), 120);
  v_price text := left(nullif(btrim(coalesce(p_price_note, '')), ''), 60);
  v_note  text := left(nullif(btrim(coalesce(p_note, '')), ''), 300);
  v_row   public.hunt_finds;
begin
  if v_me is null then
    raise exception 'Not signed in' using errcode = 'P0001';
  end if;
  -- Locked, so the count below and an accept running at the same moment cannot cross.
  select * into v_task from public.tasks where id = p_task for update;
  if not found or v_task.hunt_window is null then
    raise exception 'That Hunt is no longer available' using errcode = 'P0001';
  end if;
  -- 333: a find that cannot be accepted or paid is not taken.
  if private.plan_b_on() then
    raise exception 'Hunts are paused for now, so this one is not taking finds.' using errcode = 'P0001';
  end if;
  perform private.hunt_assert_finder(v_me, v_task);
  if v_task.status <> 'OPEN' then
    raise exception 'This Hunt is closed' using errcode = 'P0001';
  end if;
  if v_task.hunt_until <= now() then
    raise exception 'This Hunt has ended, so it no longer takes finds' using errcode = 'P0001';
  end if;
  if (select count(*) from public.hunt_finds f where f.task_id = p_task and f.finder_id = v_me) >= 3 then
    raise exception 'You can send up to 3 finds on one Hunt' using errcode = 'P0001';
  end if;

  if (p_lat is null) <> (p_lng is null)
     or (p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180)) then
    raise exception 'That pin could not be used. Try again where you stand.' using errcode = 'P0001';
  end if;

  -- The photo must be the finder's own finished upload, in private storage.
  if v_photo is not null then
    if v_photo like 'media:%' then
      if not exists (select 1 from public.media m
                      where 'media:' || m.id::text = v_photo
                        and m.owner = v_me and m.status = 'attached' and m.kind = 'image' and m.purpose = 'proof') then
        raise exception 'That photo could not be used. Take it again.' using errcode = 'P0001';
      end if;
    elsif v_photo not like v_me::text || '/%' or position('..' in v_photo) > 0
          or not exists (select 1 from storage.objects o where o.bucket_id = 'task-media' and o.name = v_photo) then
      raise exception 'That photo could not be used. Take it again.' using errcode = 'P0001';
    end if;
  end if;

  if 'photo' = any (v_task.hunt_needs) and v_photo is null then
    raise exception 'This Hunt needs a photo taken now' using errcode = 'P0001';
  end if;
  if v_photo is null and v_place is null and p_lat is null and v_price is null then
    raise exception 'Add at least a photo, the place name, a pin or the price' using errcode = 'P0001';
  end if;

  insert into public.hunt_finds (task_id, finder_id, photo_path, place_name, lat, lng, price_note, note)
  values (p_task, v_me, v_photo, v_place, p_lat, p_lng, v_price, v_note)
  returning * into v_row;

  -- Sending a find counts as looking.
  insert into public.hunt_lookers (task_id, user_id) values (p_task, v_me)
  on conflict (task_id, user_id) do nothing;

  perform private.notify(v_task.poster_id, 'hunt_find', 'New find on your Hunt',
    'For ' || private.label(v_task.title) || '. Open it to check the find. You pay only if you accept it.',
    v_task.id);
  return v_row;
end;
$$;

create or replace function public.start_promotion(
  p_task_id uuid,
  p_days integer,
  p_amount_minor bigint
)
returns public.task_promotions
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_me   uuid := auth.uid();
  v_task public.tasks;
  v_row  public.task_promotions;
  v_day  bigint;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;
  if p_days is null or p_days < 1 or p_days > 30 then
    raise exception 'Choose between 1 and 30 days';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'Choose a budget';
  end if;
  if not (p_days = any (private.promo_lengths())) then
    raise exception 'That campaign length is not offered';
  end if;
  v_day := p_amount_minor / p_days;
  if p_amount_minor % p_days <> 0 or v_day % 100 <> 0
     or v_day < private.promo_cfg('min_day_minor', 2000) or v_day > private.promo_cfg('max_day_minor', 100000) then
    raise exception 'That budget is not offered';
  end if;

  select * into v_task from public.tasks where id = p_task_id;
  if not found then
    raise exception 'That task no longer exists';
  end if;
  if v_task.poster_id <> v_me then
    raise exception 'That is not your task';
  end if;
  if v_task.status::text <> 'OPEN' then
    raise exception 'Only an open post can be promoted';
  end if;
  if v_task.hunt_window is not null and private.plan_b_on() then  -- 333
    raise exception 'Hunts are paused for now, so this one cannot be promoted';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('promo-start:' || p_task_id::text, 0));

  -- A payment page left open for 30 minutes no longer blocks the post.
  update public.task_promotions
     set status = 'cancelled', settled_at = now(), updated_at = now()
   where task_id = p_task_id and status = 'pending' and payment_id is null
     and not private.promotion_is_paid(task_promotions.id)
     and created_at <= now() - interval '30 minutes';

  select * into v_row from public.task_promotions
   where task_id = p_task_id and status in ('pending', 'active')
   order by created_at desc limit 1;
  if found then
    -- Asking again for the same thing while paying is not a second campaign.
    if v_row.status = 'pending' and v_row.days = p_days and v_row.amount_minor = p_amount_minor then
      return v_row;
    end if;
    raise exception 'This task already has a campaign running';
  end if;

  insert into public.task_promotions (task_id, user_id, amount_minor, days, day_budget_minor)
  values (p_task_id, v_me, p_amount_minor, p_days, v_day)
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function private.promo_candidates(p_viewer uuid, p_kind text, p_lat double precision,
                                                    p_lng double precision, p_radius_km numeric, p_task_ids uuid[])
returns table (promotion_id uuid, task_id uuid, poster_id uuid, km numeric)
language sql stable security definer
set search_path to 'public', 'pg_temp'
as $fn$
  select p.id, p.task_id, t.poster_id,
         case when t.loc_lat is null or p_lat is null or p_lng is null then null
              else round(private.hunt_km(p_lat, p_lng, t.loc_lat, t.loc_lng)::numeric, 1) end
    from public.task_promotions p
    join public.tasks t on t.id = p.task_id
   where p_kind in ('request', 'service')
     and t.kind::text = p_kind
     and p.status = 'active' and p.starts_at <= now()
     and p.amount_minor - p.spent_minor >= greatest(private.promo_cfg('floor_minor', 20)::bigint, 1)   -- money for one more show
     and now() < private.promo_last_end(p)
     and t.status::text = 'OPEN'
     and (t.hunt_window is null or not private.plan_b_on())   -- 333: a paused Hunt takes no finds
     and t.poster_id is distinct from p_viewer
     and p.user_id is distinct from p_viewer
     and not private.blocked_between(p_viewer, t.poster_id)
     and (p_task_ids is null or t.id = any (p_task_ids))
     and (t.loc_lat is null
          or (p_lat is not null and p_lng is not null
              and private.hunt_km(p_lat, p_lng, t.loc_lat, t.loc_lng) <= least(greatest(coalesce(p_radius_km, 10), 1), 100)))
   order by p.starts_at
   limit 200;
$fn$;

-- ---------------------------------------------------------------- 4: a hire does not end a paid promotion

create or replace function public.settle_finished_campaigns()
returns integer
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $fn$
declare v_id uuid; v_n integer := 0;
begin
  update public.task_promotions p
     set status = 'cancelled', ends_at = least(p.ends_at, now()), updated_at = now()
    from public.tasks t
   where t.id = p.task_id and p.status = 'active' and now() < private.promo_last_end(p)
     -- 333: a hire can still fall through (never paid, or the worker leaves). It is not shown meanwhile.
     and t.status::text in ('COMPLETED', 'AUTO_COMPLETED', 'CANCELLED');

  for v_id in
    select p.id from public.task_promotions p
     where p.settled_at is null
       and (p.status = 'cancelled'
            or (p.status = 'active'
                and (p.ends_at is null or p.spent_minor >= p.amount_minor or now() >= private.promo_last_end(p))))
     order by p.ends_at
  loop
    perform private.settle_campaign(v_id);
    v_n := v_n + 1;
  end loop;

  for v_id in
    select id from public.task_promotions
     where status = 'active' and alerted_at is null and ends_at > now()
       and exists (select 1 from public.tasks t where t.id = task_promotions.task_id and t.status::text = 'OPEN')
     order by starts_at limit 50
  loop
    perform private.promo_alert(v_id);
  end loop;

  return v_n;
end;
$fn$;

-- ---------------------------------------------------------------- 5: the worker's UPI or bank changed status

create or replace function private.payee_status_told(p_worker uuid, p_status text)
returns void
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  r record;
begin
  if p_status = 'active' then
    perform private.notify(p_worker, 'payee_status', 'Your UPI or bank is ready',
      'Razorpay checked your details. Customers can pay you now.');
  elsif p_status = 'rejected' then
    perform private.notify(p_worker, 'payee_status', 'Your UPI or bank was not accepted',
      'Razorpay could not accept your details. Open your wallet to check them and try again. Customers cannot pay you until then.');
    for r in
      select h.task_id, h.poster_id, t.title
        from public.task_holds h join public.tasks t on t.id = h.task_id
       where h.worker_id = p_worker and h.status = 'awaiting_payment'
         and (h.expires_at is null or h.expires_at > now())
         and not exists (select 1 from public.task_funds f where f.hold_id = h.id)
    loop
      perform private.notify(r.poster_id, 'payee_waiting', 'You cannot pay yet',
        'The UPI or bank of ' || private.who(p_worker, 'your worker') || ' was not accepted, so '
          || private.label(r.title) || ' cannot be paid yet. We asked them to fix it. You can wait or pick someone else.',
        r.task_id);
    end loop;
  elsif p_status = 'suspended' then
    perform private.notify(p_worker, 'payee_status', 'Payments to you are paused',
      'Razorpay paused your UPI or bank, so customers cannot pay you for now. Open your wallet to see more.');
  end if;
end;
$$;
revoke all on function private.payee_status_told(uuid, text) from public, anon, authenticated;

create or replace function public.plan_b_payee_status(p_provider text, p_account_id text, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  r record;
begin
  perform private.assert_service();
  if p_status not in ('pending', 'active', 'rejected', 'suspended') then raise exception 'Unknown payee status'; end if;
  for r in
    select a.user_id, a.status from public.payout_accounts a
     where a.provider = p_provider and a.provider_account_id = p_account_id
     for update
  loop
    update public.payout_accounts
       set status = p_status, status_note = left(p_note, 200), updated_at = now()
     where user_id = r.user_id;
    -- 333: only a real change is told; the payment company sends the same webhook more than once.
    continue when r.status is not distinct from p_status;
    perform private.payee_status_told(r.user_id, p_status);
    -- 282: posters waiting to pay this worker can pay now.
    if p_status = 'active' then
      perform private.plan_b_tell_waiting_posters(r.user_id);
    end if;
  end loop;
end;
$$;

create or replace function public.plan_b_save_payee(p_user uuid, p_provider text, p_account_id text,
                                                    p_status text, p_method text, p_hint text, p_note text default null)
returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_old      text;
  v_old_acc  text;
  v_old_hint text;
  v_ready    boolean;
begin
  perform private.assert_service();
  select a.status, a.provider_account_id, a.method_hint into v_old, v_old_acc, v_old_hint
    from public.payout_accounts a where a.user_id = p_user for update;
  v_ready := private.payee_ready(p_user);
  insert into public.payout_accounts as a (user_id, provider, provider_account_id, status, method, method_hint, status_note)
  values (p_user, p_provider, p_account_id, p_status, p_method, left(p_hint, 24), left(p_note, 200))
  on conflict (user_id) do update
    set provider = excluded.provider, provider_account_id = excluded.provider_account_id,
        status = excluded.status, method = coalesce(excluded.method, a.method),
        method_hint = coalesce(excluded.method_hint, a.method_hint),
        status_note = excluded.status_note, updated_at = now();
  -- 333: working details were replaced. The owner of the account always hears it, in case it was someone else.
  if v_old = 'active'
     and (v_old_acc is distinct from p_account_id or (p_hint is not null and v_old_hint is distinct from left(p_hint, 24))) then
    perform private.notify(p_user, 'payee_status', 'Your UPI or bank details were changed',
      'Money for new tasks will go to ' || coalesce(nullif(left(p_hint, 24), ''), 'the new details')
        || '. If you did not do this, contact TaskDrop support now.');
  end if;
  -- 333: ready later than the first set-up (it was being checked, not accepted or paused): tell the worker.
  if p_status = 'active' and v_old is not null and v_old <> 'active' then
    perform private.payee_status_told(p_user, p_status);
  end if;
  -- 282: posters waiting to pay this worker can pay now (333: not again when they already could).
  if p_status = 'active' and not v_ready then
    perform private.plan_b_tell_waiting_posters(p_user);
  end if;
end;
$$;

-- ---------------------------------------------------------------- 7: the chat of a cancelled task

-- The worker a task was with when it was cancelled. A task that opened again (the worker left, or the hire was never
-- paid) has no locked offer any more, so nobody matches.
create or replace function private.cancelled_task_worker(p_task uuid)
returns uuid
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select a.worker_id
    from public.tasks t
    join public.assignments a on a.task_id = t.id and a.bid_id = t.locked_bid_id
   where t.id = p_task and t.status = 'CANCELLED'
   order by a.created_at desc
   limit 1
$$;
revoke all on function private.cancelled_task_worker(uuid) from public, anon, authenticated;

create or replace function private.can_read_task_message(p_task_id uuid, p_created_at timestamptz, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select exists (
    select 1 from public.tasks t
     where t.id = p_task_id and t.poster_id = p_user
  ) or exists (
    select 1 from public.assignments a
     where a.task_id = p_task_id
       and a.worker_id = p_user
       -- 333: also the worker of a cancelled task, until the chat is deleted (215).
       and (a.status in ('assigned', 'started', 'released') or private.cancelled_task_worker(p_task_id) = p_user)
       and a.created_at <= p_created_at
  );
$$;

-- Only the chat's photos use this one (can_read_task_media); writing is can_send_task_message (215).
create or replace function private.can_use_task_thread(p_task_id uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.tasks t
    where t.id = p_task_id and t.poster_id = p_user
  ) or exists (
    select 1 from public.assignments a
    where a.task_id = p_task_id
      and a.worker_id = p_user
      and (a.status in ('assigned', 'started', 'released') or private.cancelled_task_worker(p_task_id) = p_user)  -- 333
  );
$$;

create or replace function private.task_chat_state(p_task uuid, p_user uuid)
returns table (task_id uuid, state text, can_send boolean, reason text, closes_at timestamptz, delete_after timestamptz)
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_status text;
  v_poster uuid;
  v_end    timestamptz;
begin
  select t.status::text, t.poster_id into v_status, v_poster from public.tasks t where t.id = p_task;
  if v_status is null or p_user is null
     or not (v_poster = p_user
             or exists (select 1 from public.assignments a
                         where a.task_id = p_task and a.worker_id = p_user
                           and a.status in ('assigned', 'started', 'released'))
             or (v_status = 'CANCELLED' and coalesce(private.cancelled_task_worker(p_task) = p_user, false))) then  -- 333
    return query select p_task, 'closed'::text, false, 'not_participant'::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_status in ('LOCKED', 'TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED', 'DISPUTED') then
    return query select p_task, 'open'::text, true, null::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_status = 'OPEN' then
    return query select p_task, 'closed'::text, false, 'not_locked'::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  v_end := private.task_chat_ended_at(p_task);
  if v_status = 'CANCELLED' then
    return query select p_task, 'closed'::text, false, 'cancelled'::text, v_end, v_end + private.chat_grace();
    return;
  end if;

  -- COMPLETED or AUTO_COMPLETED
  if now() < v_end + private.chat_grace() then
    return query select p_task, 'closing'::text, true, null::text, v_end + private.chat_grace(), v_end + private.chat_grace();
  else
    return query select p_task, 'closed'::text, false, 'window_ended'::text, v_end + private.chat_grace(), v_end + private.chat_grace();
  end if;
end;
$$;

-- ---------------------------------------------------------------- 8: what a split decision really paid

create or replace function public.my_stats(p_role text default 'worker')
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_me  uuid := auth.uid();
  v_out jsonb;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;
  if p_role not in ('worker', 'poster') then
    raise exception 'Ask for worker or poster numbers';
  end if;

  if p_role = 'poster' then
    select jsonb_build_object(
      'role', 'poster',
      -- What they have spent, and what is still committed.
      'spentMinor', coalesce((
        select sum(t.locked_minor) from public.tasks t
         where t.poster_id = v_me and t.status in ('COMPLETED', 'AUTO_COMPLETED')
      ), 0),
      'escrowHeldMinor', coalesce((
        select sum(a.escrow_minor) from public.assignments a
          join public.tasks t on t.id = a.task_id
         where t.poster_id = v_me and a.status in ('assigned', 'started')
      ), 0),
      'posted', (select count(*) from public.tasks t where t.poster_id = v_me),
      'open', (select count(*) from public.tasks t
                where t.poster_id = v_me and t.status = 'OPEN'),
      'live', (select count(*) from public.tasks t
                where t.poster_id = v_me
                  and t.status in ('LOCKED','TASK_STARTED','OVERDUE','WORK_DONE','REVISION_REQUESTED')),
      'completed', (select count(*) from public.tasks t
                     where t.poster_id = v_me and t.status in ('COMPLETED','AUTO_COMPLETED')),
      'cancelled', (select count(*) from public.tasks t
                     where t.poster_id = v_me and t.status = 'CANCELLED'),
      -- How much interest their requests attract. A poster whose tasks get no
      -- quotes needs to know that, and needs to know it from the app.
      'quotesReceived', coalesce((
        select count(*) from public.bids b
          join public.tasks t on t.id = b.task_id
         where t.poster_id = v_me
      ), 0),
      'rating', (select round(p.poster_rating_avg, 2) from public.profiles p where p.id = v_me),
      'ratingCount', (select p.poster_rating_count from public.profiles p where p.id = v_me)
    ) into v_out;
  else
    select jsonb_build_object(
      'role', 'worker',
      -- Earned is what actually reached them, after commission. Only the paid assignment (B67).
      -- 333: a split decision paid only a part, and that part is written down.
      'earnedMinor', coalesce((
        select sum(coalesce(
                 (select d.worker_paid_minor from public.dispute_decisions d
                   where d.task_id = t.id and d.outcome = 'split' order by d.created_at desc limit 1),
                 round(t.locked_minor * (1 - private.setting_num('worker_commission_pct', 0.20)))))
          from public.tasks t
          join public.assignments a on a.task_id = t.id
         where a.worker_id = v_me
           and a.status = 'released'
           and t.status in ('COMPLETED', 'AUTO_COMPLETED')
      ), 0),
      'clearingMinor', coalesce((
        select w.clearing_minor from public.wallets w where w.user_id = v_me
      ), 0),
      'availableMinor', coalesce((
        select w.balance_minor from public.wallets w where w.user_id = v_me
      ), 0),
      'withdrawnMinor', coalesce((
        select sum(o.amount_minor) from public.payouts o
         where o.user_id = v_me and o.status = 'paid'
      ), 0),
      'quotesPlaced', (select count(*) from public.bids b where b.worker_id = v_me),
      'quotesWon', (select count(*) from public.assignments a where a.worker_id = v_me),
      'jobsLive', (select count(*) from public.assignments a
                    where a.worker_id = v_me and a.status in ('assigned','started')),
      'jobsDone', (select count(*) from public.assignments a
                    join public.tasks t on t.id = a.task_id
                   where a.worker_id = v_me and a.status = 'released'
                     and t.status in ('COMPLETED','AUTO_COMPLETED')),
      'rating', (select round(p.worker_rating_avg, 2) from public.profiles p where p.id = v_me),
      'ratingCount', (select p.worker_rating_count from public.profiles p where p.id = v_me)
    ) into v_out;
  end if;

  return v_out;
end;
$$;

create or replace function public.my_streaks()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_week  timestamptz := date_trunc('week', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_cut   numeric := private.setting_num('worker_commission_pct', 0.10);
  v_out   jsonb;
begin
  if v_me is null then
    raise exception 'Not signed in' using errcode = 'P0001';
  end if;
  with done as (
    select t.*, a.worker_id,
           -- 333: a split decision paid only a part.
           coalesce((select d.worker_paid_minor from public.dispute_decisions d
                      where d.task_id = t.id and d.outcome = 'split' order by d.created_at desc limit 1),
                    round(t.locked_minor * (1 - v_cut))) as got_minor
      from public.assignments a
      join public.tasks t on t.id = a.task_id
     where a.worker_id = v_me and a.status = 'released'
       and t.status in ('COMPLETED', 'AUTO_COMPLETED')
  ), ordered as (
    select (d.due_at is null or d.work_done_at is null or d.work_done_at <= d.due_at) as on_time,
           row_number() over (order by coalesce(d.work_done_at, d.completed_at) desc nulls last) as rn
      from done d
  )
  select jsonb_build_object(
    'weekStart', v_week,
    'weekEarnedMinor', coalesce((select sum(d.got_minor) from done d where d.completed_at >= v_week), 0),
    'weekJobs', (select count(*) from done d where d.completed_at >= v_week),
    'weeklyGoalMinor', (select p.weekly_goal_minor from public.profiles p where p.id = v_me),
    'onTimeStreak', coalesce((select min(o.rn) - 1 from ordered o where not o.on_time), (select count(*) from ordered)),
    'jobsDone', (select count(*) from done),
    'earlyStarts', (select count(*) from done d
                     where d.started_at is not null
                       and (d.started_at at time zone 'Asia/Kolkata')::time < time '08:00'),
    'fiveStars', (select count(*) from public.reviews r
                   where r.subject_id = v_me and r.about_role = 'worker' and r.rating = 5),
    'crewJobs', (select count(*) from done d where d.crew_id is not null),
    'liveAnswers', (select count(*) from done d where d.live_answer),
    'photoJobs', (select count(*) from done d where d.want_photos)
  ) into v_out;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------- 9: who a customer may tell about a task

-- The old rule (230): someone this customer hired before, or who has an open service.
create or replace function private.hired_or_listed(p_poster uuid, p_worker uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.assignments a
                   join public.tasks t on t.id = a.task_id
                  where t.poster_id = p_poster and a.worker_id = p_worker)
      or exists (select 1 from public.tasks s
                  where s.poster_id = p_worker and s.kind = 'service' and s.status = 'OPEN');
$$;
revoke all on function private.hired_or_listed(uuid, uuid) from public, anon, authenticated;

-- 333: "Send <worker> a task" on the map and on a profile is offered for every worker with skills, so a set-up
-- account with a skill counts too. It is one message per new task (the daily post limit caps it).
create or replace function private.can_notify_helper(p_poster uuid, p_worker uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_poster is not null and p_worker is not null and p_worker <> p_poster
     and not private.blocked_between(p_poster, p_worker)
     and not exists (select 1 from auth.users u where u.id = p_worker and u.banned_until > now())
     and exists (select 1 from public.profiles p
                  where p.id = p_worker and p.deleted_at is null
                    and ((p.onboarded_at is not null and cardinality(p.skills) > 0)
                         or private.hired_or_listed(p_poster, p_worker)));
$$;

-- Telling people about a task that is already open keeps the old rule: it has no daily limit.
create or replace function public.notify_helper_about_task(p_task uuid, p_worker uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.tasks;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = 'P0001';
  end if;
  select * into v_task from public.tasks where id = p_task;
  if v_task.id is null or v_task.poster_id is distinct from auth.uid() then
    raise exception 'That task is not yours' using errcode = 'P0001';
  end if;
  if v_task.kind is distinct from 'request' or v_task.status is distinct from 'OPEN' then
    raise exception 'You can share a task only while it is open' using errcode = 'P0001';
  end if;
  if not private.can_notify_helper(auth.uid(), p_worker) or not private.hired_or_listed(auth.uid(), p_worker) then
    raise exception 'You can notify only someone you hired before' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.task_helper_notices n where n.task_id = p_task and n.worker_id = p_worker) then
    return jsonb_build_object('sent', false, 'already', true);
  end if;
  return jsonb_build_object('sent', private.notify_helper_once(p_task, p_worker), 'already', false);
end;
$$;

-- ---------------------------------------------------------------- 10: Flash Drop alerts skip blocked people

create or replace function private.tell_about_poster_options()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_helper record;
begin
  if new.preferred_worker_id is not null then
    perform private.notify_helper_once(new.id, new.preferred_worker_id);
  end if;

  -- Flash Drop: tell up to 30 helpers seen in the last day whose rounded area is
  -- within about 5 km. Rounded areas only (migration 074), never anyone's spot.
  if new.flash_until is not null and new.loc_lat is not null and new.loc_lng is not null then
    for v_helper in
      select p.id from public.profiles p
       where p.id <> new.poster_id
         and p.deleted_at is null
         and p.onboarded_at is not null
         and not private.blocked_between(p.id, new.poster_id)  -- 333
         and p.skills <> '{}'
         and p.loc_lat is not null and p.loc_lng is not null
         and p.last_seen_at > now() - interval '1 day'
         and abs(p.loc_lat - new.loc_lat) < 0.045
         and abs(p.loc_lng - new.loc_lng) < 0.05
       order by p.last_seen_at desc
       limit 30
    loop
      perform private.notify(v_helper.id, 'flash_drop',
        'Flash Drop near you: ₹' || (new.benchmark_minor / 100)::text,
        '"' || left(new.title, 60) || '". The first worker to accept in the next 30 minutes gets it.',
        new.id);
    end loop;
  end if;
  return new;
end;
$$;
