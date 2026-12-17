-- 412: the limits on password and code sign-in.
--
-- 1. A password try is counted before the password is looked at, one at a time for a name and for an address, so the
--    limit holds however many tries arrive together.
-- 2. The limit is per name and address together. A name also has a wider limit across addresses, which does not apply
--    to an address that has signed in to that name before.
-- 3. A login code has its own tries for whoever asked for it and separate ones for everybody else.
--
-- Only adds. The earlier functions (088, 128, 077) stay for phone-auth and password-auth until the new ones deploy.

-- ---------------------------------------------------------------------------------------------- 1, 2. passwords --

create or replace function public.take_password_attempt(p_username text, p_ip text)
returns table (wait_minutes integer, attempt_id bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pair_15m integer;
  v_pair_24h integer;
  v_ip_15m   integer;
  v_ip_24h   integer;
  v_name_15m integer;
  v_name_24h integer;
  v_known    boolean;
begin
  -- The name first, then the address: always this order, so two callers never wait on each other.
  perform pg_advisory_xact_lock(hashtextextended('password-name|' || p_username, 412));
  if p_ip is not null then
    perform pg_advisory_xact_lock(hashtextextended('password-address|' || p_ip, 412));
  end if;

  select count(*) filter (where a.username = p_username and a.ip is not distinct from p_ip and a.at > now() - interval '15 minutes'),
         count(*) filter (where a.username = p_username and a.ip is not distinct from p_ip),
         count(*) filter (where p_ip is not null and a.ip = p_ip and a.at > now() - interval '15 minutes'),
         count(*) filter (where p_ip is not null and a.ip = p_ip),
         count(*) filter (where a.username = p_username and a.at > now() - interval '15 minutes'),
         count(*) filter (where a.username = p_username)
    into v_pair_15m, v_pair_24h, v_ip_15m, v_ip_24h, v_name_15m, v_name_24h
    from public.password_attempts a
   where not a.ok
     and a.at > now() - interval '24 hours'
     and (a.username = p_username or (p_ip is not null and a.ip = p_ip));

  -- password_attempts is kept for 30 days (run_housekeeping).
  v_known := p_ip is not null and exists (
    select 1 from public.password_attempts a where a.username = p_username and a.ip = p_ip and a.ok);

  wait_minutes := case
    when v_pair_24h >= 20 or v_ip_24h >= 200 or (not v_known and v_name_24h >= 100) then 24 * 60
    when v_pair_15m >= 8  or v_ip_15m >= 40  or (not v_known and v_name_15m >= 40)  then 15
    else 0
  end;
  if wait_minutes = 0 then
    insert into public.password_attempts (username, ip, ok) values (p_username, p_ip, false) returning id into attempt_id;
  end if;
  return next;
end;
$$;
comment on function public.take_password_attempt(text, text) is
  '412: may this password be tried? Counts the try as it answers. settle_password_attempt says how it went.';

create or replace function public.settle_password_attempt(p_id bigint, p_result text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_title constant text := 'Wrong password entered on your account';
  v_name  text;
  v_15m   integer;
  v_24h   integer;
  v_user  uuid;
begin
  if p_result = 'ok' then
    update public.password_attempts set ok = true where id = p_id;
    return;
  elsif p_result = 'void' then -- the password was never judged
    delete from public.password_attempts where id = p_id and not ok;
    return;
  elsif p_result is distinct from 'wrong' then
    raise exception 'Unknown result' using errcode = '22023';
  end if;

  select a.username into v_name from public.password_attempts a where a.id = p_id;
  if v_name is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('password-name|' || v_name, 412));

  select count(*) filter (where a.at > now() - interval '15 minutes'), count(*)
    into v_15m, v_24h
    from public.password_attempts a
   where a.username = v_name and not a.ok and a.at > now() - interval '24 hours';
  if v_15m < 8 and v_24h < 20 then return; end if;

  select p.id into v_user from public.profiles p where p.username = v_name and p.deleted_at is null;
  -- One notice a day, however long it goes on.
  if v_user is null or exists (
    select 1 from public.notifications n
     where n.user_id = v_user and n.title = c_title and n.created_at > now() - interval '24 hours') then
    return;
  end if;
  perform private.notify(v_user, 'security', c_title,
    'Several wrong passwords were entered for your username. Not you? Set a new password in Account & settings.');
end;
$$;
comment on function public.settle_password_attempt(bigint, text) is
  '412: how a counted password try went: ok, wrong, or void (not judged, so not counted).';

revoke all on function public.take_password_attempt(text, text) from public, anon, authenticated;
revoke all on function public.settle_password_attempt(bigint, text) from public, anon, authenticated;
grant execute on function public.take_password_attempt(text, text) to service_role;
grant execute on function public.settle_password_attempt(bigint, text) to service_role;

-- ------------------------------------------------------------------------------------------------ 3. login codes --

alter table public.auth_codes
  add column if not exists asked_from text,
  add column if not exists other_attempts integer not null default 0;
comment on column public.auth_codes.asked_from is
  '412: a keyed hash of the app install (or the address) that asked for this code. Null: a code from before 412.';
comment on column public.auth_codes.other_attempts is
  '412: tries from anywhere else, counted apart from the asker''s own (attempts).';

create or replace function public.take_code_guess(p_phone text, p_from text, p_max integer)
returns table (out_code text, out_expires timestamptz)
language sql
security definer
set search_path = ''
as $$
  update public.auth_codes c
     set attempts = c.attempts + case when c.asked_from is null or c.asked_from = p_from then 1 else 0 end,
         other_attempts = c.other_attempts + case when c.asked_from is null or c.asked_from = p_from then 0 else 1 end
   where c.phone = p_phone
     and case when c.asked_from is null or c.asked_from = p_from then c.attempts else c.other_attempts end < p_max
  returning c.code, c.expires_at;
$$;
comment on function public.take_code_guess(text, text, integer) is
  '412: counts one try at a login code and returns the stored hash, or no row when those tries are used up.';
revoke all on function public.take_code_guess(text, text, integer) from public, anon, authenticated;
grant execute on function public.take_code_guess(text, text, integer) to service_role;
