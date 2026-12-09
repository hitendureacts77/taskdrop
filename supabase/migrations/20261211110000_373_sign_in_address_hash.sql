-- 373: the sign-in functions stop storing network addresses; the raw addresses already stored are removed.
--
-- PR 967 (migration 370) made the api function store only a keyed hash of the caller's address. Three sign-in
-- tables still held the raw address, only to answer "same address or not":
--   public.auth_send_log.ip       phone-auth's per-address code budget (hit_auth_send_ip, migrations 045, 088)
--   public.whatsapp_signins.ip    phone-auth's per-address WhatsApp start budget (migration 281)
--   public.password_attempts.ip   password-auth's per-address lockout (password_sign_in_gate and
--                                 record_password_attempt, migrations 048, 088, 128)
-- From this release the functions write, into the same text columns and through the same functions, a hash keyed
-- with the server key (HMAC-SHA256, supabase/functions/_shared/clientIp.ts), shaped like a uuid:
--   auth-send|<scope>  and  wa-start|<scope>   (phone-auth; IPv6 counted by its /64, as the api does)
--   pw-ip|<address>                            (password-auth; the exact address, so the lockout counts as before)
-- Labels differ from the api's (user-ip, guest, guestnet), so no key can equal another limiter's.
--
-- Nothing else reads these columns: no view, report, alert or cron job, and the admin app only has generated types.
-- The column types already hold the hash, so no column, table or function is added or changed for the limiters, and
-- the function deploy and this migration can land in either order (no fallback needed).
--
-- The scrub below cannot be undone, and that is intended (owner, 9 Dec: raw addresses must go). It keeps the rows
-- that are not addresses: uuid-shaped keys (the new hashes), 'device:<install id>' and 'wa-reply:<hashed number>'
-- in auth_send_log. Effect: every per-address counter starts again once (per-number, per-device, per-username and
-- daily limits are untouched). auth_send_log rows live a day past their window and whatsapp_signins rows a day
-- (prune, migration 281); password_attempts rows 30 days, so at most 30 days of password attempts are touched.
--
-- private.scrub_raw_sign_in_addresses() is kept so the scrub can be run again after the function deploy: a
-- release applies the database before the functions, and the old functions write raw addresses for those minutes.

create or replace function private.scrub_raw_sign_in_addresses()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash  constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_sends integer;
  v_wa    integer;
  v_pw    integer;
begin
  -- A send counter exists only for the limiter, so a raw-address row is deleted (its budget starts again).
  delete from public.auth_send_log
   where ip !~ v_hash and ip not like 'device:%' and ip not like 'wa-reply:%';
  get diagnostics v_sends = row_count;

  -- The sign-in rows are kept (status, phone, expiry); only the address goes.
  update public.whatsapp_signins set ip = null where ip is not null and ip !~ v_hash;
  get diagnostics v_wa = row_count;

  -- The attempts are kept (the per-username lockout and "has this person a password" read them); only the address goes.
  update public.password_attempts set ip = null where ip is not null and ip !~ v_hash;
  get diagnostics v_pw = row_count;

  return jsonb_build_object('auth_send_log', v_sends, 'whatsapp_signins', v_wa, 'password_attempts', v_pw);
end;
$$;

revoke all on function private.scrub_raw_sign_in_addresses() from public, anon, authenticated;
grant execute on function private.scrub_raw_sign_in_addresses() to service_role;

comment on function private.scrub_raw_sign_in_addresses() is
  'Removes raw network addresses from auth_send_log, whatsapp_signins and password_attempts (migration 373). Safe to run again.';

select private.scrub_raw_sign_in_addresses();

comment on column public.auth_send_log.ip is
  'Limiter key: a keyed hash of the caller''s address (auth-send|<scope>), device:<install id> or wa-reply:<hashed number>. Never a raw address (migration 373).';
comment on column public.whatsapp_signins.ip is
  'Keyed hash of the caller''s address (wa-start|<scope>) for the start limit. Never a raw address (migration 373).';
comment on column public.password_attempts.ip is
  'Keyed hash of the caller''s exact address (pw-ip|<address>) for the per-address lockout. Never a raw address (migration 373).';
