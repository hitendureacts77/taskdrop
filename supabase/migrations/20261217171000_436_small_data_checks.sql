-- 436: six small checks in the database.
--
--   1. A repeating task that staff hid is not posted again when it finishes. The customer is told.
--   2. Deleting an account also removes the skills learned from finished tasks, as the privacy policy says, and a
--      later correction of an old task does not bring them back. Accounts already deleted are cleaned once, here.
--   3. An account made without a name is called "New user", never the first part of its email address. Earlier ones
--      are renamed once, here, only when the person cannot have typed that name.
--   4. A click on a promotion counts in its ranking only from someone it had been shown to in a top place by then.
--   5. A person keeps the 50 devices used last and the 30 notification addresses registered last; older ones are
--      dropped, never refused.
--   6. A task that asks for before and after photos, or for a live photo, cannot be marked done without them.
--
-- Every function starts from its last version (358, 293, 410, 423, 092, 413, 310), with the changes marked 436.
-- supabase/tests/small_data_checks_436.test.sql. Undo: supabase/undo/436_small_data_checks.down.sql.

-- ------------------------------------------------------------------------------------------- 1. repeating tasks --
create or replace function private.repeat_finished_task()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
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
  -- 436: staff hid this task. The next one would be a new, visible task, so it is not posted; the customer is told.
  if private.task_is_hidden(new.id) then
    perform private.notify(new.poster_id, 'repeat_posted',
      'Not posted again: "' || left(new.title, 60) || '"',
      'TaskDrop has hidden this task, so it was not posted again. If you think that is a mistake, contact TaskDrop support.',
      new.id);
    return new;
  end if;
  -- 358: the admin switched repeating tasks off. Tell the customer instead of posting it again silently.
  if not private.feature_on('repeat_tasks') then
    perform private.notify(new.poster_id, 'repeat_posted',
      'Not posted again: "' || left(new.title, 60) || '"',
      'Repeating tasks are paused on TaskDrop for now, so this task was not posted again. You can post it yourself any time.',
      new.id);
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
$function$;
revoke all on function private.repeat_finished_task() from public, anon, authenticated;

-- -------------------------------------------------------------------------------------------- 2. learned skills --
create or replace function private.refresh_learned_skills(p_worker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if p_worker is null then
    return;
  end if;
  -- 436: a deleted account learns nothing more (staff can still settle or correct an old task of theirs).
  if exists (select 1 from public.profiles p where p.id = p_worker and p.deleted_at is not null) then
    return;
  end if;

  with done as (
    select private.catalog_norm(t.category) as category_key,
           left(btrim(regexp_replace(t.category, '\s+', ' ', 'g')), 60) as category,
           t.id as task_id,
           coalesce(t.completed_at, a.updated_at, t.updated_at) as done_at
      from public.assignments a
      join public.tasks t on t.id = a.task_id
     where a.worker_id = p_worker
       and a.status = 'released'
       and t.status in ('COMPLETED', 'AUTO_COMPLETED')
       and t.category is not null
  ),
  grouped as (
    select category_key,
           (array_agg(category order by done_at desc))[1] as category,
           count(distinct task_id)::int as jobs_done,
           max(done_at) as last_done_at
      from done
     where category_key <> '' and category_key <> 'other' and category <> ''
     group by category_key
  )
  insert into public.worker_learned_skills as w
         (worker_id, category_key, category, skill, jobs_done, last_done_at)
  select p_worker, g.category_key, g.category, private.learned_skill_for(g.category_key), g.jobs_done, g.last_done_at
    from grouped g
   order by g.category_key
  on conflict (worker_id, category_key) do update
     set category     = excluded.category,
         skill        = excluded.skill,
         jobs_done    = excluded.jobs_done,
         last_done_at = excluded.last_done_at,
         updated_at   = now()
   where (w.category, w.skill, w.jobs_done, w.last_done_at)
         is distinct from (excluded.category, excluded.skill, excluded.jobs_done, excluded.last_done_at);

  -- A category with no finished job left (a completion undone by staff) goes.
  delete from public.worker_learned_skills w
   where w.worker_id = p_worker
     and not exists (
       select 1
         from public.assignments a
         join public.tasks t on t.id = a.task_id
        where a.worker_id = p_worker
          and a.status = 'released'
          and t.status in ('COMPLETED', 'AUTO_COMPLETED')
          and t.category is not null
          and private.catalog_norm(t.category) = w.category_key
     );
end;
$fn$;
revoke all on function private.refresh_learned_skills(uuid) from public, anon, authenticated;

-- As the other erase-on-delete triggers (307): it runs whichever way an account is deleted.
create or replace function private.learned_skills_erase()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.deleted_at is null and new.deleted_at is not null then
    delete from public.worker_learned_skills where worker_id = new.id;
  end if;
  return null;
end;
$$;
revoke all on function private.learned_skills_erase() from public, anon, authenticated;

drop trigger if exists learned_skills_erase on public.profiles;
create trigger learned_skills_erase
  after update of deleted_at on public.profiles
  for each row execute function private.learned_skills_erase();

-- Once: accounts deleted before this.
delete from public.worker_learned_skills w
 using public.profiles p
 where p.id = w.worker_id and p.deleted_at is not null;

-- ------------------------------------------------------------------------------------------------- 3. new names --
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.profiles (id, display_name)
    values (
      new.id,
      left(coalesce(
        nullif(btrim(new.raw_user_meta_data->>'display_name'), ''),
        nullif(btrim(new.raw_user_meta_data->>'full_name'), ''),
        nullif(btrim(new.raw_user_meta_data->>'name'), ''),
        'New user' -- 436: never a part of the email address
      ), 80)
    );
  insert into public.wallets (user_id) values (new.id);
  insert into public.user_roles (user_id, role) values (new.id, 'poster'), (new.id, 'worker');
  return new;
end $function$;
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- Once: names that are certainly still the start of the email address. The sign-up gave no name, the profile name is
-- exactly that start, and setup was never finished nor a username chosen (the app saves the username before the name
-- a person types, so nobody typed this one). Anyone past that saw the name in the box and kept it: left alone.
update public.profiles p
   set display_name = 'New user'
  from auth.users u
 where u.id = p.id
   and p.deleted_at is null and p.onboarded_at is null and p.username is null
   and p.display_name = left(split_part(u.email, '@', 1), 80)
   and coalesce(nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''),
                nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                nullif(btrim(u.raw_user_meta_data ->> 'name'), '')) is null;

-- ------------------------------------------------------------------------------------------ 4. promotion clicks --
create or replace function public.promoted_live(p_kind text, p_lat double precision, p_lng double precision,
                                                p_radius_km numeric, p_surface text default 'list',
                                                p_task_ids uuid[] default null)
returns table (task_id uuid, promotion_id uuid, poster_id uuid, top boolean, place integer)
language plpgsql security definer
set search_path to ''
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
                 where e.promotion_id = c.promotion_id and e.kind = 'click'
                   -- 436: only a click from someone who had been shown it in a top place by then.
                   and exists (select 1 from public.ad_events s
                                where s.viewer_id = e.viewer_id and s.promotion_id = e.promotion_id
                                  and s.kind = 'impression' and s.top and s.created_at <= e.created_at)) as clicks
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
revoke all on function public.promoted_live(text, double precision, double precision, numeric, text, uuid[]) from public, anon, authenticated;
grant execute on function public.promoted_live(text, double precision, double precision, numeric, text, uuid[]) to authenticated, service_role;

-- --------------------------------------------------------------------------------------------------- 5. devices --
create or replace function public.record_device(
  p_install_id  text,
  p_platform    text,
  p_app_version text default null,
  p_os_version  text default null,
  p_push        boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_install_id is null or p_install_id !~ '^[A-Za-z0-9_-]{8,64}$' then raise exception 'Bad install id'; end if;
  if p_platform is null or p_platform not in ('web', 'android', 'ios', 'windows', 'macos') then
    raise exception 'Bad platform';
  end if;

  insert into public.app_devices (user_id, install_id, platform, app_version, os_version, push_registered_at)
  values (v_uid, p_install_id, p_platform, left(nullif(btrim(p_app_version), ''), 32),
          left(nullif(btrim(p_os_version), ''), 64), case when p_push then now() end)
  on conflict (user_id, install_id) do update
    set platform           = excluded.platform,
        app_version        = coalesce(excluded.app_version, public.app_devices.app_version),
        os_version         = coalesce(excluded.os_version, public.app_devices.os_version),
        push_registered_at = coalesce(excluded.push_registered_at, public.app_devices.push_registered_at),
        last_seen_at       = now();

  -- 436: the 50 used last are kept, this one always among them.
  delete from public.app_devices d
   where d.id in (select o.id from public.app_devices o
                   where o.user_id = v_uid and o.install_id <> p_install_id
                   order by o.last_seen_at desc, o.id
                  offset 49 for update skip locked);
end;
$$;
revoke all on function public.record_device(text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.record_device(text, text, text, text, boolean) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.register_push_token(p_token text, p_platform text DEFAULT 'android'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_sid uuid;
begin
  if v_uid is null then
    raise exception 'Sign in first';
  end if;
  if p_token is null or p_token !~ '^ExponentPushToken\[.+\]$' then
    raise exception 'Not an Expo push token';
  end if;
  begin
    v_sid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  exception when others then
    v_sid := null;
  end;
  insert into public.push_tokens (token, user_id, platform, session_id)
  values (p_token, v_uid, coalesce(p_platform, 'android'), v_sid)
  on conflict (token) do update
    set user_id = excluded.user_id, platform = excluded.platform, session_id = excluded.session_id,
        updated_at = now();

  -- 436: the 30 registered last are kept, this one always among them.
  delete from public.push_tokens d
   where d.token in (select o.token from public.push_tokens o
                      where o.user_id = v_uid and o.token <> p_token
                      order by o.updated_at desc, o.token
                     offset 29 for update skip locked);
end;
$function$;
revoke all on function public.register_push_token(text, text) from public, anon, authenticated;
grant execute on function public.register_push_token(text, text) to authenticated, service_role;

-- ------------------------------------------------------------------------------------------ 6. photos asked for --
create or replace function public.mark_work_done(p_task_id uuid)
returns public.tasks
language plpgsql
security definer
set search_path to ''
as $function$
declare v_task public.tasks; v_days numeric; v_before boolean; v_after boolean; v_pictures integer;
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
  -- 436: the photos the customer asked for, in any proof of this worker on this task: the app's own rule
  -- (proofNeeds.ts). An app from before the Before and After buttons sends pictures without a label, so two
  -- different ones pass too. A Hunt is proved by its find, not by these.
  if v_task.hunt_window is null and (v_task.want_photos or v_task.live_answer) then
    select coalesce(bool_or(f ->> 'label' = 'before'), false), coalesce(bool_or(f ->> 'label' = 'after'), false),
           count(distinct f ->> 'path')
      into v_before, v_after, v_pictures
      from public.task_proofs p, jsonb_array_elements(p.files) f
     where p.task_id = p_task_id and p.worker_id = auth.uid() and f ->> 'kind' = 'image';
    if v_task.want_photos and not (v_before and v_after) and (v_before or v_after or v_pictures < 2) then
      raise exception 'Add the before photo and the after photo first'
        using errcode = 'P0001', detail = 'PHOTOS_NEEDED';
    end if;
    if v_task.live_answer and v_pictures = 0 then
      raise exception 'Add a live photo first' using errcode = 'P0001', detail = 'PHOTOS_NEEDED';
    end if;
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
revoke all on function public.mark_work_done(uuid) from public, anon, authenticated;
grant execute on function public.mark_work_done(uuid) to authenticated, service_role;
