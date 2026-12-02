-- 270: saved replies for support (full app review 30 Nov 2026, E7).
--
-- A short list of texts staff insert into the reply box of a help request. Nothing is sent by itself: the text lands
-- in the box and a person presses Send. Only admin staff can read them; only the people area (Admin, Support, Sales)
-- can change them, through the two functions below, and every change is written to the audit log.
--
-- New table rule (docs/DB_TIDY_PLAN.md): this is a new thing staff create (not a switch, a counter or a log), so it
-- gets its own table. No keep-time: it is not a log, and it is capped at 30 rows.
-- Only adds.

create table if not exists public.support_saved_replies (
  id         uuid primary key default gen_random_uuid(),
  title      text not null check (char_length(btrim(title)) between 1 and 80),
  body       text not null check (char_length(btrim(body)) between 1 and 4000),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists support_saved_replies_updated_by_idx on public.support_saved_replies (updated_by);

alter table public.support_saved_replies enable row level security;
revoke all on table public.support_saved_replies from public, anon, authenticated;
grant select on table public.support_saved_replies to authenticated;
grant all on table public.support_saved_replies to service_role;

drop policy if exists support_saved_replies_admin_read on public.support_saved_replies;
create policy support_saved_replies_admin_read on public.support_saved_replies
  for select to authenticated using ((select private.is_admin()));

comment on table public.support_saved_replies is
  'Saved replies staff insert into a help request''s reply box (migration 270). Written only by '
  'admin_save_support_reply / admin_delete_support_reply.';

-- Adds a saved reply (p_id null) or rewrites one. Returns its id.
create or replace function public.admin_save_support_reply(p_id uuid, p_title text, p_body text)
returns uuid
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_title text := btrim(coalesce(p_title, ''));
  v_body  text := btrim(coalesce(p_body, ''));
  v_id    uuid;
begin
  perform private.require_people_staff();
  if char_length(v_title) not between 1 and 80 then raise exception 'Give the reply a title of 1 to 80 characters'; end if;
  if char_length(v_body) not between 1 and 4000 then raise exception 'Write the reply text (up to 4,000 characters)'; end if;
  if p_id is null then
    -- One at a time, so two people adding at once cannot pass the cap together.
    perform pg_advisory_xact_lock(hashtext('support_saved_replies'));
    if (select count(*) from public.support_saved_replies) >= 30 then
      raise exception 'There are already 30 saved replies. Remove one first.';
    end if;
    insert into public.support_saved_replies (title, body, updated_by)
    values (v_title, v_body, auth.uid())
    returning id into v_id;
  else
    update public.support_saved_replies
       set title = v_title, body = v_body, updated_by = auth.uid(), updated_at = now()
     where id = p_id
     returning id into v_id;
    if v_id is null then raise exception 'That saved reply no longer exists'; end if;
  end if;
  perform public.admin_log_event('support.reply_saved', v_id::text, v_title);
  return v_id;
end;
$fn$;
revoke all on function public.admin_save_support_reply(uuid, text, text) from public, anon;
grant execute on function public.admin_save_support_reply(uuid, text, text) to authenticated;

create or replace function public.admin_delete_support_reply(p_id uuid)
returns void
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare v_title text;
begin
  perform private.require_people_staff();
  delete from public.support_saved_replies where id = p_id returning title into v_title;
  if v_title is null then raise exception 'That saved reply no longer exists'; end if;
  perform public.admin_log_event('support.reply_deleted', p_id::text, v_title);
end;
$fn$;
revoke all on function public.admin_delete_support_reply(uuid) from public, anon;
grant execute on function public.admin_delete_support_reply(uuid) to authenticated;
