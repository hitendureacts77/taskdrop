-- 337: the Hunt ("Find it for me") works with pay per task (plan 1.38 C). Replaces the pause from 333 and the
-- refusal 195 put in lock_bid.
--
-- How it runs while money_flow is 'plan_b':
--   1. Posting a Hunt and sending a find cost nothing. Nothing found, nothing paid.
--   2. hunt_accept_find hires the finder at the reward: task LOCKED, the normal hold, the normal payment.
--      The find stays hidden; hunt_finds.hold_id remembers which find the hold is for.
--   3. When the payment is confirmed (tasks.funded_at, the one place every confirm path ends), tasks_hunt_paid
--      starts the task as the finder, sends the find in as the proof, opens it and closes the other finds.
--      If that fails the payment still stands: staff are told and "Open the find" tries again.
--   4. From there it is a normal task waiting for approval: approve, report a problem, or 3 days.
--   5. A hire that ends unpaid puts the task back to OPEN. The find is simply pending again.
--
-- The wallet flow is unchanged.

alter table public.hunt_finds add column if not exists hold_id uuid references public.task_holds (id) on delete set null;
create index if not exists hunt_finds_hold_idx on public.hunt_finds (hold_id) where hold_id is not null;
comment on column public.hunt_finds.hold_id is
  '337: the payment hold opened when the customer last accepted this find (pay per task). Set by hunt_accept_find only.';

-- ---------------------------------------------------------------- small helpers

-- Is this the find the customer accepted and is paying for (or has just paid for)?
create or replace function private.hunt_chosen(p_find public.hunt_finds)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.task_holds h
                  where h.id = p_find.hold_id and h.task_id = p_find.task_id and h.status in ('awaiting_payment', 'held'));
$$;
revoke all on function private.hunt_chosen(public.hunt_finds) from public, anon, authenticated;

-- When the last hire on this Hunt ended without the find being opened; null when there was none.
create or replace function private.hunt_hire_ended(p_task uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select max(coalesce(h.settled_at, h.asked_at, h.updated_at)) from public.task_holds h
   where h.task_id = p_task and h.status not in ('awaiting_payment', 'held');
$$;
revoke all on function private.hunt_hire_ended(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- 1: Hunts are posted, found and promoted again

-- From 333, without the pause.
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

-- From 333, without the pause.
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

-- From 333: the pause became "not after the Hunt has ended".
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
  if v_task.hunt_until <= now() then  -- 337
    raise exception 'This Hunt has ended, so it cannot be promoted';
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
     and (t.hunt_until is null or t.hunt_until > now())   -- 337: an ended Hunt takes no finds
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

-- ---------------------------------------------------------------- 2: hiring on a Hunt

-- 227's body. The 195 refusal became its opposite: only an accepted find can hire on a Hunt.
create or replace function public.lock_bid(
  p_bid_id uuid,
  p_payout_mode payout_mode,
  p_expected_price_minor bigint,
  p_check_due boolean,
  p_expected_due_at timestamptz
)
returns public.tasks
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_bid    public.bids;
  v_task   public.tasks;
  v_fee    numeric;
  v_escrow bigint;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into v_bid from public.bids where id = p_bid_id;
  if not found then raise exception 'Quote not found'; end if;

  select * into v_task from public.tasks where id = v_bid.task_id for update;
  if v_task.poster_id <> auth.uid() then raise exception 'Only the poster can lock a quote'; end if;
  if v_task.status <> 'OPEN' then raise exception 'This task is no longer open'; end if;

  -- B53: hold the offer still and read its price again, so an edit cannot slip in between.
  select * into v_bid from public.bids where id = p_bid_id for update;
  if not found then raise exception 'Quote not found'; end if;

  if v_bid.price_minor is null or v_bid.price_minor <= 0 then
    raise exception 'That quote has no valid price';
  end if;
  if p_expected_price_minor is not null and v_bid.price_minor <> p_expected_price_minor then
    raise exception 'The offer changed. Please review the new price.';
  end if;
  -- 227: the same for the finish date (read under the same row lock).
  if coalesce(p_check_due, false)
     and date_trunc('second', v_bid.proposed_due_at) is distinct from date_trunc('second', p_expected_due_at) then
    raise exception 'The helper changed their finish time. Please look again.';
  end if;

  -- B61: no hiring across a block, and no hiring a suspended person.
  if private.blocked_between(v_task.poster_id, v_bid.worker_id) then
    raise exception 'You cannot hire this person.';
  end if;
  if exists (select 1 from public.user_suspensions s
              where s.user_id = v_bid.worker_id and s.lifted_at is null) then
    raise exception 'This worker cannot be hired right now.';
  end if;

  -- 337: a Hunt hires only through hunt_accept_find, so a payment always belongs to one find.
  if v_task.hunt_window is not null and coalesce(current_setting('taskdrop.hunt_accept', true), '') = '' then
    raise exception 'This is a Hunt: accept a find instead';
  end if;

  v_fee := private.setting_num('poster_service_fee_pct', 0.03);
  v_escrow := round(v_bid.price_minor * (1 + v_fee));
  if v_escrow <= 0 then raise exception 'That quote has no valid price'; end if;

  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, payout_mode)
  values (v_task.id, v_bid.id, v_bid.worker_id, v_escrow, p_payout_mode)
  on conflict (task_id, worker_id) do update
    set escrow_minor = excluded.escrow_minor, status = 'assigned', created_at = now();

  update public.bids set is_locked = true where id = v_bid.id;

  update public.tasks
     set status = 'LOCKED',
         locked_bid_id = v_bid.id,
         locked_minor = v_bid.price_minor,
         payout_mode = p_payout_mode
   where id = v_task.id;

  -- 195: Plan B opens a hold and the poster pays for this task at the payment company next.
  if private.plan_b_on() then
    perform private.plan_b_open_hold(v_task.id);
    select * into v_task from public.tasks where id = v_task.id;
    return v_task;
  end if;

  return private.fund_task_from_wallet(v_task.id);
end $function$;

revoke all on function public.lock_bid(uuid, payout_mode, bigint, boolean, timestamptz) from public, anon;
grant execute on function public.lock_bid(uuid, payout_mode, bigint, boolean, timestamptz) to authenticated, service_role;

-- ---------------------------------------------------------------- 3: the payment opens the find

-- Starts the paid Hunt as its finder, sends the find in as the proof, opens the find, closes the others.
-- False when there is nothing to do (already open, or not a pay-per-task payment).
create or replace function private.hunt_open_paid(p_task uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task   public.tasks;
  v_hold   public.task_holds;
  v_find   public.hunt_finds;
  v_claims text := current_setting('request.jwt.claims', true);
  v_sub    text := current_setting('request.jwt.claim.sub', true);
  v_quiet  text := current_setting('taskdrop.hunt_accept', true);
  v_other  record;
begin
  select * into v_task from public.tasks where id = p_task for update;
  if not found or v_task.hunt_window is null or v_task.status <> 'LOCKED' or v_task.funded_at is null then
    return false;
  end if;
  v_hold := private.task_hold(p_task);
  if v_hold.status is distinct from 'held' then
    return false;
  end if;
  select * into v_find from public.hunt_finds
   where task_id = p_task and hold_id = v_hold.id and finder_id = v_hold.worker_id and status = 'pending'
     for update;
  if not found then
    raise exception 'No find belongs to this payment' using errcode = 'P0001';
  end if;

  -- As 158 does: the two steps a worker takes, run as the finder, with the normal job notices quiet.
  perform set_config('taskdrop.hunt_accept', v_find.id::text, true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', v_find.finder_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_find.finder_id::text, true);

  perform public.start_task(p_task);
  insert into public.task_proofs (task_id, worker_id, summary, files)
  values (p_task, v_find.finder_id,
          left('Hunt find: ' || coalesce(v_find.place_name, 'see the photo')
            || coalesce(' · Price: ' || v_find.price_note, '')
            || case when v_find.lat is not null
                    then ' · Pin: ' || round(v_find.lat::numeric, 5)::text || ', ' || round(v_find.lng::numeric, 5)::text
                    else '' end
            || coalesce(' · ' || v_find.note, ''), 2000),
          case when v_find.photo_path is null then '[]'::jsonb
               else jsonb_build_array(jsonb_build_object('path', v_find.photo_path, 'kind', 'image', 'name', 'Find photo')) end);
  perform public.mark_work_done(p_task);

  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  perform set_config('taskdrop.hunt_accept', coalesce(v_quiet, ''), true);

  update public.hunt_finds set status = 'accepted', decided_at = now() where id = v_find.id;
  for v_other in
    with closed as (
      update public.hunt_finds set status = 'closed', decided_at = now()
       where task_id = p_task and status = 'pending'
      returning finder_id
    )
    select distinct c.finder_id from closed c where c.finder_id <> v_find.finder_id
  loop
    perform private.notify(v_other.finder_id, 'hunt_closed', 'It was found. Thanks for looking.',
      private.label(v_task.title) || ' was found by someone else. The next Hunt could be yours.', p_task);
  end loop;
  return true;
end;
$$;
revoke all on function private.hunt_open_paid(uuid) from public, anon, authenticated;

-- Runs inside plan_b_mark_paid's update. Whatever goes wrong here, the payment stays recorded.
create or replace function private.hunt_paid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.hunt_open_paid(new.id);
  return null;
exception when others then
  raise warning 'Hunt % is paid but its find did not open: %', new.id, sqlerrm;
  perform private.notify_staff('money', 'A paid Hunt did not open',
    private.label(new.title) || ' is paid, but the find did not open (' || left(sqlerrm, 200)
      || '). The customer can tap "Open the find" or cancel for a full refund.');
  return null;
end;
$$;
revoke all on function private.hunt_paid() from public, anon, authenticated;

-- "tasks_hunt_paid" sorts before tasks_notify_parties, so the find is open when the notices are written.
drop trigger if exists tasks_hunt_paid on public.tasks;
create trigger tasks_hunt_paid
  after update of funded_at on public.tasks
  for each row
  when (new.hunt_window is not null and new.status = 'LOCKED' and old.funded_at is null and new.funded_at is not null)
  execute function private.hunt_paid();

-- ---------------------------------------------------------------- 4: accepting

-- 158's body plus the pay-per-task part.
create or replace function public.hunt_accept_find(p_find uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me       uuid := auth.uid();
  v_task_id  uuid;
  v_task     public.tasks;
  v_find     public.hunt_finds;
  v_bid      uuid;
  v_claims   text;
  v_sub      text;
  v_before   bigint;
  v_after    bigint;
  v_summary  text;
  v_other    record;
  v_hold     public.task_holds;
begin
  if v_me is null then
    raise exception 'Not signed in' using errcode = 'P0001';
  end if;
  select f.task_id into v_task_id from public.hunt_finds f where f.id = p_find;
  if v_task_id is null then
    raise exception 'That find is no longer available' using errcode = 'P0001';
  end if;

  -- Task first, then the find: the same order as sending, declining and asking.
  select * into v_task from public.tasks where id = v_task_id for update;
  select * into v_find from public.hunt_finds where id = p_find for update;

  if v_task.poster_id is distinct from v_me then
    raise exception 'Only the person who posted this Hunt can accept a find' using errcode = 'P0001';
  end if;
  if v_task.hunt_window is null then
    raise exception 'This task is not a Hunt' using errcode = 'P0001';
  end if;
  -- 337: accepted already and waiting for the payment. A second tap gets the same answer; if it is paid but the
  -- find did not open (hunt_paid), this opens it. Any other find has to wait for this hire to end.
  if v_task.status = 'LOCKED' and v_find.status = 'pending' then
    if not private.hunt_chosen(v_find) then
      raise exception 'You already accepted another find. Pay for it, or choose again first.' using errcode = 'P0001';
    end if;
    if v_task.funded_at is not null then
      perform private.hunt_open_paid(v_task.id);
    end if;
    select * into v_task from public.tasks where id = v_task.id;
    return jsonb_build_object('taskId', v_task.id, 'findId', p_find, 'status', v_task.status, 'paidMinor', v_task.funded_minor);
  end if;
  if v_task.status <> 'OPEN' then
    raise exception 'This Hunt is closed' using errcode = 'P0001';
  end if;
  if v_find.status <> 'pending' then
    raise exception 'That find was already answered' using errcode = 'P0001';
  end if;
  -- 337: a hire that ended unpaid gives a new day to accept, up to a week after the Hunt.
  if now() > least(greatest(v_task.hunt_until, private.hunt_hire_ended(v_task.id)) + interval '24 hours',
                   v_task.hunt_until + interval '7 days') then
    raise exception 'This Hunt has ended' using errcode = 'P0001';
  end if;
  if private.blocked_between(v_me, v_find.finder_id) then
    raise exception 'You cannot accept this find.' using errcode = 'P0001';
  end if;

  -- Lets exactly this bid past bids_hunt_finds_only, and keeps the normal job notifications quiet.
  perform set_config('taskdrop.hunt_accept', p_find::text, true);

  -- 337: pay per task. Accepting hires the finder; the customer pays next, and the payment opens the find
  -- (tasks_hunt_paid). Until then nothing is shown and the other finds stay as they are.
  if private.plan_b_on() then
    insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes, message)
    values (v_task.id, v_find.finder_id, v_task.benchmark_minor,
            greatest(coalesce(v_task.time_limit_minutes, 60), 1), 'Hunt find')
    on conflict (task_id, worker_id) do update
      set price_minor = excluded.price_minor, time_limit_minutes = excluded.time_limit_minutes,
          message = excluded.message, proposed_due_at = null
    returning id into v_bid;
    perform public.lock_bid(v_bid, 'one_time'::public.payout_mode);

    v_hold := private.task_hold(v_task.id);
    if v_hold.status is distinct from 'awaiting_payment' or v_hold.worker_id is distinct from v_find.finder_id then
      raise exception 'Something went wrong. Please try again.' using errcode = 'P0001';
    end if;
    update public.hunt_finds set hold_id = v_hold.id where id = p_find;
    -- One notice: a finder with no UPI yet already got payee_needed from the hold.
    if private.payee_ready(v_find.finder_id) then
      perform private.notify(v_find.finder_id, 'hunt_accepted', 'Your find was accepted',
        'For ' || private.label(v_task.title) || '. The customer pays next. We tell you when it is paid.', v_task.id);
    end if;
    perform set_config('taskdrop.hunt_accept', '', true);

    select * into v_task from public.tasks where id = v_task.id;
    return jsonb_build_object('taskId', v_task.id, 'findId', p_find, 'status', v_task.status, 'paidMinor', v_task.funded_minor);
  end if;

  -- The wallet flow, unchanged from 158.
  -- 1. The finder's offer, at the reward the poster set.
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes, message)
  values (v_task.id, v_find.finder_id, v_task.benchmark_minor,
          greatest(coalesce(v_task.time_limit_minutes, 60), 1), 'Hunt find')
  returning id into v_bid;

  -- 2. Chosen and paid for from the poster's wallet, as when a poster picks an offer. A wallet
  --    that is short raises 'Not enough money in your wallet' (shortfall in DETAIL) and the whole
  --    accept is undone: nothing is taken, the find stays pending.
  perform public.lock_bid(v_bid, 'one_time'::public.payout_mode);

  -- 3. The two steps a helper takes, run as the finder: start, then send the work. The find is the
  --    proof of work, so the poster, the finder, a dispute and the admin views all see it there.
  v_claims := current_setting('request.jwt.claims', true);
  v_sub := current_setting('request.jwt.claim.sub', true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', v_find.finder_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_find.finder_id::text, true);

  perform public.start_task(v_task.id);

  v_summary := 'Hunt find: ' || coalesce(v_find.place_name, 'see the photo')
    || coalesce(' · Price: ' || v_find.price_note, '')
    || case when v_find.lat is not null
            then ' · Pin: ' || round(v_find.lat::numeric, 5)::text || ', ' || round(v_find.lng::numeric, 5)::text
            else '' end
    || coalesce(' · ' || v_find.note, '');
  insert into public.task_proofs (task_id, worker_id, summary, files)
  values (v_task.id, v_find.finder_id, left(v_summary, 2000),
          case when v_find.photo_path is null then '[]'::jsonb
               else jsonb_build_array(jsonb_build_object('path', v_find.photo_path, 'kind', 'image', 'name', 'Find photo')) end);

  perform public.mark_work_done(v_task.id);

  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  if auth.uid() is distinct from v_me then
    raise exception 'Something went wrong. Please try again.' using errcode = 'P0001';
  end if;

  -- 4. Approved and paid out by the poster, as confirm_release does for every job.
  insert into public.wallets (user_id) values (v_find.finder_id) on conflict (user_id) do nothing;
  select clearing_minor into v_before from public.wallets where user_id = v_find.finder_id;
  perform public.confirm_release(v_task.id);
  select clearing_minor into v_after from public.wallets where user_id = v_find.finder_id;

  -- 5. The find is the one; every other pending find on this Hunt is closed.
  update public.hunt_finds set status = 'accepted', decided_at = now() where id = p_find;
  for v_other in
    update public.hunt_finds set status = 'closed', decided_at = now()
     where task_id = v_task.id and status = 'pending'
    returning finder_id
  loop
    if v_other.finder_id is distinct from v_find.finder_id then
      perform private.notify(v_other.finder_id, 'hunt_closed', 'It was found. Thanks for looking.',
        private.label(v_task.title) || ' was found by someone else. The next Hunt could be yours.', v_task.id);
    end if;
  end loop;

  perform private.notify(v_find.finder_id, 'hunt_accepted',
    'Your find was accepted · ' || private.rupees(greatest(coalesce(v_after, 0) - coalesce(v_before, 0), 0)) || ' is on its way',
    private.label(v_task.title) || ': your earnings will show in your wallet soon.', v_task.id);

  perform set_config('taskdrop.hunt_accept', '', true);

  select * into v_task from public.tasks where id = v_task.id;
  return jsonb_build_object(
    'taskId', v_task.id,
    'findId', p_find,
    'status', v_task.status,
    'paidMinor', v_task.funded_minor
  );
end;
$$;

-- The hire ended (not paid in time, the customer is choosing again, the finder left or was suspended): the offer
-- made for it goes too, so a Hunt never shows an offer and the same find can be accepted again.
create or replace function private.hunt_reopened()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.bids where task_id = new.id;
  return null;
exception when others then
  raise warning 'Hunt % is open again but its old offer stayed: %', new.id, sqlerrm;
  return null;
end;
$$;
revoke all on function private.hunt_reopened() from public, anon, authenticated;

-- "zz": after the notices, which still name the worker from the old hire.
drop trigger if exists tasks_zz_hunt_reopened on public.tasks;
create trigger tasks_zz_hunt_reopened
  after update of status on public.tasks
  for each row
  when (new.hunt_window is not null and new.status = 'OPEN' and old.status is distinct from 'OPEN')
  execute function private.hunt_reopened();

-- ---------------------------------------------------------------- 5: reading and answering finds

-- 158's body plus the 'waiting' state.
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
  select t.poster_id, coalesce(tp.loc_lat, t.loc_lat), coalesce(tp.loc_lng, t.loc_lng)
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

-- 158's body: the find being paid for cannot be declined.
create or replace function public.hunt_decline_find(p_find uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me      uuid := auth.uid();
  v_task_id uuid;
  v_task    public.tasks;
  v_find    public.hunt_finds;
  v_words   text;
begin
  if v_me is null then
    raise exception 'Not signed in' using errcode = 'P0001';
  end if;
  if p_reason is null or p_reason not in ('not_it', 'gone', 'too_far', 'other') then
    raise exception 'Pick a reason' using errcode = 'P0001';
  end if;
  select f.task_id into v_task_id from public.hunt_finds f where f.id = p_find;
  if v_task_id is null then
    raise exception 'That find is no longer available' using errcode = 'P0001';
  end if;
  select * into v_task from public.tasks where id = v_task_id for update;
  select * into v_find from public.hunt_finds where id = p_find for update;
  if v_task.poster_id is distinct from v_me then
    raise exception 'Only the person who posted this Hunt can answer a find' using errcode = 'P0001';
  end if;
  if v_find.status <> 'pending' then
    raise exception 'That find was already answered' using errcode = 'P0001';
  end if;
  if v_task.status = 'LOCKED' and private.hunt_chosen(v_find) then  -- 337
    raise exception 'You accepted this find. Pay to open it, or choose another find first.' using errcode = 'P0001';
  end if;

  update public.hunt_finds
     set status = 'declined', decline_reason = p_reason, decided_at = now()
   where id = p_find;

  v_words := case p_reason
    when 'not_it'  then 'it was not what they asked for'
    when 'gone'    then 'it is out of stock or gone'
    when 'too_far' then 'it is too far'
    else 'it was not the one'
  end;
  perform private.notify(v_find.finder_id, 'hunt_declined', 'Your find was not picked',
    'For ' || private.label(v_task.title) || ': ' || v_words || '.'
      || case when v_task.status = 'OPEN' and v_task.hunt_until > now()
              then ' You can send another find while the Hunt is on.' else '' end,
    v_task.id);

  return jsonb_build_object('findId', p_find, 'status', 'declined');
end;
$$;

-- ---------------------------------------------------------------- 6: after the find is open

-- 310's body: the customer has the find already, so there is nothing to send back.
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
  if v_task.hunt_window is not null then  -- 337: the find is all there is to send
    raise exception 'A find cannot be sent back. Approve it, or report a problem.';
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

-- 173's body: the exact address is for a worker who comes to the customer. Phone numbers are shared as on any task.
create or replace function private.user_working_task(p_task uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_uid is not null and exists (
    select 1 from public.assignments a
      join public.tasks t on t.id = a.task_id
     where a.task_id = p_task
       and a.worker_id = p_uid
       and t.hunt_window is null   -- 337: a finder sends what they found; they never go to the customer
       and a.status in ('assigned', 'started', 'released')
       and t.status in ('TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED',
                        'COMPLETED', 'AUTO_COMPLETED', 'DISPUTED')
  );
$$;

-- ---------------------------------------------------------------- 7: the money notices, in a Hunt's words

-- The pay-per-task notices speak of offers and starting work. On a Hunt the same notice (same kind, same push rules)
-- says what it means there.
create or replace function private.hunt_notice_words()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task  public.tasks;
  v_name  text;
  v_mine  boolean;
  v_title text := new.title;
  v_body  text := new.body;
begin
  select * into v_task from public.tasks where id = new.task_id;
  if not found or v_task.hunt_window is null then return new; end if;
  v_name := private.label(v_task.title);
  v_mine := new.user_id = v_task.poster_id;

  case new.kind
    when 'payee_needed' then
      v_title := 'Your find was accepted: add your UPI to be paid';
      v_body := 'For ' || v_name || '. Add your UPI or bank so the customer can pay. It takes a minute.';
    when 'payee_ready' then
      v_title := 'Ready: pay to open the find';
      v_body := 'The finder added their UPI or bank for ' || v_name || '. TaskDrop holds your money until you approve.';
    when 'payee_waiting' then
      v_body := replace(new.body, 'pick someone else', 'accept another find');
    when 'funded' then
      v_title := private.who(v_task.poster_id, 'The customer') || ' paid for your find';
      v_body := v_name || ': TaskDrop holds your money. You are paid when they approve, or after '
        || private.setting_num('review_window_days', 3)::int || ' days.';
    when 'payment_held' then
      if exists (select 1 from public.hunt_finds f where f.task_id = v_task.id and f.status = 'accepted') then
        v_title := 'Paid. Your find is open';
        v_body := v_name || ': look at the find, then approve it or report a problem. TaskDrop holds '
          || private.rupees(v_task.funded_minor) || ' until then.';
      else
        v_body := private.rupees(v_task.funded_minor) || ' for ' || v_name
          || ' is held by TaskDrop. Tap "Open the find" on the task to see it.';
      end if;
    when 'hire_dropped' then
      v_body := 'They accepted your find for ' || v_name || ' but did not pay, and want to look at the other finds. '
        || 'They can still accept yours.'
        || case when private.payee_ready(new.user_id) then '' else ' Add your UPI or bank so they can pay you.' end;
    when 'hire_expired' then
      if v_mine then
        v_title := 'The find was not paid for';
        v_body := v_name || ': a day passed without a payment. You can accept a find again within a day.';
      else
        v_title := 'Your find was not paid for';
        v_body := v_name || ': the customer did not pay within a day. They can still accept your find.';
      end if;
    when 'reopened' then
      v_body := replace(replace(new.body, 'so new offers can come in', 'so you can accept another find'),
                        'pick someone else', 'accept another find');
    else
      null;
  end case;
  new.title := coalesce(v_title, new.title);
  new.body := coalesce(v_body, new.body);
  return new;
exception when others then
  return new; -- wording must never stop a notice
end;
$$;
revoke all on function private.hunt_notice_words() from public, anon, authenticated;

drop trigger if exists notifications_hunt_words on public.notifications;
create trigger notifications_hunt_words
  before insert on public.notifications
  for each row
  when (new.task_id is not null
        and new.kind in ('payee_needed', 'payee_ready', 'payee_waiting', 'funded', 'payment_held', 'hire_dropped',
                         'hire_expired', 'reopened'))
  execute function private.hunt_notice_words();
