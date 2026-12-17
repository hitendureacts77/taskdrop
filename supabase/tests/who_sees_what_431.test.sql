-- Who sees what after a hire ends, a block or an account deletion (migration 431). Rolls back; leaves nothing.
--
--   1. The exact address: the worker on the job keeps it, also when blocked; after the job a block by either side
--      closes it. Deleting an account erases it, and only for that person's own requests.
--   2. An older deleted account with a problem still open keeps the address until that ends; housekeeping erases it.
--   3. Guests: nothing about a suspended person in the numbers, the offer counts and the review cards.
--   4. Public photos: only those of the worker whose work was approved.
--   5. Chat files: a later worker does not open the ones sent before; both people of a finished job open theirs.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/who_sees_what_431.test.sql

begin;

-- psql is postgres, which private.is_admin() treats as an admin: the real rule (user_roles) stands in here.
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = 'public' as
$$ select coalesce(private.has_role(auth.uid(), 'admin'), false) $$;

-- Signed in as p_user for auth.uid(); null is the api asking for a guest.
create or replace function pg_temp.claims(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    case when p_user is null then '{"role":"service_role"}' else json_build_object('sub', p_user, 'role', 'authenticated')::text end, true);
end;
$$;

-- How many address rows the read rule lets p_user see for a task.
create or replace function pg_temp.addresses(p_user uuid, p_task uuid) returns integer
language plpgsql as $$
declare v integer;
begin
  perform pg_temp.claims(p_user);
  perform set_config('role', 'authenticated', true);
  select count(*) into v from public.task_private where task_id = p_task;
  perform set_config('role', 'postgres', true);
  return v;
end;
$$;

create or replace function pg_temp.person(p_name text) returns uuid
language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'wsw431+' || v || '@taskdrop.test', '', now(), now(), now());
  insert into public.profiles (id, display_name) values (v, p_name) on conflict (id) do update set display_name = excluded.display_name;
  insert into public.wallets (user_id) values (v) on conflict (user_id) do nothing;
  return v;
end;
$$;

create or replace function pg_temp.task(p_poster uuid, p_title text) returns uuid
language plpgsql as $$
declare v uuid;
begin
  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes, loc_label, loc_lat, loc_lng)
  values (p_poster, 'services', p_title, 100000, 240, 'Madhapur, Hyderabad', 17.4506, 78.3928) returning id into v;
  update public.task_private set address = 'Flat 4, Test Street' where task_id = v;
  return v;
end;
$$;

create or replace function pg_temp.hire(p_task uuid, p_worker uuid, p_status text, p_at timestamptz) returns void
language plpgsql as $$
declare v uuid;
begin
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values (p_task, p_worker, 100000, 240) returning id into v;
  insert into public.assignments (task_id, bid_id, worker_id, escrow_minor, status, created_at)
  values (p_task, v, p_worker, 103000, p_status::public.assignment_status, p_at);
end;
$$;

do $$
declare
  v_poster   uuid := pg_temp.person('WSW Poster');
  v_worker   uuid := pg_temp.person('WSW Worker');
  v_left     uuid := pg_temp.person('WSW Left');
  v_stranger uuid := pg_temp.person('WSW Stranger');
  v_bad      uuid := pg_temp.person('WSW Suspended');
  v_gone     uuid := pg_temp.person('WSW Gone');
  v_old      uuid := pg_temp.person('WSW Old');
  v_job uuid; v_live uuid; v_open uuid; v_bad_open uuid; v_done uuid; v_off uuid; v_old_job uuid;
  v_early text; v_late text; v_own text; v_left_photo text; v_good_photo text;
  v_out jsonb; v_n integer; v_failed boolean;
begin
  v_early := v_poster || '/early.jpg'; v_late := v_poster || '/late.jpg'; v_own := v_worker || '/own.jpg';
  v_left_photo := v_left || '/left.jpg'; v_good_photo := v_worker || '/good.jpg';

  -- One job: v_left was hired first and left, v_worker did it.
  v_job := pg_temp.task(v_poster, 'wsw job');
  perform pg_temp.hire(v_job, v_left, 'refunded', now() - interval '5 days');
  perform pg_temp.hire(v_job, v_worker, 'started', now() - interval '2 days');
  update public.tasks set status = 'TASK_STARTED', want_photos = true, photos_public = true where id = v_job;

  -- ---- 1. the address ----
  assert pg_temp.addresses(v_worker, v_job) = 1, 'the worker on the job reads the address';
  assert pg_temp.addresses(v_left, v_job) = 0, 'a worker who left does not';
  insert into public.blocks (blocker_id, blocked_id) values (v_worker, v_poster);
  assert pg_temp.addresses(v_worker, v_job) = 1, 'a block during the job does not hide where the job is';
  update public.tasks set status = 'DISPUTED' where id = v_job;
  assert pg_temp.addresses(v_worker, v_job) = 1, 'nor while a problem is looked at';
  delete from public.blocks where blocker_id = v_worker;

  update public.tasks set status = 'WORK_DONE' where id = v_job;
  update public.assignments set status = 'released' where task_id = v_job and worker_id = v_worker;
  update public.tasks set status = 'COMPLETED', completed_at = now() where id = v_job;
  assert pg_temp.addresses(v_worker, v_job) = 1, 'after the job it stays as before';
  insert into public.blocks (blocker_id, blocked_id) values (v_poster, v_worker);
  assert pg_temp.addresses(v_worker, v_job) = 0, 'the customer blocked the worker: closed';
  delete from public.blocks where blocker_id = v_poster;
  insert into public.blocks (blocker_id, blocked_id) values (v_worker, v_poster);
  assert pg_temp.addresses(v_worker, v_job) = 0, 'the worker blocked the customer: closed too';
  assert pg_temp.addresses(v_poster, v_job) = 1, 'the customer always reads their own address';
  delete from public.blocks where blocker_id = v_worker;
  assert pg_temp.addresses(v_stranger, v_job) = 0, 'a stranger never does';

  -- ---- 4. public photos ----
  insert into public.task_proofs (task_id, worker_id, summary, files) values
    (v_job, v_left, 'photos before the work', jsonb_build_array(jsonb_build_object('path', v_left_photo, 'label', 'before'))),
    (v_job, v_worker, 'the work is done', jsonb_build_array(jsonb_build_object('path', v_good_photo, 'label', 'after')));
  perform pg_temp.claims(v_stranger);
  assert (select count(*) from public.worker_proof_photos(v_worker)) = 1, 'the approved work shows on the profile';
  assert (select count(*) from public.worker_proof_photos(v_left)) = 0, 'a worker who left has nothing to show for it';
  assert private.can_read_task_media(v_good_photo, v_stranger), 'a stranger opens the approved photo';
  assert not private.can_read_task_media(v_left_photo, v_stranger), 'but not the photo of the one who left';
  assert private.can_read_task_media(v_left_photo, v_left), 'who still opens their own';
  assert private.can_read_task_media(v_left_photo, v_poster), 'and so does the customer';
  assert private.can_read_task_media(v_good_photo, v_worker) and private.can_read_task_media(v_good_photo, v_poster),
    'both sides of the finished job open its proof';
  perform pg_temp.claims(null);
  assert (select count(*) from public.guest_proof_photos(v_worker)) = 1, 'guests still see approved work';
  assert (select count(*) from public.guest_proof_photos(v_left)) = 0, 'and nothing of the one who left';
  assert public.guest_public_media(array[v_good_photo, v_left_photo]) = array[v_good_photo], 'the same for the files';

  -- ---- 5. chat files ----
  insert into public.messages (task_id, sender_id, body, created_at) values
    (v_job, v_poster, '::media::' || v_early, now() - interval '4 days'),
    (v_job, v_poster, '::media::' || v_late, now() - interval '1 day'),
    (v_job, v_worker, '::media::' || v_own, now() - interval '1 day');
  assert not private.can_read_task_media(v_early, v_worker), 'a file sent to the worker before stays with them';
  assert private.can_read_task_media(v_late, v_worker), 'a file sent since the hire opens';
  assert private.can_read_task_media(v_own, v_worker) and private.can_read_task_media(v_own, v_poster), 'both sides open the worker''s file';
  assert private.can_read_task_media(v_early, v_poster), 'the customer opens everything in the chat';
  assert not private.can_read_task_media(v_late, v_left) and not private.can_read_task_media(v_late, v_stranger), 'nobody else does';

  -- ---- 3. guests and a suspended person ----
  v_open := pg_temp.task(v_poster, 'wsw open');
  v_bad_open := pg_temp.task(v_bad, 'wsw suspended open');
  insert into public.bids (task_id, worker_id, price_minor, time_limit_minutes) values
    (v_open, v_stranger, 90000, 240), (v_open, v_bad, 80000, 240), (v_bad_open, v_stranger, 70000, 240);
  insert into public.reviews (task_id, author_id, subject_id, about_role, rating, comment)
  values (v_job, v_poster, v_worker, 'worker', 5, 'wsw good');
  perform pg_temp.claims(null);
  assert public.guest_bid_counts(array[v_open, v_bad_open]) = jsonb_build_object(v_open, 2, v_bad_open, 1), 'before: every offer counts';
  assert (public.public_profile_stats(v_bad) ->> 'tasksPosted')::int = 1, 'before: the numbers show';
  assert (select x -> 'author' ->> 'display_name' from public.guest_reviews_about(v_worker, 'worker') x) is not null, 'before: the writer''s card';

  insert into public.user_suspensions (user_id, reason) values (v_bad, 'wsw test'), (v_poster, 'wsw test');
  assert public.guest_bid_counts(array[v_bad_open]) = '{}'::jsonb, 'no count on a suspended person''s post';
  assert (public.public_profile_stats(v_bad) ->> 'tasksPosted')::int = 0, 'no numbers about a suspended person for guests';
  assert (public.public_profile_stats(v_worker) ->> 'jobsDone')::int = 1, 'other people''s numbers stay';
  select x into v_out from public.guest_reviews_about(v_worker, 'worker') x;
  assert v_out ->> 'comment' = 'wsw good' and v_out -> 'author' = 'null'::jsonb, 'the review stays, without the suspended writer''s card: ' || v_out::text;
  perform pg_temp.claims(v_bad);
  assert (public.public_profile_stats(v_bad) ->> 'tasksPosted')::int = 1, 'signed in, the person still sees their own';
  perform pg_temp.claims(null);
  delete from public.user_suspensions where user_id = v_poster;
  assert public.guest_bid_counts(array[v_open]) = jsonb_build_object(v_open, 1), 'a suspended worker''s offer is not counted';

  -- ---- 2. deletion ----
  perform set_config('request.jwt.claims', '', true);
  v_done := pg_temp.task(v_gone, 'wsw done');
  perform pg_temp.hire(v_done, v_worker, 'released', now() - interval '3 days');
  update public.tasks set status = 'COMPLETED', completed_at = now(), funded_at = now() where id = v_done;
  v_off := pg_temp.task(v_gone, 'wsw open too');
  v_live := pg_temp.task(v_gone, 'wsw problem');
  perform pg_temp.hire(v_live, v_worker, 'started', now() - interval '1 day');
  update public.tasks set status = 'DISPUTED', funded_at = now() where id = v_live;
  begin
    perform private.delete_account(v_gone);
    v_failed := false;
  exception when others then v_failed := true;
  end;
  assert v_failed and (select count(*) from public.task_private where task_id in (v_done, v_off, v_live)) = 3,
    'no deletion, and no address lost, while a problem is open';
  update public.assignments set status = 'refunded' where task_id = v_live;
  update public.tasks set status = 'CANCELLED', completed_at = now() where id = v_live;
  perform private.delete_account(v_gone);
  assert not exists (select 1 from public.task_private where task_id in (v_done, v_off, v_live)), 'the deleted person''s addresses are gone';
  assert exists (select 1 from public.tasks where id = v_done), 'the paid job itself stays, as a money record';
  assert (select count(*) from public.task_private where task_id in (v_job, v_open, v_bad_open)) = 3, 'nobody else''s address is touched';

  -- An account deleted before 431, with a problem still open.
  v_old_job := pg_temp.task(v_old, 'wsw old');
  perform pg_temp.hire(v_old_job, v_worker, 'started', now() - interval '1 day');
  update public.tasks set status = 'DISPUTED' where id = v_old_job;
  update public.profiles set deleted_at = now() where id = v_old;
  perform private.forget_task_addresses();
  assert pg_temp.addresses(v_worker, v_old_job) = 1, 'kept while the problem is open';
  update public.assignments set status = 'released' where task_id = v_old_job;
  update public.tasks set status = 'COMPLETED', completed_at = now() where id = v_old_job;
  perform pg_temp.claims(null);
  v_out := public.run_housekeeping();
  assert (v_out ->> 'task_addresses')::int >= 1 and v_out ? 'whatsapp_signins', 'housekeeping reports it: ' || v_out::text;
  assert not exists (select 1 from public.task_private where task_id = v_old_job), 'and the address is gone once it ended';
  select count(*) into v_n from public.task_private where task_id in (v_job, v_open, v_bad_open);
  assert v_n = 3, 'still nobody else''s';
end;
$$;

-- The doors are as closed as before.
do $$
begin
  assert not has_function_privilege('authenticated', 'private.forget_task_addresses(uuid)', 'execute'), 'nobody calls the eraser';
  assert not has_function_privilege('anon', 'private.can_read_task_media(text, uuid)', 'execute')
     and has_function_privilege('authenticated', 'private.can_read_task_media(text, uuid)', 'execute')
     and has_function_privilege('authenticated', 'private.user_working_task(uuid, uuid)', 'execute'), 'the read rules';
  assert not has_function_privilege('authenticated', 'public.guest_bid_counts(uuid[])', 'execute')
     and not has_function_privilege('authenticated', 'public.guest_public_media(text[])', 'execute')
     and has_function_privilege('service_role', 'public.guest_public_media(text[])', 'execute'), 'guest functions are the api''s';
  assert not has_function_privilege('anon', 'public.public_profile_stats(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'private.delete_account(uuid, uuid, text)', 'execute'), 'numbers and deletion';
end;
$$;

rollback;
