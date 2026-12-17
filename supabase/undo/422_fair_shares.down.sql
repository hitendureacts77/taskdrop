-- Undo 422: the guest limiter without a reserve (157), the place search's backup without a share per caller, the AI
-- helper's give-back without a limit (266). Deploy the places-search function from before 422 first: the current one
-- calls take_places_backup(uuid). Run by a person, in one transaction.
begin;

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

  -- Last the shared row, so a refused request never touches it.
  insert into private.api_rate as r (user_id, bucket, window_start, hits)
  values (c_all, 'guest_all', v_start, v_cost)
  on conflict (user_id, bucket, window_start) do update set hits = r.hits + v_cost
    where r.hits + v_cost <= p_hard
  returning r.hits into v_hits;
  if v_hits is null or v_hits > p_hard then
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

create or replace function public.give_back_ai_use(p_user uuid)
returns void
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $$
begin
  perform private.assert_service_caller();
  if p_user is null then return; end if;
  perform private.day_count_give_back('ai_user', private.sms_today(), p_user::text);
end;
$$;

drop function if exists public.take_places_backup(uuid);
delete from public.settings where key = 'places_backup_caller_cap';
delete from private.day_counts where name in ('places_backup_who', 'ai_back');
alter table private.day_counts drop constraint if exists day_counts_name_check;
alter table private.day_counts add constraint day_counts_name_check
  check (name in ('sms_sent', 'sms_verified', 'sms_refused', 'sms_phone',
                  'places_total', 'places_user', 'places_backup',
                  'ai_total', 'ai_user', 'ai_refused', 'ai_blocked',
                  'ai_chat', 'ai_brief', 'chat_flags'));

commit;
