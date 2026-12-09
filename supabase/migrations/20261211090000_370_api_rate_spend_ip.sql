-- 370: a per-address limit for signed-in api calls, counted in the same call as the per-person limit (security gap A).
--
-- Until now the api function limited each signed-in PERSON (api_rate_spend, migration 143). Someone running many fake
-- accounts from one machine got one budget per account. Guests already have per-address limits (api_guest_spend,
-- migrations 154 and 157); signed-in callers had none.
--
-- api_rate_spend_ip counts both in ONE statement batch, so the api function makes the same single round trip it made
-- before (migration 315 and the latency work removed extra round trips; this must not add one back):
--   1. the person, exactly as api_rate_spend does (every request counts, so a person over the limit stays over);
--   2. only when the person's limit let the request through: the address, under bucket 'ip_<bucket>'. A request the
--      address refuses is not added, so the address's count is the requests it served, and one account far over its
--      own limit cannot use up an address shared by many people (carrier NAT).
-- Answers 'ok', 'user' (the person's limit) or 'ip' (the address's limit).
--
-- The address is never stored: p_ip is a keyed hash (HMAC-SHA256 with the server key, IPv6 counted by /64) made by
-- the api function (supabase/functions/_shared/clientIp.ts), shaped like a uuid, in the same private.api_rate table
-- the guest limiter already uses for its hashed address keys. So the rows are unlogged (315), closed to the app (084),
-- and cleaned by the same prune that deletes api_rate rows older than an hour (084, 262, 275). No new table.
--
-- api_rate_hit and api_rate_spend stay exactly as they are (migrations only add). The api function falls back to
-- api_rate_spend while this function is missing, so this migration and the function deploy can land in either order.

create or replace function public.api_rate_spend_ip(
  p_user           uuid,
  p_bucket         text,
  p_limit          integer,
  p_cost           integer,
  p_ip             uuid,
  p_ip_limit       integer,
  p_window_seconds integer default 60
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window integer := greatest(coalesce(p_window_seconds, 60), 1);
  v_start  timestamptz := to_timestamp(floor(extract(epoch from now()) / v_window) * v_window);
  -- A request always costs at least one; the cap keeps a bad argument from locking anyone out for the window.
  v_cost   integer := least(greatest(coalesce(p_cost, 1), 1), 100);
  v_hits   integer;
begin
  -- 1. The person, as api_rate_spend.
  insert into private.api_rate as r (user_id, bucket, window_start, hits)
  values (p_user, p_bucket, v_start, v_cost)
  on conflict (user_id, bucket, window_start) do update set hits = r.hits + v_cost
  returning r.hits into v_hits;
  if v_hits > p_limit then return 'user'; end if;

  -- No address (or a key that could collide with the person row or the shared guest row): the person's limit only.
  if p_ip is null or p_ip = p_user or p_ip = '00000000-0000-0000-0000-000000000000'::uuid then return 'ok'; end if;

  -- 2. The address, only charged when it still has room.
  insert into private.api_rate as r (user_id, bucket, window_start, hits)
  values (p_ip, 'ip_' || p_bucket, v_start, v_cost)
  on conflict (user_id, bucket, window_start) do update set hits = r.hits + v_cost
    where r.hits + v_cost <= p_ip_limit
  returning r.hits into v_hits;
  if v_hits is null or v_hits > p_ip_limit then return 'ip'; end if;
  return 'ok';
end;
$$;

-- Only our own server calls this (with the service key), as with api_rate_hit (084) and api_rate_spend (143).
revoke all on function public.api_rate_spend_ip(uuid, text, integer, integer, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.api_rate_spend_ip(uuid, text, integer, integer, uuid, integer, integer) to service_role;
