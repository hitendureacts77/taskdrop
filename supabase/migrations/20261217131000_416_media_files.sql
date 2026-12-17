-- 416: one rule for stored files, whichever store they are in.
--
--   1. What staff hide is closed to everyone but staff: a hidden task's photo, a hidden message's photo, and a
--      hidden file at a plain path (videos and documents), for guests too. Until now only "media:<id>" files knew.
--   2. A file in use stays as it is. media_discard asks private.task_media_in_use (306), which also knows support and
--      feedback attachments and Hunt finds. A trigger keeps the content of a stored file in use, whoever writes.
--   3. A new file in the task-media bucket must be one the api registered (media_begin, 152), which is where the daily
--      count and size limits are. The api registers first and then makes the upload address.
--
-- Each function is its live definition plus the lines marked "-- 416". Forward-only, safe to run twice, no data
-- change. supabase/tests/media_files_416.test.sql.

create or replace function private.file_is_hidden(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.media m where m.provider = 'supabase' and m.path = p_path and m.status = 'hidden');
$$;
revoke all on function private.file_is_hidden(text) from public, anon, authenticated;

-- from 407
create or replace function private.can_read_task_media(p_name text, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_name like 'media:%' then
      exists (
        select 1 from public.media m
         where 'media:' || m.id::text = p_name
           and (
             (m.owner = p_uid and m.status in ('pending', 'attached'))
             or (m.status <> 'deleted' and private.is_admin())
             or (
               m.status = 'attached'
               and (
                 exists (select 1 from public.profiles p where p.avatar_url = p_name and p.id = m.owner)
                 or exists (
                   select 1 from public.tasks t
                    where t.media_path = p_name
                      and t.poster_id = m.owner
                      and ( (t.status = 'OPEN' and t.poster_id <> all ((select private.suspended_person_ids())::uuid[]) -- 407
                             and not private.task_is_hidden(t.id)) -- 416
                            or t.poster_id = p_uid
                            or private.user_bid_on_task(t.id, p_uid)
                            or private.user_assigned_task(t.id, p_uid) )
                 )
                 or exists (
                   select 1 from public.task_proofs tp
                     join public.tasks t on t.id = tp.task_id
                    where tp.files @> jsonb_build_array(jsonb_build_object('path', p_name))
                      and tp.worker_id = m.owner
                      and ( tp.worker_id = p_uid or t.poster_id = p_uid )
                 )
                 or exists (
                   select 1 from public.task_proofs tp
                     join public.tasks t on t.id = tp.task_id
                     join public.profiles w on w.id = tp.worker_id and w.deleted_at is null
                    where t.photos_public and t.status in ('COMPLETED', 'AUTO_COMPLETED')
                      and tp.worker_id = m.owner
                      and not private.task_is_hidden(t.id)
                      and ( tp.files @> jsonb_build_array(jsonb_build_object('path', p_name, 'label', 'before'))
                            or tp.files @> jsonb_build_array(jsonb_build_object('path', p_name, 'label', 'after')) )
                 )
                 or exists (
                   select 1 from public.messages ms
                    where left(ms.body, 60) = left('::media::' || p_name, 60)
                      and ms.body = '::media::' || p_name
                      and ms.sender_id = m.owner
                      and not private.message_is_hidden(ms.id) -- 416
                      and private.can_use_task_thread(ms.task_id, p_uid)
                 )
                 or (
                   p_uid is not null
                   and exists (
                     select 1 from public.feedback_posts fp
                      where fp.attachments @> jsonb_build_array(jsonb_build_object('path', p_name))
                        and fp.author_id = m.owner
                        and fp.hidden_at is null
                   )
                 )
                 or (
                   p_uid is not null
                   and exists (
                     select 1 from public.support_messages sm
                       join public.support_tickets st on st.id = sm.ticket_id
                      where sm.attachments @> array[p_name]
                        and cardinality(sm.attachments) > 0
                        and sm.sender_id = m.owner
                        and not sm.internal
                        and st.user_id = p_uid
                   )
                 )
               )
             )
           )
      )
    else
      -- A plain path is only ever shared from its owner's own folder.
      position('..' in p_name) = 0
      -- 416: a file staff hid opens for staff only, wherever it is used.
      and (not private.file_is_hidden(p_name) or private.is_admin())
      and (
        exists (select 1 from public.profiles p
                 where p.avatar_url = p_name and p_name like p.id::text || '/%')
        or exists (
          select 1 from public.tasks t
           where t.media_path = p_name
             and p_name like t.poster_id::text || '/%'
             and ( (t.status = 'OPEN' and t.poster_id <> all ((select private.suspended_person_ids())::uuid[]) -- 407
                             and not private.task_is_hidden(t.id)) -- 416
                   or t.poster_id = p_uid
                   or private.is_admin()
                   or private.user_bid_on_task(t.id, p_uid)
                   or private.user_assigned_task(t.id, p_uid) )
        )
        or exists (
          select 1 from public.task_proofs tp
            join public.tasks t on t.id = tp.task_id
           where tp.files @> jsonb_build_array(jsonb_build_object('path', p_name))
             and p_name like tp.worker_id::text || '/%'
             and ( tp.worker_id = p_uid or t.poster_id = p_uid or private.is_admin() )
        )
        or exists (
          select 1 from public.task_proofs tp
            join public.tasks t on t.id = tp.task_id
            join public.profiles w on w.id = tp.worker_id and w.deleted_at is null
           where t.photos_public and t.status in ('COMPLETED', 'AUTO_COMPLETED')
             and p_name like tp.worker_id::text || '/%'
             and not private.task_is_hidden(t.id)
             and ( tp.files @> jsonb_build_array(jsonb_build_object('path', p_name, 'label', 'before'))
                   or tp.files @> jsonb_build_array(jsonb_build_object('path', p_name, 'label', 'after')) )
        )
        or exists (
          select 1 from public.messages ms
           where left(ms.body, 60) = left('::media::' || p_name, 60)
             and ms.body = '::media::' || p_name
             and p_name like ms.sender_id::text || '/%'
             and (not private.message_is_hidden(ms.id) or private.is_admin()) -- 416
             and private.can_use_task_thread(ms.task_id, p_uid)
        )
        or (
          p_uid is not null
          and exists (
            select 1 from public.feedback_posts fp
             where fp.attachments @> jsonb_build_array(jsonb_build_object('path', p_name))
               and p_name like fp.author_id::text || '/%'
               and fp.hidden_at is null
          )
        )
        or (
          p_uid is not null
          and exists (
            select 1 from public.support_messages sm
              join public.support_tickets st on st.id = sm.ticket_id
             where sm.attachments @> array[p_name]
               and cardinality(sm.attachments) > 0
               and p_name like sm.sender_id::text || '/%'
               and ( (not sm.internal and st.user_id = p_uid) or private.is_admin() )
          )
        )
      )
  end;
$$;

-- from 146
create or replace function private.guest_owns_media(p_owner uuid, p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_path like 'media:%' then exists (
      select 1 from public.media m
       where 'media:' || m.id::text = p_path and m.owner = p_owner and m.status = 'attached')
    else p_path like p_owner::text || '/%' and position('..' in p_path) = 0
      and not private.file_is_hidden(p_path) -- 416
  end
$$;

-- from 109
create or replace function public.media_discard(p_ref text)
returns boolean
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $$
declare
  v_me uuid := (select auth.uid());
  m    public.media;
begin
  select * into m from public.media
   where 'media:' || id::text = p_ref and owner = v_me and status in ('pending', 'attached')
   for update;
  if not found then
    return false;
  end if;
  -- 416: the same list of uses as for a stored file (306), so the two cannot differ.
  if private.task_media_in_use(p_ref) then
    return false;
  end if;
  update public.media set status = 'deleted', deleted_at = now(), updated_at = now() where id = m.id;
  return true;
end;
$$;

-- A registered upload of the caller's own, still within the life of its upload address (two hours).
create or replace function private.upload_is_registered(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.media m
     where m.provider = 'supabase' and m.path = p_name and m.owner = (select auth.uid())
       and m.status in ('pending', 'attached')
       and greatest(m.created_at, m.updated_at) > now() - interval '3 hours');
$$;
revoke all on function private.upload_is_registered(text) from public, anon;
grant execute on function private.upload_is_registered(text) to authenticated;

drop policy if exists "task media: owner uploads" on storage.objects;
create policy "task media: owner uploads"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'task-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.upload_is_registered(name)
  );

-- The row rules above are asked when an upload address is made; this is asked when the file is written.
create or replace function private.keep_file_in_use()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Only the content, name or bucket: the store's own bookkeeping (last opened, cache) goes through.
  if (to_jsonb(new) ->> 'version' is distinct from to_jsonb(old) ->> 'version'
      or new.name is distinct from old.name or new.bucket_id is distinct from old.bucket_id)
     and private.task_media_in_use(old.name) then
    raise exception 'That file is in use and cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.keep_file_in_use() from public, anon, authenticated;

drop trigger if exists task_media_kept_in_use on storage.objects;
create trigger task_media_kept_in_use
  before update on storage.objects
  for each row
  when (old.bucket_id = 'task-media')
  execute function private.keep_file_in_use();
