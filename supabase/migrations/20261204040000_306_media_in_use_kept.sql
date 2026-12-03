-- 306: a file someone else relies on can no longer be deleted or overwritten by its uploader (bug hunt, 4 Dec).
--
-- The bug: storage.objects kept the first rules of migration 017, "task media: owner deletes" and
-- "task media: owner replaces": anyone may delete or overwrite ANY file in their own folder of the
-- task-media bucket, whatever uses it. So, with the user's own token (the api's removeMedia, or the
-- Storage API directly, upsert included):
--   * a helper could delete or swap the before/after photos of a proof the customer is judging, or
--     that a dispute is decided on, after sending it;
--   * anyone could delete or swap a photo or file they sent in a task chat, a support ticket or on
--     feedback, after the other side had it;
--   * a City Hunt finder could swap the photo of a find the poster is deciding on;
--   * the poster's edit screen clears a task's current photo by deleting the file at once
--     (MediaAttach clear -> removeMedia), so the live task lost its picture even when the edit was
--     never saved.
-- Pictures kept in ImageKit ("media:<id>") already had this rule: public.media_discard refuses while
-- anything uses the picture. Storage paths had none.
--
-- The fix: private.task_media_in_use(name) says whether a saved record points at the file (a task's
-- photo, a proof, a chat photo, a support or feedback attachment, a hunt find, an avatar). The owner's
-- delete and replace rules now also require "not in use". Uploading new files, reading, and the
-- server's own clean-up (service role: account deletion, chat purge, admin tools) are unchanged.
-- A refused delete is silent (the Storage API removes nothing and reports no error), which is what
-- removeMedia's "best effort" already expects.
--
-- Forward-only, idempotent. supabase/tests/media_in_use_kept.test.sql.

create or replace function private.task_media_in_use(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_name is not null and (
       exists (select 1 from public.tasks t where t.media_path = p_name)
    or exists (select 1 from public.task_proofs tp
                where tp.files @> jsonb_build_array(jsonb_build_object('path', p_name)))
    or exists (select 1 from public.messages ms
                where left(ms.body, 60) = left('::media::' || p_name, 60)
                  and ms.body = '::media::' || p_name)
    or exists (select 1 from public.support_messages sm
                where sm.attachments @> array[p_name])
    or exists (select 1 from public.feedback_posts fp
                where fp.attachments @> jsonb_build_array(jsonb_build_object('path', p_name)))
    or exists (select 1 from public.feedback f
                where f.attachments @> jsonb_build_array(jsonb_build_object('path', p_name)))
    or exists (select 1 from public.hunt_finds hf where hf.photo_path = p_name)
    or exists (select 1 from public.profiles p where p.avatar_url = p_name)
  );
$$;

revoke all on function private.task_media_in_use(text) from public, anon;
grant execute on function private.task_media_in_use(text) to authenticated;

comment on function private.task_media_in_use(text) is
  'Migration 306: true when a saved record (task photo, proof, chat photo, support or feedback attachment, hunt find, '
  'avatar) points at this task-media path. The owner may then neither delete nor overwrite the file.';

drop policy if exists "task media: owner deletes" on storage.objects;
create policy "task media: owner deletes"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'task-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not private.task_media_in_use(name)
  );

drop policy if exists "task media: owner replaces" on storage.objects;
create policy "task media: owner replaces"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'task-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not private.task_media_in_use(name)
  )
  with check (
    bucket_id = 'task-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
