-- Migration 440: the website's area requests. Only the server writes, only staff read, and no contact details fit.
--
-- Everything runs inside one transaction that is rolled back.
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/area_requests_440.test.sql

begin;

-- private.is_admin() is true for any psql session (migration 040), so it is replaced for this transaction by the real
-- rule, as in role_doors.test.sql. Rolled back at the end.
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = 'public' as
$$ select coalesce(private.has_role(auth.uid(), 'admin'), false) $$;

do $$
declare
  v_user uuid := gen_random_uuid();
  v_role text;
  v_bad  text;
  v_n    integer;
  v_ok   boolean;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'area440+' || v_user || '@taskdrop.test', '', now(), now(), now());

  -- The server saves, and tidies the spaces.
  perform set_config('role', 'service_role', true);
  if not public.save_area_request('  Kondapur,   Hyderabad ', 'both') then raise exception '440: a request was not saved'; end if;
  perform set_config('role', 'postgres', true);
  select count(*) into v_n from public.area_requests where area = 'Kondapur, Hyderabad' and interest = 'both';
  if v_n <> 1 then raise exception '440: expected one tidy row, got %', v_n; end if;

  -- A phone number, an email, markup, an empty area and an unknown interest are refused.
  foreach v_bad in array array['Call 98765 43210', 'me@example.com', '<b>Pune</b>', ' '] loop
    v_ok := false;
    begin
      perform public.save_area_request(v_bad, 'hire');
    exception when check_violation then v_ok := true;
    end;
    if not v_ok then raise exception '440: "%" was accepted', v_bad; end if;
  end loop;
  v_ok := false;
  begin
    perform public.save_area_request('Pune', 'everything');
  exception when check_violation then v_ok := true;
  end;
  if not v_ok then raise exception '440: an unknown interest was accepted'; end if;

  -- Nobody but the server may write.
  foreach v_role in array array['anon', 'authenticated'] loop
    perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', v_role)::text, true);
    perform set_config('role', v_role, true);
    v_ok := false;
    begin
      perform public.save_area_request('Pune', 'hire');
    exception when insufficient_privilege then v_ok := true;
    end;
    if not v_ok then raise exception '440: % may call save_area_request', v_role; end if;
    v_ok := false;
    begin
      insert into public.area_requests (area, interest) values ('Pune', 'hire');
    exception when insufficient_privilege then v_ok := true;
    end;
    if not v_ok then raise exception '440: % may insert', v_role; end if;
    perform set_config('role', 'postgres', true);
  end loop;

  -- An ordinary person sees no rows; a visitor may not read at all.
  perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  select count(*) into v_n from public.area_requests;
  if v_n <> 0 then raise exception '440: an ordinary person read % rows', v_n; end if;
  perform set_config('role', 'postgres', true);

  -- Staff read them.
  insert into public.user_roles (user_id, role) values (v_user, 'admin');
  perform set_config('role', 'authenticated', true);
  select count(*) into v_n from public.area_requests;
  if v_n <> 1 then raise exception '440: staff read % rows, expected 1', v_n; end if;

  perform set_config('role', 'anon', true);
  v_ok := false;
  begin
    select count(*) into v_n from public.area_requests;
  exception when insufficient_privilege then v_ok := true;
  end;
  if not v_ok then raise exception '440: a visitor may read the requests'; end if;

  -- A full day saves nothing more.
  perform set_config('role', 'postgres', true);
  insert into public.area_requests (area, interest) select 'Pune', 'hire' from generate_series(1, 1000);
  if public.save_area_request('Pune', 'hire') then raise exception '440: the daily cap did not hold'; end if;
end $$;

rollback;
