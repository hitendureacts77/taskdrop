-- 422: nobody can use up a budget that everyone shares.
--
-- Adds only: two counter names, one function, one setting value, and two functions replaced in place.
--
--   1. Guests (api_guest_spend, migration 157): over the hard ceiling, a network that has asked for little this minute
--      still gets light reads, out of a reserve. Same arguments, same answers.
--   2. The place search's backup (migration 243): one caller, a person or a guest's address, has at most
--      settings.places_backup_caller_cap (100) of the day's backup searches. Past it they keep the typed text and the
--      map pin, as when the day's total is used up. The old function without a caller stays until nothing calls it.
--   3. The AI helper (migration 266): a failed use is given back at most as many times a day as a person has uses.
--
-- Undo: supabase/undo/422_fair_shares.down.sql.

alter table private.day_counts drop constraint if exists day_counts_name_check;
alter table private.day_counts add constraint day_counts_name_check
  check (name in ('sms_sent', 'sms_verified', 'sms_refused', 'sms_phone',
                  'places_total', 'places_user', 'places_backup', 'places_backup_who',
                  'ai_total', 'ai_user', 'ai_refused', 'ai_blocked', 'ai_back',
                  'ai_chat', 'ai_brief', 'chat_flags'));

insert into public.settings (key, value) values ('places_backup_caller_cap', '100'::jsonb)
on conflict (key) do nothing;

-- ------------------------------------------------------------------ guests ---

-- From 157, with the reserve.
create or replace function public.api_guest_spend(
  p_key       uuid,
  p_net       uuid,
  p_cost      integer,
  p_limit     integer,
  p_net_limit integer,
  p_soft      integer,
  p_hard      integer
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- The shared counter's key: no hashed address can be all zeros.
  c_all   constant uuid := '00000000-0000-0000-0000-000000000000';
  v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / 60) * 60);
  v_cost  integer := least(greatest(coalesce(p_cost, 1), 1), 100);
  v_hits  integer;
  v_net   integer;
begin
  if p_key is null or p_key = c_all or p_net is null or p_net = c_all or p_net = p_key then return 'limited'; end if;

  -- The address first.
  insert into private.api_rate as r (user_id, bucket, window_start, hits)
  values (p_key, 'guest', v_start, v_cost)
  on conflict (user_id, bucket, window_start) do update set hits = r.hits + v_cost
    where r.hits + v_cost <= p_limit
  returning r.hits into v_hits;
  if v_hits is null or v_hits > p_limit then return 'limited'; end if;

  -- Then the network: many addresses of one network share this budget.
  insert into private.api_rate as r (user_id, bucket, window_start, hits)
  values (p_net, 'guest_net', v_start, v_cost)
  on conflict (user_id, bucket, window_start) do update set hits = r.hits + v_cost
    where r.hits + v_cost <= p_net_limit
  returning r.hits into v_hits;
  if v_hits is null or v_hits > p_net_limit then
    update private.api_rate r set hits = greatest(r.hits - v_cost, 0)
     where r.user_id = p_key and r.bucket = 'guest' and r.window_start = v_start;
    return 'limited';
  end if;
  v_net := v_hits;

  -- Last the shared row, so a refused request never touches it.
  insert into private.api_rate as r (user_id, bucket, window_start, hits)
  values (c_all, 'guest_all', v_start, v_cost)
  on conflict (user_id, bucket, window_start) do update set hits = r.hits + v_cost
    where r.hits + v_cost <= p_hard
  returning r.hits into v_hits;
  if v_hits is null or v_hits > p_hard then
    -- 422: a network that has asked for little this minute (an eighth of its own limit) may still do light reads, out
    -- of a reserve of half the hard ceiling, so the busiest networks cannot use up everyone's share.
    if v_net <= p_net_limit / 8 then
      insert into private.api_rate as r (user_id, bucket, window_start, hits)
      values (c_all, 'guest_reserve', v_start, v_cost)
      on conflict (user_id, bucket, window_start) do update set hits = r.hits + v_cost
        where r.hits + v_cost <= p_hard / 2
      returning r.hits into v_hits;
      if v_hits is not null and v_hits <= p_hard / 2 then return 'heavy_off'; end if;
    end if;
    -- Refused as busy: give the address and the network their count back.
    update private.api_rate r set hits = greatest(r.hits - v_cost, 0)
     where r.window_start = v_start
       and ((r.user_id = p_key and r.bucket = 'guest') or (r.user_id = p_net and r.bucket = 'guest_net'));
    return 'busy';
  end if;
  if v_hits > p_soft then return 'heavy_off'; end if;
  return 'ok';
end;
$$;

-- ------------------------------------------------------- the place search's backup ---

create or replace function public.take_places_backup(p_who uuid)
returns text
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_today date := private.sms_today();
  v_cap   integer := greatest(floor(private.cap_setting('places_backup_caller_cap', 100))::integer, 1);
  v_mine  integer;
  v_got   text;
begin
  perform private.assert_service_caller();
  if p_who is null then
    raise exception 'take_places_backup needs a caller' using errcode = '22023';
  end if;

  v_mine := private.day_count_take('places_backup_who', v_today, p_who::text, v_cap);
  if v_mine is null then return 'caller_cap'; end if;

  v_got := public.take_places_backup();
  if v_got <> 'ok' then
    perform private.day_count_give_back('places_backup_who', v_today, p_who::text);
  elsif private.day_count('places_backup', v_today) = 1 then
    -- Old rows are no use: tidy once a day, on the first call.
    delete from private.day_counts where name = 'places_backup_who' and day < v_today - 1;
  end if;
  return v_got;
end;
$$;
revoke all on function public.take_places_backup(uuid) from public, anon, authenticated;
grant execute on function public.take_places_backup(uuid) to service_role;

-- ------------------------------------------------------------- the AI helper ---

-- From 266, with the limit.
create or replace function public.give_back_ai_use(p_user uuid)
returns void
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
begin
  perform private.assert_service_caller();
  if p_user is null then return; end if;
  -- 422: at most as many a day as a person has uses, so the day's shared total is always shared.
  if private.day_count_take('ai_back', private.sms_today(), p_user::text, private.ai_user_cap()) is null then return; end if;
  perform private.day_count_give_back('ai_user', private.sms_today(), p_user::text);
end;
$$;
