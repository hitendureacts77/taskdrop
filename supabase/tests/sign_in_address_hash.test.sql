-- Migration 373: the sign-in tables hold keyed hashes of network addresses, never the addresses.
--
-- What is asserted:
--   1. hit_auth_send_ip counts a hashed key exactly as it counted a raw address (same cap, same window maths).
--   2. private.scrub_raw_sign_in_addresses() removes raw addresses from auth_send_log (row deleted),
--      whatsapp_signins and password_attempts (ip set to null, the row kept), and keeps the hashed keys and the
--      device: / wa-reply: counters.
--   3. After the scrub nothing raw is left in the three columns.
--   4. Only the service role can run the scrub or hit_auth_send_ip; a signed-in person and anon cannot.
--
-- Everything runs inside one transaction that is rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/sign_in_address_hash.test.sql

begin;

do $$
declare
  k     text := gen_random_uuid()::text;   -- shaped like the functions' hashed keys
  ok    boolean;
  n     integer;
  wa_id uuid;
  res   jsonb;
  hash  constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  -- 1. limit maths unchanged for a hashed key: 3 fit, the 4th is refused and not counted
  for i in 1..3 loop
    ok := public.hit_auth_send_ip(k, 3, 60);
    if ok is not true then raise exception 'FAIL: send % of 3 should fit', i; end if;
  end loop;
  ok := public.hit_auth_send_ip(k, 3, 60);
  if ok is not false then raise exception 'FAIL: the 4th send should be refused'; end if;
  select sends into n from public.auth_send_log where ip = k;
  if n <> 3 then raise exception 'FAIL: a refused send must not be counted, got %', n; end if;
  -- an old window starts again at 1
  update public.auth_send_log set window_started_at = now() - interval '61 minutes' where ip = k;
  ok := public.hit_auth_send_ip(k, 3, 60);
  select sends into n from public.auth_send_log where ip = k;
  if ok is not true or n <> 1 then raise exception 'FAIL: a past window should restart at 1, got % / %', ok, n; end if;

  -- 2. raw rows as the old functions wrote them, next to rows that must stay
  insert into public.auth_send_log (ip, sends) values
    ('203.0.113.77', 2), ('2001:db8::1', 1), ('unknown', 4),
    ('device:test-install-373', 1), ('wa-reply:' || gen_random_uuid()::text, 1)
  on conflict (ip) do nothing;
  insert into public.whatsapp_signins (ref, secret_hash, expires_at, ip)
    values ('T373RAW1', 'x', now() + interval '10 minutes', '198.51.100.7') returning id into wa_id;
  insert into public.whatsapp_signins (ref, secret_hash, expires_at, ip)
    values ('T373HSH1', 'x', now() + interval '10 minutes', gen_random_uuid()::text);
  insert into public.password_attempts (username, ip, ok) values
    ('t373_user', '192.0.2.5', false), ('t373_user', k, false), ('t373_user', null, false);

  res := private.scrub_raw_sign_in_addresses();
  if (res->>'auth_send_log')::int < 3 or (res->>'whatsapp_signins')::int < 1 or (res->>'password_attempts')::int < 1 then
    raise exception 'FAIL: scrub counts too low: %', res;
  end if;

  if exists (select 1 from public.auth_send_log where ip in ('203.0.113.77', '2001:db8::1', 'unknown')) then
    raise exception 'FAIL: raw send counters should be deleted';
  end if;
  if not exists (select 1 from public.auth_send_log where ip = k)
     or not exists (select 1 from public.auth_send_log where ip = 'device:test-install-373')
     or not exists (select 1 from public.auth_send_log where ip like 'wa-reply:%') then
    raise exception 'FAIL: hashed, device and wa-reply counters must be kept';
  end if;
  if (select ip from public.whatsapp_signins where id = wa_id) is not null then
    raise exception 'FAIL: the WhatsApp sign-in row should lose its address';
  end if;
  if not exists (select 1 from public.whatsapp_signins where id = wa_id) then
    raise exception 'FAIL: the WhatsApp sign-in row itself must be kept';
  end if;
  select count(*) into n from public.password_attempts where username = 't373_user';
  if n <> 3 then raise exception 'FAIL: password attempts must be kept (per-username lockout), got %', n; end if;
  if not exists (select 1 from public.password_attempts where username = 't373_user' and ip = k) then
    raise exception 'FAIL: a hashed attempt key must be kept';
  end if;

  -- 3. nothing raw left
  if exists (select 1 from public.auth_send_log
              where ip !~ hash and ip not like 'device:%' and ip not like 'wa-reply:%')
     or exists (select 1 from public.whatsapp_signins where ip is not null and ip !~ hash)
     or exists (select 1 from public.password_attempts where ip is not null and ip !~ hash) then
    raise exception 'FAIL: a raw address is still stored';
  end if;

  -- running it again changes nothing
  res := private.scrub_raw_sign_in_addresses();
  if res <> '{"auth_send_log": 0, "whatsapp_signins": 0, "password_attempts": 0}'::jsonb then
    raise exception 'FAIL: a second scrub should find nothing, got %', res;
  end if;

  -- 4. privileges (functions and tables only; the app roles hold USAGE on schema private by design)
  if has_function_privilege('anon', 'private.scrub_raw_sign_in_addresses()', 'execute')
     or has_function_privilege('authenticated', 'private.scrub_raw_sign_in_addresses()', 'execute') then
    raise exception 'FAIL: the app roles must not run the scrub';
  end if;
  if not has_function_privilege('service_role', 'private.scrub_raw_sign_in_addresses()', 'execute') then
    raise exception 'FAIL: the service role must run the scrub';
  end if;
  if has_function_privilege('anon', 'public.hit_auth_send_ip(text, integer, integer)', 'execute')
     or has_function_privilege('authenticated', 'public.hit_auth_send_ip(text, integer, integer)', 'execute') then
    raise exception 'FAIL: the app roles must not call hit_auth_send_ip';
  end if;
  -- Reading auth_send_log is covered by role_doors.test.sql; the other two are checked below as a signed-in person.
end;
$$;

-- A signed-in person cannot run it, whatever the catalogue says.
select set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
set local role authenticated;
do $$
begin
  begin
    perform private.scrub_raw_sign_in_addresses();
    raise exception 'FAIL: a signed-in person ran the scrub';
  exception when insufficient_privilege then null;
  end;
  -- Row rules (or missing grants) hide every row of the address tables from a signed-in person.
  begin
    if exists (select 1 from public.password_attempts where username = 't373_user')
       or exists (select 1 from public.whatsapp_signins where ref = 'T373HSH1') then
      raise exception 'FAIL: a signed-in person can read the address tables';
    end if;
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

rollback;
