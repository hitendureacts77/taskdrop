-- 275 -- one Inngest run per push (app review F1), and the people ledger is written by the database (F2).
--
-- Inngest's free plan allows 50,000 executions a month for all jobs together, and every run and every step is one.
--
-- F1. A push used to cost four: the run, a "send" step, a 15 minute sleep and a "read receipts" step. Now one run
--     sends it (no steps), and one hourly run reads Expo's receipts for every push at once. For that the tickets
--     Expo hands back are kept here, for one day. A ticket also marks that device as already sent for that
--     notification, so a run that is repeated does not buzz the same phone twice.
-- F2. public.user_sync was written by three Inngest functions (two executions per event) although the work never
--     leaves the database (AGENTS.md rule 8). It is now written as the event enters the outbox. The events still
--     go to Inngest: the deleted-account file clean-up listens to user.deleted.
--
-- Nothing is dropped or renamed. push_job_load and user_sync_apply keep their inputs and answers. Quiet hours,
-- switches and preferences are decided before a notification row exists and are not touched.

-- ------------------------------------------------------------- push tickets --

create table if not exists private.push_tickets (
  ticket_id       text primary key,                -- Expo's id for one accepted message
  notification_id uuid not null,                   -- no FK: the row lives a day at most
  user_id         uuid not null,                   -- who the notification was for
  -- Goes with the device: signing out, deleting an account or a dead token removes its tickets too.
  token           text not null references public.push_tokens(token) on delete cascade,
  sent_at         timestamptz not null default now(),
  checked_at      timestamptz                      -- the receipt was read
);
create index if not exists push_tickets_notification_idx on private.push_tickets (notification_id);
create index if not exists push_tickets_token_idx on private.push_tickets (token);
create index if not exists push_tickets_sent_idx on private.push_tickets (sent_at);

alter table private.push_tickets enable row level security;
revoke all on private.push_tickets from public, anon, authenticated;

comment on table private.push_tickets is
  'Expo push tickets, kept one day (run_housekeeping): the hourly receipt check reads them, and a repeated send skips those devices. Not readable by any app role.';

/**
 * What to send for one notification (migration 101), now leaving out any device Expo has already accepted this
 * notification for. Empty when the notification or every device is gone, or all of them have it.
 */
create or replace function public.push_job_load(p_notification uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
begin
  perform private.assert_service_caller();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'to', pt.token,
             'title', n.title,
             'body', coalesce(n.body, ''),
             'sound', 'default',
             'priority', 'high',
             'channelId', 'default',
             'data', jsonb_build_object('notificationId', n.id, 'kind', n.kind, 'taskId', n.task_id)
           ) order by pt.token)
      from public.notifications n
      join public.push_tokens pt on pt.user_id = n.user_id
     where n.id = p_notification
       and not exists (select 1 from private.push_tickets k
                        where k.notification_id = n.id and k.token = pt.token)
  ), '[]'::jsonb);
end;
$fn$;

/** Keeps the tickets Expo returned for one notification: [{ "id": ..., "token": ... }]. Returns how many were new. */
create or replace function public.push_tickets_record(p_notification uuid, p_tickets jsonb)
returns integer
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  v_n integer;
begin
  perform private.assert_service_caller();
  insert into private.push_tickets (ticket_id, notification_id, user_id, token)
  select t.value ->> 'id', n.id, n.user_id, pt.token
    from jsonb_array_elements(case when jsonb_typeof(p_tickets) = 'array' then p_tickets else '[]'::jsonb end) t
    join public.notifications n on n.id = p_notification
    join public.push_tokens pt on pt.token = t.value ->> 'token'   -- a device removed meanwhile is skipped
   where coalesce(t.value ->> 'id', '') <> ''
  on conflict (ticket_id) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$fn$;

/**
 * Ticket ids whose receipt is worth asking for: sent at least 15 minutes ago (Expo needs that long), not read yet,
 * and less than a day old (Expo keeps receipts about that long). Oldest first.
 */
create or replace function public.push_receipts_due(p_limit integer default 10000)
returns text[]
language plpgsql
stable
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
begin
  perform private.assert_service_caller();
  return coalesce((
    select array_agg(d.ticket_id order by d.sent_at, d.ticket_id)
      from (select ticket_id, sent_at
              from private.push_tickets
             where checked_at is null
               and sent_at <= now() - interval '15 minutes'
               and sent_at > now() - interval '1 day'
             order by sent_at, ticket_id
             limit greatest(1, least(coalesce(p_limit, 10000), 10000))) d
  ), '{}');
end;
$fn$;

/**
 * Expo answered for these tickets: mark them read, and forget the devices of the ones it says are gone, only while
 * the device still belongs to the person the push was for. Returns how many devices were removed.
 */
create or replace function public.push_receipts_done(p_checked text[], p_dead text[])
returns integer
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  v_n integer;
begin
  perform private.assert_service_caller();
  update private.push_tickets
     set checked_at = now()
   where ticket_id = any (coalesce(p_checked, '{}')) and checked_at is null;
  delete from public.push_tokens pt
   using private.push_tickets k
   where k.ticket_id = any (coalesce(p_dead, '{}'))
     and pt.token = k.token
     and pt.user_id = k.user_id;
  get diagnostics v_n = row_count;
  return v_n;
end;
$fn$;

revoke all on function public.push_job_load(uuid), public.push_tickets_record(uuid, jsonb),
  public.push_receipts_due(integer), public.push_receipts_done(text[], text[])
  from public, anon, authenticated;
grant execute on function public.push_job_load(uuid), public.push_tickets_record(uuid, jsonb),
  public.push_receipts_due(integer), public.push_receipts_done(text[], text[])
  to service_role;

-- ---------------------------------------------------- tickets are kept a day --

-- Migration 262's run_housekeeping, plus one delete at the end (private.push_tickets).
create or replace function public.run_housekeeping()
returns jsonb language plpgsql security definer set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_rate integer; v_pw integer; v_codes integer; v_sends integer; v_places integer; v_notes integer;
  v_live integer; v_ads integer; v_runs integer; v_cron integer; v_counts integer; v_tickets integer;
begin
  perform private.assert_service_caller();

  delete from private.api_rate where window_start < now() - interval '1 hour';
  get diagnostics v_rate = row_count;

  delete from public.password_attempts where at < now() - interval '30 days';
  get diagnostics v_pw = row_count;

  delete from public.auth_codes where expires_at < now() - interval '1 day';
  get diagnostics v_codes = row_count;

  delete from public.auth_send_log where window_started_at < now() - interval '1 day';
  get diagnostics v_sends = row_count;

  delete from public.places_quota where window_started_at < now() - interval '1 day';
  get diagnostics v_places = row_count;

  delete from public.notifications where created_at < now() - interval '90 days';
  get diagnostics v_notes = row_count;

  delete from public.admin_live_events e
   using (select x.id from public.admin_live_events x
           where x.created_at < now() - interval '30 days'
           order by x.created_at
           limit 5000
           for update skip locked) old
   where e.id = old.id;
  get diagnostics v_live = row_count;

  delete from public.ad_events e
   using (select x.id from public.ad_events x
           where x.cost_minor = 0
             and x.created_at < now() - make_interval(days => greatest(private.setting_num('ad_events_keep_days', 180)::integer, 7))
           order by x.created_at
           limit 5000
           for update skip locked) old
   where e.id = old.id;
  get diagnostics v_ads = row_count;

  -- Our own record of every timed job: the watchdog looks back at most a day.
  delete from private.job_runs r
   using (select x.id from private.job_runs x
           where x.started_at < now() - interval '30 days'
           order by x.started_at
           limit 5000) old
   where r.id = old.id;
  get diagnostics v_runs = row_count;

  -- pg_cron's own log duplicates private.job_runs; a week is enough to read a failure.
  delete from cron.job_run_details d
   using (select x.runid from cron.job_run_details x
           where x.start_time < now() - interval '7 days'
           order by x.start_time
           limit 5000) old
   where d.runid = old.runid;
  get diagnostics v_cron = row_count;

  -- Safety net: the cap functions trim their own rows each day.
  delete from private.day_counts where day < current_date - 60;
  get diagnostics v_counts = row_count;

  delete from private.push_tickets where sent_at < now() - interval '1 day';
  get diagnostics v_tickets = row_count;

  return jsonb_build_object(
    'api_rate', v_rate, 'password_attempts', v_pw, 'auth_codes', v_codes,
    'auth_send_log', v_sends, 'places_quota', v_places, 'notifications', v_notes,
    'admin_live_events', v_live, 'ad_events', v_ads,
    'job_runs', v_runs, 'cron_job_run_details', v_cron, 'day_counts', v_counts,
    'push_tickets', v_tickets);
end;
$$;

-- ---------------------------------------------------------- the people ledger --

/** The ledger's rules, as in migration 106, without the caller check, so a trigger can use them. Owner only. */
create or replace function private.user_sync_write(
  p_user uuid, p_event text, p_event_id text, p_fields text[], p_by_admin boolean
) returns text
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  c_fields constant text[] := array[
    'display_name', 'username', 'avatar_url', 'bio', 'worker_bio', 'skills', 'languages',
    'intent', 'location', 'payout_upi', 'onboarded', 'worker_onboarded', 'email', 'phone'];
  v_row    public.user_sync;
  v_fields text[];
begin
  v_fields := coalesce((
    select array_agg(distinct f order by f)
      from unnest(coalesce(p_fields, '{}')) f
     where f = any (c_fields)), '{}');

  select * into v_row from public.user_sync where user_id = p_user for update;

  if found and p_event_id is not null and v_row.last_event_id = p_event_id then
    return 'duplicate';
  end if;

  if p_event = 'signed_up' then
    if not found then
      insert into public.user_sync (user_id, state, signed_up_at, last_event_id)
      values (p_user, 'active', now(), p_event_id);
      return 'created';
    elsif v_row.state = 'deleted' then
      return 'ignored';
    elsif v_row.signed_up_at is null then
      update public.user_sync
         set signed_up_at = now(), last_event_id = p_event_id, synced_at = now()
       where user_id = p_user;
      return 'created';
    end if;
    update public.user_sync set last_event_id = p_event_id, synced_at = now() where user_id = p_user;
    return 'known';

  elsif p_event = 'updated' then
    if not found then
      insert into public.user_sync (user_id, state, profile_updates, last_changed, last_updated_at, last_event_id)
      values (p_user, 'active', 1, v_fields, now(), p_event_id);
      return 'updated';
    elsif v_row.state = 'deleted' then
      return 'ignored';
    end if;
    update public.user_sync
       set profile_updates = profile_updates + 1,
           last_changed = v_fields,
           last_updated_at = now(),
           last_event_id = p_event_id,
           synced_at = now()
     where user_id = p_user;
    return 'updated';

  elsif p_event = 'deleted' then
    if not found then
      insert into public.user_sync (user_id, state, deleted_at, deleted_by_admin, last_event_id)
      values (p_user, 'deleted', now(), p_by_admin, p_event_id);
      return 'deleted';
    elsif v_row.state = 'deleted' then
      update public.user_sync set last_event_id = p_event_id, synced_at = now() where user_id = p_user;
      return 'known';
    end if;
    update public.user_sync
       set state = 'deleted', deleted_at = now(), deleted_by_admin = p_by_admin,
           last_event_id = p_event_id, synced_at = now()
     where user_id = p_user;
    return 'deleted';
  end if;
  return 'ignored';
end;
$$;
revoke all on function private.user_sync_write(uuid, text, text, text[], boolean) from public, anon, authenticated;

-- Same inputs, answers and refusals as before; only the writing moved to the helper above.
create or replace function public.user_sync_apply(
  p_user uuid, p_event text, p_event_id text default null,
  p_fields text[] default '{}', p_by_admin boolean default null
) returns text
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  perform private.assert_service_caller();
  if p_user is null then raise exception 'No person given'; end if;
  if p_event is null or p_event not in ('signed_up', 'updated', 'deleted') then
    raise exception 'Unknown user event: %', p_event;
  end if;
  return private.user_sync_write(p_user, p_event, p_event_id, p_fields, p_by_admin);
end;
$$;

/**
 * A user event entering the outbox updates the ledger at once, in the same transaction. A failure here must never
 * stop the event or the person's action: it is logged as a warning and user_sync_repair() puts the ledger right
 * the same night.
 */
create or replace function private.outbox_user_sync() returns trigger
language plpgsql security definer set search_path to 'public', 'private', 'pg_temp' as $fn$
declare
  v_user   uuid;
  v_event  text;
  v_fields text[];
  v_admin  boolean;
begin
  v_user := (new.data ->> 'user_id')::uuid;
  if v_user is null then return null; end if;
  v_event := case new.kind
               when 'user.signed_up' then 'signed_up'
               when 'user.updated' then 'updated'
               when 'user.deleted' then 'deleted'
             end;
  if jsonb_typeof(new.data -> 'changed') = 'array' then
    v_fields := array(select jsonb_array_elements_text(new.data -> 'changed'));
  end if;
  if jsonb_typeof(new.data -> 'by_admin') = 'boolean' then
    v_admin := (new.data ->> 'by_admin')::boolean;
  end if;

  begin
    perform private.user_sync_write(v_user, v_event, new.id::text, v_fields, v_admin);
  exception when unique_violation then
    -- Another transaction added this person's row at the same moment: it is there now.
    perform private.user_sync_write(v_user, v_event, new.id::text, v_fields, v_admin);
  end;
  return null;
exception when others then
  raise warning 'user ledger not written for outbox event % (%)', new.id, sqlstate;
  return null;
end;
$fn$;
revoke all on function private.outbox_user_sync() from public, anon, authenticated;

drop trigger if exists outbox_user_sync on private.outbox;
create trigger outbox_user_sync
  after insert on private.outbox
  for each row when (new.kind in ('user.signed_up', 'user.updated', 'user.deleted'))
  execute function private.outbox_user_sync();

comment on table public.user_sync is
  'One row per person, written by the database as user events enter the outbox (migration 275). No names or contact details. Admins read it; no app role writes it.';
