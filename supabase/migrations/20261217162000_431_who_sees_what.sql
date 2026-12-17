-- 431: who sees what, after a hire ends, a block or an account deletion.
--
--   1. The exact address (task_private). After the job is finished, a block by either side closes it to the worker
--      (private.user_working_task, from 337). Deleting an account erases the addresses of the person's own requests
--      (private.delete_account, from 425), and those of people already deleted go now. An account with a hire, a
--      reported problem or a payment still open cannot be deleted (account_deletion_blockers, 425), so nothing is
--      erased while it is needed. Should an older deleted account still have one, its address waits, and the hourly
--      housekeeping erases it once that has ended (public.run_housekeeping, from 281).
--   2. Guests: no numbers about a suspended person (public_profile_stats, from 409), no offer count on their posts
--      and none of their offers counted (guest_bid_counts, from 146), no card for a suspended reviewer
--      (guest_reviews_about, from 404).
--   3. Public before-and-after photos are those of the worker whose work was approved, not of one who left
--      (worker_proof_photos, from 409; guest_proof_photos and guest_public_media, from 404; can_read_task_media,
--      from 416). The two people on the job still see every photo sent for it.
--   4. A chat file opens for a worker only if its message does: sent after they were hired. can_read_task_media asks
--      private.can_read_task_message (333), the rule of the chat itself.
--
-- Each function is its live definition plus the lines marked "431". Speed: the new checks use the primary key of blocks
-- and the unique (task_id, worker_id) of assignments, and the suspended list is read once per statement.
-- Forward-only, safe to run twice. supabase/tests/who_sees_what_431.test.sql.

-- Erases the typed address and exact pin of requests posted by a deleted person (one, or everybody). A request with a
-- hire or a reported problem still open, or with money not settled, keeps them until that ends. Returns how many went.
create or replace function private.forget_task_addresses(p_user uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  delete from public.task_private tp
   using public.tasks t, public.profiles p
   where t.id = tp.task_id
     and p.id = t.poster_id
     and p.deleted_at is not null
     and (p_user is null or t.poster_id = p_user)
     and t.status not in ('LOCKED', 'TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED', 'DISPUTED')
     and not exists (select 1 from public.task_holds h
                      where h.task_id = t.id and h.status not in ('released', 'refunded', 'split', 'expired'));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function private.forget_task_addresses(uuid) from public, anon, authenticated;

create or replace function private.user_working_task(p_task uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_uid is not null and exists (
    select 1 from public.assignments a
      join public.tasks t on t.id = a.task_id
     where a.task_id = p_task
       and a.worker_id = p_uid
       and t.hunt_window is null   -- 337: a finder sends what they found; they never go to the customer
       and a.status in ('assigned', 'started', 'released')
       and t.status in ('TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED',
                        'COMPLETED', 'AUTO_COMPLETED', 'DISPUTED')
       -- 431: once the job is finished, a block by either side closes the address. A job still going keeps it.
       and (t.status not in ('COMPLETED', 'AUTO_COMPLETED') or not private.blocked_between(t.poster_id, p_uid))
  );
$$;
revoke all on function private.user_working_task(uuid, uuid) from public, anon;
grant execute on function private.user_working_task(uuid, uuid) to authenticated;

CREATE OR REPLACE FUNCTION private.delete_account(p_user uuid, p_by uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_me       uuid := p_user;
  v_blockers jsonb;
  v_keeps    boolean;
  v_files    jsonb;
begin
  if v_me is null then raise exception 'No account given'; end if;
  if not exists (select 1 from public.profiles where id = v_me) then
    raise exception 'That account does not exist';
  end if;
  if exists (select 1 from public.profiles where id = v_me and deleted_at is not null) then
    raise exception 'This account is already deleted';
  end if;

  -- Hold the wallet and the account's tasks still while deciding, so money
  -- cannot arrive or a task cannot move between the check and the scrub.
  perform 1 from public.wallets where user_id = v_me for update;
  perform 1 from public.tasks where poster_id = v_me and status not in ('COMPLETED', 'AUTO_COMPLETED', 'CANCELLED') for update;
  perform 1 from public.assignments where worker_id = v_me and status in ('assigned', 'started') for update;

  v_blockers := private.account_deletion_blockers(v_me, p_by is not null);
  if jsonb_array_length(v_blockers) > 0 then
    raise exception '%', v_blockers -> 0 ->> 'message';
  end if;

  v_keeps := exists (select 1 from public.payments where user_id = v_me)
          or exists (select 1 from public.payouts  where user_id = v_me)
          or exists (select 1 from public.tasks    where poster_id = v_me and status <> 'OPEN')
          or exists (select 1 from public.assignments where worker_id = v_me);

  -- Open requests nobody paid for: closed.
  update public.tasks
     set status = 'CANCELLED', completed_at = now()
   where poster_id = v_me and status = 'OPEN';

  -- Every request of theirs that nobody paid for: emptied of what they wrote,
  -- and its chat removed. (A paid one is a money record and stays whole.)
  delete from public.messages m
   using public.tasks t
   where m.task_id = t.id and t.poster_id = v_me and t.funded_at is null;
  update public.tasks
     set title = 'Removed', description = '', media_path = null, media_kind = null,
         loc_lat = null, loc_lng = null, loc_label = null
   where poster_id = v_me and funded_at is null
     and (title <> 'Removed' or description <> '' or media_path is not null or loc_label is not null
          or loc_lat is not null or loc_lng is not null);

  -- Everything they said in anyone's chat.
  delete from public.messages where sender_id = v_me;

  -- Quotes that never became a job.
  delete from public.bids b
   where b.worker_id = v_me
     and not b.is_locked
     and not exists (select 1 from public.assignments a where a.bid_id = b.id)
     and not exists (select 1 from public.tasks t where t.locked_bid_id = b.id);

  -- Files to remove: everything in the account's folder that no kept record
  -- points to (a finished task's photo, a proof of work).
  select coalesce(jsonb_agg(o.name), '[]'::jsonb) into v_files
    from storage.objects o
   where o.bucket_id = 'task-media'
     and o.name like v_me::text || '/%'
     and not exists (select 1 from public.tasks t
                      where t.poster_id = v_me and t.media_path = o.name and t.status <> 'CANCELLED')
     and not exists (select 1 from public.task_proofs p
                      where p.worker_id = v_me and strpos(p.files::text, o.name) > 0);

  update public.profiles
     set display_name = 'Deleted user', username = null, avatar_url = null, bio = null, worker_bio = null,
         skills = '{}', languages = '{}', intent = null, payout_upi = null, referral_code = null,
         loc_lat = null, loc_lng = null, loc_label = null,
         last_seen_at = null, live_until = null, deleted_at = now()
   where id = v_me;

  perform private.forget_task_addresses(v_me); -- 431: the door address and exact pin of every request they posted
  delete from public.profile_private     where user_id = v_me;
  delete from public.age_checks          where user_id = v_me;
  delete from public.push_tokens         where user_id = v_me;
  delete from public.app_devices         where user_id = v_me;
  delete from public.saved_tasks         where user_id = v_me;
  delete from public.notifications       where user_id = v_me;
  delete from public.feedback            where user_id = v_me;
  delete from public.places_quota        where user_id = v_me;
  delete from public.crm_user_tags       where user_id = v_me;
  delete from public.referrals           where referred_id = v_me or referrer_id = v_me;
  delete from public.blocks              where blocker_id = v_me or blocked_id = v_me;
  delete from private.api_rate           where user_id = v_me;
  delete from public.payout_destinations where user_id = v_me;  -- payouts keep their own copy of where money went
  if not exists (select 1 from public.payouts where user_id = v_me and status = 'paid') then
    delete from public.payout_profiles where user_id = v_me;     -- PAN and legal name stay only for tax records
  end if;
  perform private.forget_payout_details(v_me); -- 425: the UPI ID or bank account; worker_payouts keeps amount, date and reference

  -- CRM rows about the person. Staff-only tables guard who may change them;
  -- if a staff member deletes their own account that guard can refuse, and
  -- the deletion must still go through, so a refusal here is not fatal.
  begin
    delete from public.crm_leads  where user_id = v_me;
    delete from public.crm_owners where user_id = v_me;
    delete from public.crm_tasks  where user_id = v_me;
  exception when insufficient_privilege then
    null;
  end;

  -- Sign-in: nothing left to sign in with, nothing signed in. The address is
  -- unique per account and cannot receive mail.
  update auth.users
     set email = 'deleted-' || v_me::text || '@deleted.taskdrop.invalid',
         phone = null, phone_change = '', email_change = '',
         encrypted_password = '',
         raw_user_meta_data = '{}'::jsonb,
         raw_app_meta_data = jsonb_build_object('provider', 'deleted', 'providers', '[]'::jsonb),
         banned_until = now() + interval '100 years',
         updated_at = now()
   where id = v_me;
  delete from auth.identities       where user_id = v_me;
  delete from auth.mfa_factors      where user_id = v_me;
  delete from auth.one_time_tokens  where user_id = v_me;
  delete from auth.sessions         where user_id = v_me;
  delete from auth.refresh_tokens   where user_id = v_me::text;

  insert into public.account_deletions (user_id, kept_money_records, files_listed)
  values (v_me, v_keeps, jsonb_array_length(v_files));
  update public.account_deletions
     set deleted_by = p_by, reason = left(nullif(btrim(coalesce(p_reason, '')), ''), 500)
   where user_id = v_me;

  -- Inngest drops the person from anything it keeps (CRM sheets, mailing lists).
  perform private.emit_event('user.deleted', jsonb_build_object('user_id', v_me, 'by_admin', p_by is not null));

  return jsonb_build_object('files', v_files);
end;
$function$;
revoke all on function private.delete_account(uuid, uuid, text) from public, anon, authenticated;

create or replace function public.run_housekeeping()
returns jsonb language plpgsql security definer set search_path to 'public', 'private', 'pg_temp'
as $$
declare
  v_rate integer; v_pw integer; v_codes integer; v_sends integer; v_places integer; v_notes integer;
  v_live integer; v_ads integer; v_runs integer; v_cron integer; v_counts integer; v_tickets integer;
  v_wa integer; v_addresses integer;
begin
  perform private.assert_service_caller();

  delete from private.api_rate where window_start < now() - interval '1 hour';
  get diagnostics v_rate = row_count;

  delete from public.password_attempts where at < now() - interval '30 days';
  get diagnostics v_pw = row_count;

  delete from public.auth_codes where expires_at < now() - interval '1 day';
  get diagnostics v_codes = row_count;

  delete from public.auth_send_log where window_started_at < now() - interval '1 day';
  get diagnostics v_sends = row_count;

  delete from public.places_quota where window_started_at < now() - interval '1 day';
  get diagnostics v_places = row_count;

  delete from public.notifications where created_at < now() - interval '90 days';
  get diagnostics v_notes = row_count;

  delete from public.admin_live_events e
   using (select x.id from public.admin_live_events x
           where x.created_at < now() - interval '30 days'
           order by x.created_at
           limit 5000
           for update skip locked) old
   where e.id = old.id;
  get diagnostics v_live = row_count;

  delete from public.ad_events e
   using (select x.id from public.ad_events x
           where x.cost_minor = 0
             and x.created_at < now() - make_interval(days => greatest(private.setting_num('ad_events_keep_days', 180)::integer, 7))
           order by x.created_at
           limit 5000
           for update skip locked) old
   where e.id = old.id;
  get diagnostics v_ads = row_count;

  -- Our own record of every timed job: the watchdog looks back at most a day.
  delete from private.job_runs r
   using (select x.id from private.job_runs x
           where x.started_at < now() - interval '30 days'
           order by x.started_at
           limit 5000) old
   where r.id = old.id;
  get diagnostics v_runs = row_count;

  -- pg_cron's own log duplicates private.job_runs; a week is enough to read a failure.
  delete from cron.job_run_details d
   using (select x.runid from cron.job_run_details x
           where x.start_time < now() - interval '7 days'
           order by x.start_time
           limit 5000) old
   where d.runid = old.runid;
  get diagnostics v_cron = row_count;

  -- Safety net: the cap functions trim their own rows each day.
  delete from private.day_counts where day < current_date - 60;
  get diagnostics v_counts = row_count;

  delete from private.push_tickets where sent_at < now() - interval '1 day';
  get diagnostics v_tickets = row_count;

  -- WhatsApp sign-ins (migration 281) live 10 minutes (15 more to finish an account); a day is plenty.
  delete from public.whatsapp_signins where created_at < now() - interval '1 day';
  get diagnostics v_wa = row_count;

  -- 431: addresses of deleted people that had to wait for a problem or a payment to end.
  v_addresses := private.forget_task_addresses();

  return jsonb_build_object(
    'api_rate', v_rate, 'password_attempts', v_pw, 'auth_codes', v_codes,
    'auth_send_log', v_sends, 'places_quota', v_places, 'notifications', v_notes,
    'admin_live_events', v_live, 'ad_events', v_ads,
    'job_runs', v_runs, 'cron_job_run_details', v_cron, 'day_counts', v_counts,
    'push_tickets', v_tickets, 'whatsapp_signins', v_wa, 'task_addresses', v_addresses);
end;
$$;
revoke all on function public.run_housekeeping() from public, anon, authenticated;
grant execute on function public.run_housekeeping() to service_role;

create or replace function public.public_profile_stats(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  -- 409: no numbers about a suspended person, as for someone with no history.
  -- 431: a guest (the api's own key, nobody signed in) shares work with nobody, so for them it is everyone suspended.
  select case when p_user = any ((select case when auth.uid() is null then private.suspended_person_ids()
                                              else private.hidden_person_ids() end)::uuid[]) then
    jsonb_build_object('jobsDone', 0, 'tasksPosted', 0, 'tasksCompletedAsPoster', 0, 'verified', false, 'leftAfterStart', 0)
  else jsonb_build_object(
    'jobsDone', (select count(*) from public.assignments a
                   join public.tasks t on t.id = a.task_id
                  where a.worker_id = p_user and a.status = 'released'
                    and t.status in ('COMPLETED', 'AUTO_COMPLETED')),
    'tasksPosted', (select count(*) from public.tasks t where t.poster_id = p_user),
    'tasksCompletedAsPoster', (select count(*) from public.tasks t
                                where t.poster_id = p_user
                                  and t.status in ('COMPLETED', 'AUTO_COMPLETED')),
    'verified', exists (select 1 from public.payout_accounts pa
                         where pa.user_id = p_user and pa.status = 'active')
                and not exists (select 1 from public.profiles pr
                                 where pr.id = p_user and pr.deleted_at is not null),
    'leftAfterStart', (select count(*) from public.cancellations_log l
                        where l.left_by = p_user and l.cancelled_by = 'worker'
                          and l.phase in ('TASK_STARTED', 'OVERDUE'))
  ) end
$$;
revoke all on function public.public_profile_stats(uuid) from public, anon;
grant execute on function public.public_profile_stats(uuid) to authenticated, service_role;

create or replace function public.guest_bid_counts(p_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(x.task_id, x.n), '{}'::jsonb)
    from (
      select b.task_id, count(*) as n
        from public.bids b
        join public.tasks t on t.id = b.task_id
       where b.task_id = any((coalesce(p_ids, '{}'::uuid[]))[1:60])
         and t.status = 'OPEN'
         and not private.task_is_hidden(t.id)
         and t.poster_id <> all ((select private.suspended_person_ids())::uuid[]) -- 431
         and b.worker_id <> all ((select private.suspended_person_ids())::uuid[]) -- 431: as on the offer board (324)
       group by b.task_id
    ) x
$$;
revoke all on function public.guest_bid_counts(uuid[]) from public, anon, authenticated;
grant execute on function public.guest_bid_counts(uuid[]) to service_role;

CREATE OR REPLACE FUNCTION public.guest_reviews_about(p_user uuid, p_role text, p_limit integer DEFAULT 10)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
      'id', r.id, 'task_id', r.task_id, 'author_id', r.author_id, 'subject_id', r.subject_id,
      'about_role', r.about_role, 'rating', r.rating, 'comment', r.comment, 'created_at', r.created_at,
      -- 431: a suspended writer has no card. The review stays and the app says "Someone", as for signed-in people (409).
      'author', case when r.author_id = any ((select private.suspended_person_ids())::uuid[]) then null
                     else private.guest_person_json(a) end
    )
    from public.reviews r
    left join public.profiles a on a.id = r.author_id
   where r.subject_id = p_user
     and p_user <> all ((select private.suspended_person_ids())::uuid[]) -- 404
     and r.about_role::text = p_role
     and not private.review_is_hidden(r.id)
   order by r.created_at desc
   limit least(greatest(coalesce(p_limit, 10), 1), 50)
$function$;
revoke all on function public.guest_reviews_about(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.guest_reviews_about(uuid, text, integer) to service_role;

create or replace function public.worker_proof_photos(p_worker uuid)
returns table (task_id uuid, title text, category text, completed_at timestamptz, files jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select x.task_id, x.title, x.category, x.completed_at,
         coalesce((select jsonb_agg(f) from jsonb_array_elements(x.files) f
                    where f ->> 'label' in ('before', 'after')
                      and private.guest_owns_media(p_worker, f ->> 'path')), '[]'::jsonb)
    from (
      select distinct on (t.id) t.id as task_id, t.title, t.category, t.completed_at, tp.files
        from public.tasks t
        join public.task_proofs tp on tp.task_id = t.id and tp.worker_id = p_worker
        join public.profiles w on w.id = p_worker and w.deleted_at is null
        join public.assignments a on a.task_id = t.id and a.worker_id = p_worker and a.status = 'released' -- 431
       where t.photos_public
         and t.status in ('COMPLETED', 'AUTO_COMPLETED')
         and not private.task_is_hidden(t.id)
         and (select auth.uid()) is not null
         and p_worker <> all ((select private.hidden_person_ids())::uuid[]) -- 409
       order by t.id, tp.created_at desc
    ) x
   order by x.completed_at desc nulls last
   limit 12;
$$;
revoke all on function public.worker_proof_photos(uuid) from public, anon;
grant execute on function public.worker_proof_photos(uuid) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guest_proof_photos(p_worker uuid)
 RETURNS TABLE(task_id uuid, title text, category text, completed_at timestamp with time zone, files jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x.task_id, x.title, x.category, x.completed_at,
         coalesce((select jsonb_agg(f) from jsonb_array_elements(x.files) f
                    where f ->> 'label' in ('before', 'after')
                      and private.guest_owns_media(p_worker, f ->> 'path')), '[]'::jsonb)
    from (
      select distinct on (t.id) t.id as task_id, t.title, t.category, t.completed_at, tp.files
        from public.tasks t
        join public.task_proofs tp on tp.task_id = t.id and tp.worker_id = p_worker
        join public.profiles w on w.id = p_worker and w.deleted_at is null
        join public.assignments a on a.task_id = t.id and a.worker_id = p_worker and a.status = 'released' -- 431
       where t.photos_public
         and t.status in ('COMPLETED', 'AUTO_COMPLETED')
         and not private.task_is_hidden(t.id)
         and p_worker <> all ((select private.suspended_person_ids())::uuid[]) -- 404
       order by t.id, tp.created_at desc
    ) x
   order by x.completed_at desc nulls last
   limit 12;
$function$;
revoke all on function public.guest_proof_photos(uuid) from public, anon, authenticated;
grant execute on function public.guest_proof_photos(uuid) to service_role;

CREATE OR REPLACE FUNCTION public.guest_public_media(p_paths text[])
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(distinct x.path), '{}'::text[])
    from unnest((coalesce(p_paths, '{}'::text[]))[1:200]) as x(path)
   where exists (select 1 from public.tasks t
                  where t.media_path = x.path and t.status = 'OPEN'
                    and not private.task_is_hidden(t.id)
                    and t.poster_id <> all ((select private.suspended_person_ids())::uuid[]) -- 404
                    and private.guest_owns_media(t.poster_id, x.path))
      or exists (select 1 from public.profiles p
                  where p.avatar_url = x.path and p.deleted_at is null
                    and p.id <> all ((select private.suspended_person_ids())::uuid[]) -- 404
                    and private.guest_owns_media(p.id, x.path))
      or exists (select 1
                   from public.task_proofs tp
                   join public.tasks t on t.id = tp.task_id
                   join public.profiles w on w.id = tp.worker_id and w.deleted_at is null
                   join public.assignments a on a.task_id = tp.task_id and a.worker_id = tp.worker_id
                                            and a.status = 'released' -- 431
                   cross join lateral jsonb_array_elements(tp.files) f
                  where f ->> 'path' = x.path
                    and f ->> 'label' in ('before', 'after')
                    and t.photos_public
                    and t.status in ('COMPLETED', 'AUTO_COMPLETED')
                    and not private.task_is_hidden(t.id)
                    and tp.worker_id <> all ((select private.suspended_person_ids())::uuid[]) -- 404
                    and private.guest_owns_media(tp.worker_id, x.path))
$function$;
revoke all on function public.guest_public_media(text[]) from public, anon, authenticated;
grant execute on function public.guest_public_media(text[]) to service_role;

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
                     join public.assignments a on a.task_id = tp.task_id and a.worker_id = tp.worker_id
                                              and a.status = 'released' -- 431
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
                      and private.can_read_task_message(ms.task_id, ms.created_at, p_uid) -- 431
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
            join public.assignments a on a.task_id = tp.task_id and a.worker_id = tp.worker_id
                                     and a.status = 'released' -- 431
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
             and private.can_read_task_message(ms.task_id, ms.created_at, p_uid) -- 431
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
revoke all on function private.can_read_task_media(text, uuid) from public, anon;
grant execute on function private.can_read_task_media(text, uuid) to authenticated;

-- People already deleted.
select private.forget_task_addresses();
