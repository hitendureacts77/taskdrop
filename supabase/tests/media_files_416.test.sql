-- Stored files (migration 416): hidden ones open for staff only, used ones stay as they are, new ones are registered.
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/media_files_416.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

-- Signed in as p_user for auth.uid(), without row rules in the way.
create or replace function pg_temp.claims(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
end;
$$;

create or replace function pg_temp.as_operator() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end;
$$;

-- Runs a statement; returns the error message, or null when it worked.
create or replace function pg_temp.try(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end;
$$;

-- psql signs in as the project owner, whom is_admin() always accepts. These are ordinary people, so it says no here.
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path to '' as $$ select false $$;

do $$
declare
  v_poster   uuid := gen_random_uuid();
  v_worker   uuid := gen_random_uuid();
  v_stranger uuid := gen_random_uuid();
  v_task     uuid;
  v_msg      uuid;
  v_pic      uuid := gen_random_uuid();
  v_spare    uuid := gen_random_uuid();
  v_photo    text;
  v_chat     text;
  v_video    text;
  v_new      text;
  v_free     text;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'mf416+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_worker), (v_stranger)) as u(id);
  insert into public.profiles (id, display_name) values (v_poster, 'MF416 Poster'), (v_worker, 'MF416 Worker'), (v_stranger, 'MF416 Stranger')
  on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_poster), (v_worker), (v_stranger) on conflict (user_id) do nothing;
  v_photo := v_poster || '/task.jpg';
  v_new   := v_worker || '/1765612345678-a1b2c3d4e5.mp4';
  v_free  := v_poster || '/free.jpg';

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'media files 416', 100000, 240) returning id into v_task;
  update public.tasks set media_path = v_photo where id = v_task;

  -- 1. A hidden task's photo, and a hidden file.
  assert private.can_read_task_media(v_photo, v_stranger), 'an open task''s photo is for everyone';
  assert private.guest_owns_media(v_poster, v_photo), 'and for guests';
  insert into public.content_hidden (task_id, reason) values (v_task, 'test');
  assert not private.can_read_task_media(v_photo, v_stranger), 'a hidden task''s photo is closed to others';
  assert private.can_read_task_media(v_photo, v_poster), 'its poster still sees it';
  delete from public.content_hidden where task_id = v_task;

  insert into public.media (id, owner, provider, path, purpose, kind, status, attached_at)
  values (gen_random_uuid(), v_poster, 'supabase', v_photo, 'task', 'image', 'hidden', now());
  assert not private.can_read_task_media(v_photo, v_stranger), 'a hidden file is closed to others';
  assert not private.can_read_task_media(v_photo, v_poster), 'and to its owner';
  assert not private.guest_owns_media(v_poster, v_photo), 'and to guests';
  update public.media set status = 'attached' where path = v_photo;
  assert private.can_read_task_media(v_photo, v_stranger), 'shown again once it is brought back';

  -- 2. Files in use. Support and feedback attachments and finds count as well as tasks and proofs.
  insert into public.media (id, owner, provider, path, purpose, kind, status, attached_at)
  values (v_pic, v_poster, 'imagekit', '/local/u/' || v_poster || '/' || v_pic || '.jpg', 'avatar', 'image', 'attached', now()),
         (v_spare, v_poster, 'imagekit', '/local/u/' || v_poster || '/' || v_spare || '.jpg', 'avatar', 'image', 'attached', now());
  update public.profiles set avatar_url = 'media:' || v_pic where id = v_poster;
  perform pg_temp.become(v_poster);
  assert not public.media_discard('media:' || v_pic), 'a picture in use is kept';
  assert public.media_discard('media:' || v_spare), 'one nothing uses can go';
  perform pg_temp.as_operator();
  assert pg_get_functiondef('public.media_discard(text)'::regprocedure) like '%task_media_in_use%', 'one list of uses';

  insert into storage.objects (bucket_id, name, version, metadata) values
    ('task-media', v_photo, 'v1', jsonb_build_object('size', 1000, 'mimetype', 'image/jpeg')),
    ('task-media', v_free,  'v1', jsonb_build_object('size', 1000, 'mimetype', 'image/jpeg'));
  assert pg_temp.try(format('update storage.objects set version = %L where name = %L', 'v2', v_photo)) like '%in use%',
    'the content of a file in use is not replaced, whoever writes';
  assert pg_temp.try(format('update storage.objects set version = %L where name = %L', 'v2', v_free)) is null,
    'a file nothing uses can be replaced';
  assert pg_temp.try(format('update storage.objects set last_accessed_at = now() where name = %L', v_photo)) is null,
    'the store''s own bookkeeping goes through';

  -- 3. A new file must be registered first.
  perform pg_temp.become(v_worker);
  assert pg_temp.try(format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'task-media', v_new)) is not null,
    'a file nobody registered is refused';
  perform public.media_begin(gen_random_uuid(), 'supabase', 'proof', 'video', null, v_new);
  assert pg_temp.try(format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'task-media', v_new)) is null,
    'a registered one is taken';
  perform pg_temp.become(v_stranger);
  assert pg_temp.try(format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'task-media', v_worker || '/other.mp4')) is not null,
    'never in another person''s folder';

  perform pg_temp.as_operator();
  assert not has_function_privilege('anon', 'private.upload_is_registered(text)', 'execute');
  assert not has_function_privilege('authenticated', 'private.file_is_hidden(text)', 'execute');

  raise notice 'PASS: media_files_416';
end;
$$;

rollback;
