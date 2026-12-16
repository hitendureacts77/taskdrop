-- Migrations 403, 404 and 405 (holes H45 and H64, debug ledger L2-5; 16 Dec 2026).
--
--   1. H45 a signed-in person cannot read when anyone last signed out of all devices; their own goal fields still read.
--   2. H64 a suspended person's posts, card, photo, reviews page and questions are gone for a guest, and they leave the
--      top-helper lists; a person who is not suspended stays; lifting the suspension brings everything back.
--   3. L2-5 Sales and Viewer get no amounts from admin_account_deletion_check; Support still gets the full answer.
--
-- One transaction, rolled back.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/server_lows_403_405.test.sql

begin;

-- As in admin_db_guards_386.test.sql: psql is postgres, which private.is_admin() treats as an admin, so the real
-- rule (the admin role in user_roles) stands in for this transaction.
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = 'public' as
$$ select coalesce(private.has_role(auth.uid(), 'admin'), false) $$;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.as_owner() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end;
$$;

create or replace function pg_temp.make_user(p_name text) returns uuid
language plpgsql as $$
declare v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'lows403+' || v_user || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v_user, p_name) on conflict (id) do update set display_name = p_name;
  return v_user;
end;
$$;

-- 1. H45
do $$
declare v_col text;
begin
  foreach v_col in array array['sessions_revoked_at', 'sessions_keep_session'] loop
    if has_column_privilege('authenticated', 'public.profiles', v_col, 'SELECT') then
      raise exception 'FAIL: H45 a signed-in person can read profiles.%', v_col;
    end if;
    if not has_column_privilege('service_role', 'public.profiles', v_col, 'SELECT') then
      raise exception 'FAIL: H45 the server can no longer read profiles.%', v_col;
    end if;
  end loop;
  foreach v_col in array array['weekly_goal_minor', 'earn_goal', 'referral_code', 'last_seen_at'] loop
    if not has_column_privilege('authenticated', 'public.profiles', v_col, 'SELECT') then
      raise exception 'FAIL: H45 the api can no longer read profiles.% as the person', v_col;
    end if;
  end loop;
end;
$$;

-- 2. H64
create or replace function pg_temp.guest_sees(p_user uuid, p_task uuid) returns text
language sql as $$
  select concat_ws(',',
    case when exists (select 1 from public.guest_open_posts(null, 10, null, null, null, null, null, null, p_user) j) then 'posts' end,
    case when exists (select 1 from public.guest_open_posts_near(null, 10, null, null, null, null, null, null, null, array[p_task]) j) then 'posts_near' end,
    case when exists (select 1 from public.guest_helpers(300) j where j ->> 'id' = p_user::text) then 'helpers' end,
    case when exists (select 1 from public.guest_helpers_near(300, 12.93, 12.94, 77.61, 77.62) j where j ->> 'id' = p_user::text) then 'helpers_near' end,
    case when public.guest_profile(p_user) is not null then 'profile' end,
    case when exists (select 1 from public.guest_reviews_about(p_user, 'poster', 10)) then 'reviews' end,
    case when jsonb_array_length(public.guest_task_questions(p_task)) > 0 then 'questions' end,
    case when cardinality(public.guest_public_media(array[p_user || '/avatar/face.jpg'])) > 0 then 'photo' end,
    case when exists (select 1 from private.top_earners_live('new_talent', 30) e where e.id = p_user) then 'top' end)
$$;

do $$
declare
  v_bad  uuid := pg_temp.make_user('Lows Suspended');
  v_good uuid := pg_temp.make_user('Lows Fine');
  v_tb   uuid;
  v_tg   uuid;
  v_all  text := 'posts,posts_near,helpers,helpers_near,profile,reviews,questions,photo,top';
  v_got  text;
  v_who  uuid;
  v_t    uuid;
begin
  insert into public.age_checks (user_id, birth_date, min_age, passed) values (v_bad, '1990-01-01', 18, true), (v_good, '1990-01-01', 18, true);
  -- "New talent" is newest first and "helpers" most recently seen first: both people lead them.
  update public.profiles
     set onboarded_at = now(), skills = array['cleaning'], loc_lat = 12.935, loc_lng = 77.615, loc_label = 'Koramangala',
         last_seen_at = now() + interval '1 day', created_at = now() + interval '1 day', avatar_url = id || '/avatar/face.jpg'
   where id in (v_bad, v_good);

  foreach v_who in array array[v_bad, v_good] loop
    insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, status)
    values (v_who, 'services', 'Lows 404', 100000, 240, 'OPEN'::task_status) returning id into v_t;
    if v_who = v_bad then v_tb := v_t; else v_tg := v_t; end if;
    insert into public.task_questions (task_id, asker_id, body)
    values (v_t, case when v_who = v_bad then v_good else v_bad end, 'What time suits you?');
    insert into public.reviews (task_id, author_id, subject_id, about_role, rating, comment)
    values (v_t, case when v_who = v_bad then v_good else v_bad end, v_who, 'poster', 5, 'Clear and quick');
  end loop;

  v_got := pg_temp.guest_sees(v_bad, v_tb);
  if v_got <> v_all then raise exception 'FAIL: H64 setup, a guest should see everything before: %', v_got; end if;

  insert into public.user_suspensions (user_id, reason) values (v_bad, 'test');

  v_got := pg_temp.guest_sees(v_bad, v_tb);
  if v_got <> '' then raise exception 'FAIL: H64 a guest still sees of a suspended person: %', v_got; end if;
  v_got := pg_temp.guest_sees(v_good, v_tg);
  if v_got <> v_all then raise exception 'FAIL: H64 someone who is not suspended lost something: %', v_got; end if;

  update public.user_suspensions set lifted_at = now() where user_id = v_bad;
  v_got := pg_temp.guest_sees(v_bad, v_tb);
  if v_got <> v_all then raise exception 'FAIL: H64 lifting the suspension did not bring everything back: %', v_got; end if;

  if has_function_privilege('anon', 'private.suspended_person_ids()', 'EXECUTE')
     or has_function_privilege('authenticated', 'private.suspended_person_ids()', 'EXECUTE') then
    raise exception 'FAIL: H64 the list of suspended people can be asked for directly';
  end if;
end;
$$;

-- 3. L2-5
do $$
declare
  v_person uuid := pg_temp.make_user('Lows Person');
  v_staff  uuid;
  v_role   text;
  v_out    jsonb;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, status)
  values (v_person, 'services', 'Lows 405', 100000, 240, 'TASK_STARTED'::task_status);

  foreach v_role in array array['sales', 'viewer', 'support', 'finance', 'admin'] loop
    v_staff := pg_temp.make_user('Lows ' || v_role);
    insert into public.user_roles (user_id, role) values (v_staff, 'admin');
    insert into public.admin_staff (user_id, staff_role) values (v_staff, v_role)
    on conflict (user_id) do update set staff_role = excluded.staff_role;
    perform pg_temp.become(v_staff);
    v_out := public.admin_account_deletion_check(v_person);
    perform pg_temp.as_owner();
    if v_role in ('sales', 'viewer') then
      if jsonb_array_length(v_out) <> 1 or v_out -> 0 ->> 'code' <> 'STAFF_ROLE' then
        raise exception 'FAIL: L2-5 % still reads what blocks a deletion: %', v_role, v_out;
      end if;
    elsif not v_out @> '[{"code": "TASKS_ACTIVE"}]' then
      raise exception 'FAIL: L2-5 % lost the full answer: %', v_role, v_out;
    end if;
  end loop;

  perform pg_temp.become(v_person);
  begin
    perform public.admin_account_deletion_check(v_person);
    perform pg_temp.as_owner();
    raise exception 'FAIL: L2-5 someone who is not staff got an answer';
  exception when others then
    perform pg_temp.as_owner();
    if sqlerrm not like 'Admins only%' then raise; end if;
  end;
  raise notice 'server_lows_403_405: ok';
end;
$$;

rollback;
