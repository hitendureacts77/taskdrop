-- Migration 370: api_rate_spend_ip counts a signed-in request against the person's limit and the address's limit in
-- one call (security gap A).
--
-- What is asserted:
--   1. The person is counted as api_rate_spend counts them, and answers 'user' once over.
--   2. Two people from one address share the address's budget; over it the answer is 'ip'.
--   3. A request the person's limit refused never charges the address; a request the address refused is not added.
--   4. No address key (null, the person's own id, all zeros): the person's limit only, nothing stored for an address.
--   5. Only the service role can call it; a signed-in person and anon can neither call it nor read or write the
--      counter table (private.api_rate) where the hashed address keys live.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rate_limit_ip.test.sql

begin;

do $$
declare
  a    uuid := gen_random_uuid();
  b    uuid := gen_random_uuid();
  c    uuid := gen_random_uuid();
  ip   uuid := gen_random_uuid();
  ip2  uuid := gen_random_uuid();
  v    text;
  hits integer;
  sig  constant text := 'public.api_rate_spend_ip(uuid, text, integer, integer, uuid, integer, integer)';
begin
  -- 1. person limit 5, address limit 8
  v := public.api_rate_spend_ip(a, 'write', 5, 5, ip, 8);
  if v <> 'ok' then raise exception 'FAIL: 5 of 5 should fit, got %', v; end if;
  v := public.api_rate_spend_ip(a, 'write', 5, 1, ip, 8);
  if v <> 'user' then raise exception 'FAIL: over the person limit should answer user, got %', v; end if;
  select r.hits into hits from private.api_rate r where r.user_id = a and r.bucket = 'write';
  if hits <> 6 then raise exception 'FAIL: the person counts every request, as api_rate_spend, got %', hits; end if;

  -- 3a. the refused request did not charge the address
  select r.hits into hits from private.api_rate r where r.user_id = ip and r.bucket = 'ip_write';
  if hits <> 5 then raise exception 'FAIL: the address should only count what the person limit let through, got %', hits; end if;

  -- 2. a second person on the same address: 3 more fit (5 + 3 = 8), the next does not
  v := public.api_rate_spend_ip(b, 'write', 5, 3, ip, 8);
  if v <> 'ok' then raise exception 'FAIL: 8 of 8 on the address should fit, got %', v; end if;
  v := public.api_rate_spend_ip(b, 'write', 5, 1, ip, 8);
  if v <> 'ip' then raise exception 'FAIL: over the address limit should answer ip, got %', v; end if;

  -- 3b. the address refusal was not added
  select r.hits into hits from private.api_rate r where r.user_id = ip and r.bucket = 'ip_write';
  if hits <> 8 then raise exception 'FAIL: a refused request must not be added to the address, got %', hits; end if;

  -- buckets apart on the address; another address has its own budget
  if public.api_rate_spend_ip(c, 'read', 50, 1, ip, 8) <> 'ok' then raise exception 'FAIL: reads have their own address budget'; end if;
  if public.api_rate_spend_ip(c, 'write', 5, 1, ip2, 8) <> 'ok' then raise exception 'FAIL: another address has its own budget'; end if;

  -- 4. no usable address key: the person's limit only
  if public.api_rate_spend_ip(c, 'upload', 5, 1, null, 1) <> 'ok' then raise exception 'FAIL: no address means person limit only'; end if;
  if public.api_rate_spend_ip(c, 'upload', 5, 1, c, 1) <> 'ok' then raise exception 'FAIL: the person id is never an address key'; end if;
  if public.api_rate_spend_ip(c, 'upload', 5, 1, '00000000-0000-0000-0000-000000000000', 1) <> 'ok' then
    raise exception 'FAIL: the all-zero key is never an address key';
  end if;
  if exists (select 1 from private.api_rate r where r.bucket = 'ip_upload') then
    raise exception 'FAIL: nothing should be stored for a missing address';
  end if;

  -- 5. grants on the function
  if has_function_privilege('anon', sig, 'execute') then raise exception 'FAIL: anon must not call api_rate_spend_ip'; end if;
  if has_function_privilege('authenticated', sig, 'execute') then raise exception 'FAIL: a signed-in person must not call api_rate_spend_ip'; end if;
  if has_function_privilege('public', sig, 'execute') then raise exception 'FAIL: public must not call api_rate_spend_ip'; end if;
  if not has_function_privilege('service_role', sig, 'execute') then raise exception 'FAIL: the api function (service role) must call api_rate_spend_ip'; end if;

  -- 5. the counter table and its schema are closed to the app
  if has_schema_privilege('anon', 'private', 'usage') or has_schema_privilege('authenticated', 'private', 'usage') then
    raise exception 'FAIL: the app roles must not use the private schema';
  end if;
  if has_table_privilege('anon', 'private.api_rate', 'select, insert, update, delete')
     or has_table_privilege('authenticated', 'private.api_rate', 'select, insert, update, delete') then
    raise exception 'FAIL: the app roles must not read or write private.api_rate';
  end if;

  raise notice 'rate limit ip ok';
end;
$$;

-- The same, tried for real as a signed-in person and as anon: every attempt must fail with a permission error.
set local role authenticated;
do $$
begin
  begin
    perform public.api_rate_spend_ip(gen_random_uuid(), 'read', 300, 1, gen_random_uuid(), 1200);
    raise exception 'FAIL: authenticated called api_rate_spend_ip';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from private.api_rate limit 1;
    raise exception 'FAIL: authenticated read private.api_rate';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

set local role anon;
do $$
begin
  begin
    perform public.api_rate_spend_ip(gen_random_uuid(), 'read', 300, 1, gen_random_uuid(), 1200);
    raise exception 'FAIL: anon called api_rate_spend_ip';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into private.api_rate (user_id, bucket, window_start, hits) values (gen_random_uuid(), 'ip_read', now(), 1);
    raise exception 'FAIL: anon wrote private.api_rate';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

rollback;
