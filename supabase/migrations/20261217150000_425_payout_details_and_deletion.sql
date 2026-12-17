-- 425: an account closes after its money has arrived, and its payout details go with it.
--
--   1. Account deletion waits for worker_payouts: due, sending or failed means the person is still owed money
--      (private.account_deletion_blockers, from 339; the app shows the message, support sees the same list).
--   2. A deleted account keeps no UPI ID, bank account, IFSC or holder name, as the Privacy Policy says. The payout
--      record (amount, dates, status, bank reference) stays (private.delete_account, from 410).
--   3. Payout details cannot be saved for a deleted account (plan_b_save_destination and plan_b_save_payee, from 419).
--   4. The "two accounts of one person" alert compares the payout details in use now (flag_self_dealing, from 133).
--   5. Accounts deleted before this: their saved details are removed the same way, once nothing is owed.
--
-- Forward-only, safe to run twice. supabase/tests/payout_details_deletion_425.test.sql.

-- Refuses when the account is deleted. Holds the profile row, so a deletion and a save cannot pass each other.
create or replace function private.assert_account_open(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.profiles where id = p_user for share;
  if exists (select 1 from public.profiles where id = p_user and deleted_at is not null) then
    raise exception 'This account is closed';
  end if;
end;
$$;
revoke all on function private.assert_account_open(uuid) from public, anon, authenticated;

-- Removes a deleted account's saved UPI ID or bank account. Waits (returns false) while money is still to be sent
-- there; private.finish_payout (426) asks again once it has been. Safe to call at any time, any number of times.
create or replace function private.forget_payout_details(p_user uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles where id = p_user and deleted_at is not null) then return false; end if;
  if exists (select 1 from public.worker_payouts where worker_id = p_user and status in ('due', 'sending', 'failed'))
     or exists (select 1 from public.task_holds where worker_id = p_user
                   and status not in ('released', 'refunded', 'split', 'expired')) then
    return false;
  end if;
  delete from private.payout_destinations where user_id = p_user;
  delete from public.payout_accounts      where user_id = p_user;
  return true;
end;
$$;
revoke all on function private.forget_payout_details(uuid) from public, anon, authenticated;

create or replace function private.account_deletion_blockers(p_user uuid, p_by_admin boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out     jsonb := '[]'::jsonb;
  v_wallet  public.wallets;
  v_n       integer;
  v_minor   bigint;
  rupees    text;
begin
  if exists (select 1 from public.user_roles where user_id = p_user and role = 'admin') then
    v_out := v_out || jsonb_build_object('code', 'ADMIN',
      'message', 'Admin accounts can’t be deleted from the app. Remove the admin role first.');
  end if;

  if not p_by_admin and exists (select 1 from public.user_suspensions where user_id = p_user and lifted_at is null) then
    v_out := v_out || jsonb_build_object('code', 'SUSPENDED',
      'message', 'This account is suspended. Write to Help & support to close it.');
  end if;

  -- ---------------------------------------------- Plan B: money for a hire --

  -- A move failed. Staff finish it by hand (admin retry), so support is the way.
  if exists (select 1 from public.task_holds
              where (poster_id = p_user or worker_id = p_user) and status = 'failed') then
    v_out := v_out || jsonb_build_object('code', 'HOLD_FAILED',
      'message', 'A payment on one of your jobs didn’t go through and our team is finishing it. Write to Help & support, then delete your account once it’s done.');
  end if;

  -- Money on its way to this person: a release or split to the helper, a refund
  -- or split back to the customer.
  select count(*), coalesce(sum(case when h.worker_id = p_user then coalesce(h.release_minor, 0)
                                     else coalesce(h.refund_minor, 0) end), 0)
    into v_n, v_minor
    from public.task_holds h
   where (h.worker_id = p_user and h.status in ('release_asked', 'split_asked'))
      or (h.poster_id = p_user and h.status in ('refund_asked', 'split_asked'));
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'HOLD_TO_YOU',
      'message', case when v_minor > 0
                      then '₹' || to_char(v_minor / 100.0, 'FM99999999990.00') || ' is on its way to you.'
                      else 'A payment is on its way to you.' end
        || ' Wait until it arrives, then delete your account.');
  end if;

  -- Money moving to the other person on one of this person's jobs.
  if exists (select 1 from public.task_holds h
              where (h.poster_id = p_user and h.status = 'release_asked')
                 or (h.worker_id = p_user and h.status = 'refund_asked')) then
    v_out := v_out || jsonb_build_object('code', 'HOLD_MOVING',
      'message', 'A payment on one of your jobs is still being settled. Try again once it’s done.');
  end if;

  -- 425: money for finished work that has not reached this person yet. The hold is settled by then; worker_payouts
  -- says whether TaskDrop has sent it.
  select count(*), coalesce(sum(p.amount_minor), 0) into v_n, v_minor
    from public.worker_payouts p where p.worker_id = p_user and p.status in ('due', 'sending');
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'PAYOUT_DUE',
      'message', '₹' || to_char(v_minor / 100.0, 'FM99999999990.00') || ' for your finished work is on its way to your UPI or bank.'
        || ' Wait until it arrives, then delete your account.');
  end if;
  select count(*), coalesce(sum(p.amount_minor), 0) into v_n, v_minor
    from public.worker_payouts p where p.worker_id = p_user and p.status = 'failed';
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'PAYOUT_FAILED',
      'message', '₹' || to_char(v_minor / 100.0, 'FM99999999990.00') || ' for your finished work could not reach your UPI or bank yet.'
        || ' Check your payout details in Money or write to Help & support. Once it arrives you can delete your account.');
  end if;

  -- Money held for a job that is not settled yet.
  select count(*), coalesce(sum(case when h.poster_id = p_user then h.charged_minor else h.worker_share_minor end), 0)
    into v_n, v_minor
    from public.task_holds h
   where (h.poster_id = p_user or h.worker_id = p_user) and h.status = 'held';
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'HOLD_HELD',
      'message', '₹' || to_char(v_minor / 100.0, 'FM99999999990.00') || ' is held for '
        || case when v_n = 1 then 'a job that isn’t finished.' else v_n || ' jobs that aren’t finished.' end
        || ' Finish or cancel ' || case when v_n = 1 then 'it' else 'them' end || ' first, so the money goes where it should.');
  end if;

  -- A hire payment was started and has not been paid or lapsed yet.
  if exists (select 1 from public.task_holds
              where (poster_id = p_user or worker_id = p_user) and status = 'awaiting_payment') then
    v_out := v_out || jsonb_build_object('code', 'HOLD_PAYING',
      'message', case when exists (select 1 from public.task_holds
                                    where poster_id = p_user and status = 'awaiting_payment')
                      then 'A payment you started to hire someone hasn’t finished.'
                      else 'Someone is paying to hire you.' end
        || ' Try again once it’s paid or has lapsed.');
  end if;

  -- 339: money left from before pay per task. Staff settle it; there is nothing the person can do in the app.
  select * into v_wallet from public.wallets where user_id = p_user;
  if coalesce(v_wallet.balance_minor, 0) <> 0 then
    rupees := to_char(v_wallet.balance_minor / 100.0, 'FM99999999990.00');
    v_out := v_out || jsonb_build_object('code', 'BALANCE',
      'message', case
        when v_wallet.balance_minor < 0 then
          'An older payment leaves your account ₹' || ltrim(rupees, '-') || ' short. Write to Help & support to settle it first.'
        else
          'TaskDrop still has ₹' || rupees || ' of yours from before. Write to Help & support and we’ll send it to you, then delete your account.'
      end);
  end if;
  if coalesce(v_wallet.clearing_minor, 0) > 0 or coalesce(v_wallet.credits_minor, 0) > 0 then
    rupees := to_char((coalesce(v_wallet.clearing_minor, 0) + coalesce(v_wallet.credits_minor, 0)) / 100.0, 'FM99999999990.00');
    v_out := v_out || jsonb_build_object('code', 'CLEARING',
      'message', '₹' || rupees || ' of your older earnings is still with TaskDrop. Write to Help & support and we’ll send it to you, then delete your account.');
  end if;

  if exists (select 1 from public.payouts where user_id = p_user and status in ('requested', 'processing')) then
    v_out := v_out || jsonb_build_object('code', 'PAYOUT',
      'message', 'An older payment to your bank or UPI is not finished. Write to Help & support and we’ll settle it, then delete your account.');
  end if;

  -- ------------------------------------------------------------- tasks --
  select count(*) into v_n from public.tasks
   where poster_id = p_user
     and status in ('LOCKED', 'TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED', 'DISPUTED');
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'TASKS_ACTIVE',
      'message', case when v_n = 1 then 'One of your requests is in progress.' else v_n || ' of your requests are in progress.' end
        || ' Finish or cancel ' || case when v_n = 1 then 'it' else 'them' end || ' first.');
  end if;

  select count(*) into v_n from public.tasks
   where poster_id = p_user and status = 'OPEN'
     and funded_at is not null and wallet_refunded_at is null;
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'TASKS_FUNDED',
      'message', case when v_n = 1 then 'One open request is already paid for.' else v_n || ' open requests are already paid for.' end
        || ' Cancel ' || case when v_n = 1 then 'it' else 'them' end
        || ' so the money comes back to you first.');
  end if;

  select count(*) into v_n from public.assignments where worker_id = p_user and status in ('assigned', 'started');
  if v_n > 0 then
    v_out := v_out || jsonb_build_object('code', 'WORK_ACTIVE',
      'message', case when v_n = 1 then 'You have a job in progress.' else 'You have ' || v_n || ' jobs in progress.' end
        || ' Finish it or step off it first.');
  end if;

  if exists (select 1 from public.task_promotions
              where user_id = p_user and status in ('active', 'cancelled') and settled_at is null) then
    v_out := v_out || jsonb_build_object('code', 'PROMOTION',
      'message', 'A promotion is still running or being settled. Delete your account once it ends. Promotion money isn''t refunded.'); -- 309
  end if;

  if exists (select 1 from public.payments
              where user_id = p_user and status = 'created' and created_at > now() - interval '1 hour') then
    v_out := v_out || jsonb_build_object('code', 'PAYMENT_PENDING',
      'message', 'A payment you started is still going through. Try again in an hour.');
  end if;

  return v_out;
end;
$$;
revoke all on function private.account_deletion_blockers(uuid, boolean) from public, anon, authenticated;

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

create or replace function public.plan_b_save_destination(p_user uuid, p_method text, p_upi text, p_account_number text,
                                                          p_ifsc text, p_name text)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_old private.payout_destinations; -- 419
begin
  perform private.assert_service();
  perform private.assert_account_open(p_user); -- 425
  if p_method not in ('upi', 'bank') then raise exception 'method is upi or bank'; end if;
  select * into v_old from private.payout_destinations where user_id = p_user for update; -- 419
  insert into private.payout_destinations as d (user_id, method, upi, account_number, ifsc, holder_name, updated_at)
  values (p_user, p_method,
          case when p_method = 'upi' then lower(trim(p_upi)) end,
          case when p_method = 'bank' then p_account_number end,
          case when p_method = 'bank' then upper(p_ifsc) end,
          trim(p_name), now())
  on conflict (user_id) do update
     set method = excluded.method, upi = excluded.upi, account_number = excluded.account_number,
         ifsc = excluded.ifsc, holder_name = excluded.holder_name,
         -- New details need a new RazorpayX fund account; the contact (the person) stays.
         razorpayx_fund_account_id = case
           when d.method is distinct from excluded.method or d.upi is distinct from excluded.upi
             or d.account_number is distinct from excluded.account_number or d.ifsc is distinct from excluded.ifsc
           then null else d.razorpayx_fund_account_id end,
         updated_at = now();
  -- 419: compared here, where the whole destination is known. The hint on the payee row is only a part of it.
  if v_old.user_id is not null and exists (
       select 1 from private.payout_destinations d
        where d.user_id = p_user
          and (d.method, d.upi, d.account_number, d.ifsc) is distinct from (v_old.method, v_old.upi, v_old.account_number, v_old.ifsc)) then
    perform private.notify(p_user, 'payee_status', 'Your UPI or bank details were changed',
      'Money we have not sent yet will go to '
        || case when p_method = 'upi' then 'UPI ••••' || substr(trim(p_upi), strpos(trim(p_upi), '@'))
                else 'Bank ••' || right(p_account_number, 4) end
        || '. If you did not do this, contact TaskDrop support now.');
  end if;
end;
$$;
revoke all on function public.plan_b_save_destination(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.plan_b_save_destination(uuid, text, text, text, text, text) to service_role;

create or replace function public.plan_b_save_payee(p_user uuid, p_provider text, p_account_id text,
                                                    p_status text, p_method text, p_hint text, p_note text default null)
returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_old      text;
  v_old_acc  text;
  v_old_hint text;
  v_ready    boolean;
begin
  perform private.assert_service();
  perform private.assert_account_open(p_user); -- 425
  select a.status, a.provider_account_id, a.method_hint into v_old, v_old_acc, v_old_hint
    from public.payout_accounts a where a.user_id = p_user for update;
  v_ready := private.payee_ready(p_user);
  insert into public.payout_accounts as a (user_id, provider, provider_account_id, status, method, method_hint, status_note)
  values (p_user, p_provider, p_account_id, p_status, p_method, left(p_hint, 24), left(p_note, 200))
  on conflict (user_id) do update
    set provider = excluded.provider, provider_account_id = excluded.provider_account_id,
        status = excluded.status, method = coalesce(excluded.method, a.method),
        method_hint = coalesce(excluded.method_hint, a.method_hint),
        status_note = excluded.status_note, updated_at = now();
  -- 419: for TaskDrop's own account, plan_b_save_destination has already told it.
  -- 333: working details were replaced. The owner of the account always hears it, in case it was someone else.
  if v_old = 'active'
     and (v_old_acc is distinct from p_account_id or (p_hint is not null and v_old_hint is distinct from left(p_hint, 24)
               and p_provider <> 'taskdrop_account')) then
    perform private.notify(p_user, 'payee_status', 'Your UPI or bank details were changed',
      'Money for new tasks will go to ' || coalesce(nullif(left(p_hint, 24), ''), 'the new details')
        || '. If you did not do this, contact TaskDrop support now.');
  end if;
  -- 333: ready later than the first set-up (it was being checked, not accepted or paused): tell the worker.
  if p_status = 'active' and v_old is not null and v_old <> 'active' then
    perform private.payee_status_told(p_user, p_status);
  end if;
  -- 282: posters waiting to pay this worker can pay now (333: not again when they already could).
  if p_status = 'active' and not v_ready then
    perform private.plan_b_tell_waiting_posters(p_user);
  end if;
end;
$$;
revoke all on function public.plan_b_save_payee(uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.plan_b_save_payee(uuid, text, text, text, text, text, text) to service_role;

create or replace function private.flag_self_dealing(p_task uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_poster uuid;
  v_worker uuid;
  v_why    text;
begin
  select t.poster_id into v_poster from public.tasks t where t.id = p_task;
  select a.worker_id into v_worker from public.assignments a where a.task_id = p_task order by a.created_at desc limit 1;
  if v_poster is null or v_worker is null then return; end if;

  if v_poster = v_worker then
    v_why := 'the poster and the worker are the same account';
  elsif exists (
    select 1
      from private.payout_destinations a
      join private.payout_destinations b on b.user_id = v_worker
     where a.user_id = v_poster
       and ((a.upi is not null and lower(a.upi) = lower(b.upi))
         or (a.account_number is not null and a.account_number = b.account_number and a.ifsc is not distinct from b.ifsc))
  ) then
    v_why := 'the poster and the worker pay out to the same UPI id or bank account';
  elsif exists (
    select 1
      from public.app_devices a
      join public.app_devices b on b.install_id = a.install_id and b.user_id = v_worker
     where a.user_id = v_poster
  ) then
    v_why := 'the poster and the worker use the same app install (the same device)';
  end if;
  if v_why is null then return; end if;

  -- One alert per job, however many times this runs.
  if exists (select 1 from public.admin_alerts where kind = 'self_dealing' and data ->> 'taskId' = p_task::text) then
    return;
  end if;
  insert into public.admin_alerts (kind, title, body, data)
  values ('self_dealing',
          'A job may be paid between two accounts of one person',
          'On job ' || p_task || ' ' || v_why || '. The job is not blocked. Look at it before the money is released, and warn or suspend if it is not genuine.',
          jsonb_build_object('taskId', p_task, 'poster', v_poster, 'worker', v_worker));
  perform private.notify_staff('money', 'A job may be paid between two accounts of one person', 'Open the Alerts page to see which job.');
exception when others then
  null; -- a flag must never stop a person from hiring or finishing a job
end;
$$;
revoke all on function private.flag_self_dealing(uuid) from public, anon, authenticated;

-- Accounts already deleted.
select count(private.forget_payout_details(d.user_id))
  from (select user_id from private.payout_destinations
        union
        select user_id from public.payout_accounts) d
  join public.profiles p on p.id = d.user_id and p.deleted_at is not null;
