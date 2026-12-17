-- Undo 416 (one rule for stored files): the functions and the upload rule as they were, then the helpers removed.
-- No data was changed by 416. Run by a person, in one transaction, only in an emergency: photos of hidden tasks and
-- hidden files open again, and direct uploads are no longer counted. The api works with either upload rule.
begin;

drop trigger if exists task_media_kept_in_use on storage.objects;
drop function if exists private.keep_file_in_use();

drop policy if exists "task media: owner uploads" on storage.objects;
create policy "task media: owner uploads"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'task-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
drop function if exists private.upload_is_registered(text);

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
                      and ( (t.status = 'OPEN' and t.poster_id <> all ((select private.suspended_person_ids())::uuid[])) -- 407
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
      and (
        exists (select 1 from public.profiles p
                 where p.avatar_url = p_name and p_name like p.id::text || '/%')
        or exists (
          select 1 from public.tasks t
           where t.media_path = p_name
             and p_name like t.poster_id::text || '/%'
             and ( (t.status = 'OPEN' and t.poster_id <> all ((select private.suspended_person_ids())::uuid[])) -- 407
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
  if exists (select 1 from public.profiles where avatar_url = p_ref)
     or exists (select 1 from public.tasks where media_path = p_ref)
     or exists (select 1 from public.task_proofs where files @> jsonb_build_array(jsonb_build_object('path', p_ref)))
     or exists (select 1 from public.messages
                 where left(body, 60) = left('::media::' || p_ref, 60) and body = '::media::' || p_ref) then
    return false;
  end if;
  update public.media set status = 'deleted', deleted_at = now(), updated_at = now() where id = m.id;
  return true;
end;
$$;

drop function if exists private.file_is_hidden(text);

commit;
