-- A file someone else relies on cannot be deleted or overwritten by its uploader (migration 306, debug loop S2-4).
-- Rolls back; leaves nothing.
--
-- Run with:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/media_in_use_kept.test.sql

begin;

create or replace function pg_temp.become(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

-- Signed in as p_user for auth.uid() (so the owner-path triggers accept the write), without row rules in the way.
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

-- Rows the caller's delete actually removed (the storage API deletes through the same rules).
create or replace function pg_temp.deleted(p_name text) returns integer
language plpgsql as $$
declare v_n integer;
begin
  with d as (delete from storage.objects where bucket_id = 'task-media' and name = p_name returning 1)
  select count(*) into v_n from d;
  return v_n;
end;
$$;

-- Rows the caller's overwrite (an upsert of the same path) actually changed.
create or replace function pg_temp.replaced(p_name text) returns integer
language plpgsql as $$
declare v_n integer;
begin
  with u as (update storage.objects set metadata = jsonb_build_object('size', 1, 'mimetype', 'image/jpeg')
              where bucket_id = 'task-media' and name = p_name returning 1)
  select count(*) into v_n from u;
  return v_n;
end;
$$;

do $$
declare
  v_poster uuid := gen_random_uuid();
  v_worker uuid := gen_random_uuid();
  v_task   uuid;
  v_proof  text;
  v_chat   text;
  v_photo  text;
  v_loose  text;
  v_loose2 text;
begin
  -- Lets the test remove rows directly; the Storage API sets the same switch for its own deletes.
  perform set_config('storage.allow_delete_query', 'true', true);

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'miuk+' || u.id || '@taskdrop.test', '', now(), now(), now()
  from (values (v_poster), (v_worker)) as u(id);
  insert into public.profiles (id, display_name) values (v_poster, 'MIUK Poster'), (v_worker, 'MIUK Worker')
  on conflict (id) do nothing;
  insert into public.wallets (user_id) values (v_poster), (v_worker) on conflict (user_id) do nothing;

  v_proof  := v_worker || '/proof-1.jpg';
  v_chat   := v_worker || '/chat-1.jpg';
  v_loose  := v_worker || '/never-used.jpg';
  v_loose2 := v_worker || '/never-used-2.jpg';
  v_photo  := v_poster || '/task-1.jpg';
  insert into storage.objects (bucket_id, name, metadata)
  select 'task-media', n, jsonb_build_object('size', 1000, 'mimetype', 'image/jpeg')
    from unnest(array[v_proof, v_chat, v_loose, v_loose2, v_photo]) n;

  insert into public.tasks (poster_id, pillar, title, benchmark_minor, time_limit_minutes)
  values (v_poster, 'services', 'media in use kept', 100000, 240) returning id into v_task;
  update public.tasks set media_path = v_photo where id = v_task;

  perform pg_temp.claims(v_worker);
  insert into public.task_proofs (task_id, worker_id, summary, files)
  values (v_task, v_worker, 'Fixed the tap and cleaned up after',
          jsonb_build_array(jsonb_build_object('path', v_proof, 'label', 'after')));
  insert into public.messages (task_id, sender_id, body) values (v_task, v_worker, '::media::' || v_chat);
  perform pg_temp.as_operator();

  assert private.task_media_in_use(v_proof), 'a handed-in proof file is in use';
  assert private.task_media_in_use(v_chat), 'a sent chat photo is in use';
  assert private.task_media_in_use(v_photo), 'a task''s photo is in use';
  assert not private.task_media_in_use(v_loose), 'a file nothing points at is not in use';
  assert not private.task_media_in_use(null), 'no path is not in use';

  -- The helper cannot delete or swap what the customer is judging, nor a photo already sent.
  perform pg_temp.become(v_worker);
  assert pg_temp.replaced(v_proof) = 0, 'FAIL: the helper overwrote a handed-in proof file';
  assert pg_temp.deleted(v_proof) = 0, 'FAIL: the helper deleted a handed-in proof file';
  assert pg_temp.replaced(v_chat) = 0, 'FAIL: the sender overwrote a chat photo after sending it';
  assert pg_temp.deleted(v_chat) = 0, 'FAIL: the sender deleted a chat photo after sending it';
  -- Their own unused files stay theirs to replace and remove.
  assert pg_temp.replaced(v_loose2) = 1, 'the owner can still replace a file nothing uses';
  assert pg_temp.deleted(v_loose) = 1, 'the owner can still delete a file nothing uses';

  -- The poster cannot pull the live task's photo from under it (the edit screen's clear, before saving).
  perform pg_temp.become(v_poster);
  assert pg_temp.deleted(v_photo) = 0, 'FAIL: the poster deleted the photo a task still shows';
  assert pg_temp.deleted(v_loose2) = 0, 'FAIL: someone deleted a file in another person''s folder';

  -- Once the task no longer points at it, the photo is the poster's to remove.
  perform pg_temp.as_operator();
  update public.tasks set media_path = null where id = v_task;
  perform pg_temp.become(v_poster);
  assert pg_temp.deleted(v_photo) = 1, 'a photo no task uses any more can be removed';

  perform pg_temp.as_operator();
  assert exists (select 1 from storage.objects where name = v_proof), 'the proof file is still there';
  assert exists (select 1 from storage.objects where name = v_chat), 'the chat photo is still there';

  -- The other places a file is relied on.
  update public.profiles set avatar_url = v_loose2 where id = v_worker;
  assert private.task_media_in_use(v_loose2), 'a profile picture is in use';
  update public.profiles set avatar_url = null where id = v_worker;
  assert not private.task_media_in_use(v_loose2), 'a dropped profile picture is no longer in use';

  raise notice 'PASS: media_in_use_kept';
end;
$$;

rollback;
