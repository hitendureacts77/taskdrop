-- 335 -- Two owner decisions of 6 Dec 2026 (plan 1.36, "Yes, all three").
--
--   1. The customer cancels a started task whose worker is already late: no 5% for the worker, the customer gets
--      everything back. tasks.free_cancel_at says from when: the agreed date, or later when the customer made the delay
--      (paid late, or moved the date after the worker's offer), so nobody can make an on-time worker "late".
--   2. Support can correct a birth date that was typed wrong (admin_fix_birth_date). 308 locked such a person out with
--      no way back: admin_clear_age_refusal left the account suspended and had no button.
--
-- Add-only and safe to run twice.

-- =================================================================== 1: no fine for a late worker
alter table public.tasks add column if not exists free_cancel_at timestamptz;
alter table public.tasks add column if not exists due_moved_at timestamptz;
comment on column public.tasks.free_cancel_at is
  'Once the work has started, cancelling after this moment costs the customer no fine: the worker is late (335). Set by trigger.';
comment on column public.tasks.due_moved_at is
  'When the date of the open post was last set or moved (335). Set by trigger.';

/**
 * From when a paid hire counts as late. The agreed date, and:
 *   - the customer gets an hour to pay; what they take beyond that is added to the date
 *   - the customer set or moved the date after the worker's offer, and the offer has no date of its own: the worker
 *     has at least 24 hours from the hire or the payment
 */
create or replace function private.free_cancel_from(p_task public.tasks)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hired   timestamptz;
  v_payable timestamptz;
  v_offered timestamptz;
  v_own     timestamptz;
  v_at      timestamptz := p_task.due_at;
begin
  select a.created_at, b.created_at, b.proposed_due_at into v_hired, v_offered, v_own
    from public.assignments a left join public.bids b on b.id = a.bid_id
   where a.task_id = p_task.id and a.status in ('assigned', 'started')
   order by a.created_at desc limit 1;
  -- The customer cannot pay before the worker has added their UPI or bank; the time to pay (331) starts there.
  v_payable := greatest(v_hired, (private.task_hold(p_task.id)).expires_at
                                 - make_interval(hours => private.setting_num('plan_b_unpaid_hours', 24)::int));
  if p_task.funded_at > v_payable + interval '1 hour' then
    v_at := v_at + (p_task.funded_at - v_payable - interval '1 hour');
  end if;
  if v_own is null and p_task.due_moved_at > v_offered then
    v_at := greatest(v_at, greatest(v_hired, p_task.funded_at) + interval '24 hours');
  end if;
  return v_at;
end;
$$;
revoke all on function private.free_cancel_from(public.tasks) from public, anon, authenticated;

create or replace function private.task_free_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.due_moved_at := old.due_moved_at;
  if old.status = 'OPEN' and new.status = 'OPEN' and new.due_at is not null and new.due_at is distinct from old.due_at then
    new.due_moved_at := now();
  end if;

  if new.status not in ('LOCKED', 'TASK_STARTED', 'OVERDUE') or new.due_at is null or new.funded_at is null then
    new.free_cancel_at := null;
  elsif old.free_cancel_at is not null then
    -- "Give more time" only ever moves it later.
    new.free_cancel_at := greatest(old.free_cancel_at, new.due_at);
  elsif old.status = 'LOCKED' and new.status = 'TASK_STARTED' and old.due_at is null then
    -- The hours the worker promised, counted from this start (331).
    new.free_cancel_at := new.due_at;
  else
    new.free_cancel_at := private.free_cancel_from(new);
  end if;
  return new;
end;
$$;
revoke all on function private.task_free_cancel() from public, anon, authenticated;

-- "zz": after the triggers that set the date themselves (331). Its own columns are listed so nobody can write them.
drop trigger if exists tasks_zz_free_cancel on public.tasks;
create trigger tasks_zz_free_cancel
  before update of status, due_at, funded_at, free_cancel_at, due_moved_at on public.tasks
  for each row execute function private.task_free_cancel();

-- Work that is running now.
update public.tasks set free_cancel_at = null
 where status in ('LOCKED', 'TASK_STARTED', 'OVERDUE') and due_at is not null and funded_at is not null and free_cancel_at is null;

create or replace function private.worker_is_late(p_task public.tasks)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_task.status in ('TASK_STARTED', 'OVERDUE') and coalesce(p_task.free_cancel_at < now(), false);
$$;
revoke all on function private.worker_is_late(public.tasks) from public, anon, authenticated;

-- From 195; only the fine's condition changed.
create or replace function public.cancel_task(p_task_id uuid, p_reason text default null)
returns public.tasks
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me        uuid := auth.uid();
  v_task      public.tasks;
  v_assign    public.assignments;
  v_is_poster boolean;
  v_phase     text;
  v_fine      bigint := 0;
  v_hold      public.task_holds;
  v_planb     boolean;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;

  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then
    raise exception 'Task not found';
  end if;

  if v_task.status in ('COMPLETED', 'AUTO_COMPLETED', 'CANCELLED') then
    raise exception 'This task is already closed';
  end if;
  if v_task.status in ('WORK_DONE', 'REVISION_REQUESTED', 'DISPUTED') then
    raise exception 'The work is already submitted — open a dispute instead';
  end if;

  select * into v_assign
  from public.assignments
  where task_id = p_task_id and status in ('assigned', 'started')
  order by created_at desc
  limit 1;

  v_is_poster := (v_me = v_task.poster_id);
  if not v_is_poster and (v_assign.worker_id is null or v_assign.worker_id <> v_me) then
    raise exception 'You were not part of this task';
  end if;

  v_phase := v_task.status::text;
  v_hold := private.task_hold(p_task_id);
  v_planb := v_hold.id is not null and v_hold.status in ('awaiting_payment', 'held');

  -- ---- worker walks away: hand the task back to the market --------------
  if not v_is_poster then
    update public.assignments set status = 'refunded' where id = v_assign.id;
    update public.bids set is_locked = false where id = v_assign.bid_id;

    if v_planb then
      perform private.plan_b_ask_refund(p_task_id, 0);
      update public.tasks
         set status = 'OPEN', locked_bid_id = null, locked_minor = null, started_at = null,
             funded_at = null, funded_via = null, funded_minor = null
       where id = p_task_id
      returning * into v_task;
    else
      update public.tasks
         set status = 'OPEN',
             locked_bid_id = null,
             locked_minor = null,
             started_at = null
       where id = p_task_id
      returning * into v_task;
    end if;

    insert into public.cancellations_log
      (task_id, cancelled_by, reason, phase, locked_minor, penalty_or_refund_minor)
    values (p_task_id, 'worker', 'normal', v_phase, v_assign.escrow_minor, 0);

    return v_task;
  end if;

  -- ---- poster cancels ----------------------------------------------------
  if v_assign.id is not null then
    -- Only once the worker has actually started does the fine apply, and it
    -- never exceeds what was paid in.
    -- 335: and not when the worker is late: then the customer gets everything back.
    if v_task.status in ('TASK_STARTED', 'OVERDUE') and v_task.funded_at is not null
       and not private.worker_is_late(v_task) then
      v_fine := round(coalesce(v_task.locked_minor, 0)
                      * private.setting_num('post_start_cancel_penalty_pct', 0.05))::bigint;
      v_fine := least(greatest(v_fine, 0), coalesce(v_task.funded_minor, v_assign.escrow_minor, 0));
      if v_fine > 0 and not v_planb then
        insert into public.wallets (user_id) values (v_assign.worker_id) on conflict (user_id) do nothing;
        update public.wallets
           set balance_minor = balance_minor + v_fine, updated_at = now()
         where user_id = v_assign.worker_id;
        perform private.notify(
          v_assign.worker_id, 'cancel_fine',
          private.who(v_task.poster_id, 'The customer') || ' cancelled after you started',
          'You were paid ' || private.rupees(v_fine) || ' for your time on '
            || private.label(v_task.title) || '. It is in your wallet.',
          v_task.id);
      elsif v_fine > 0 then
        perform private.notify(
          v_assign.worker_id, 'cancel_fine',
          private.who(v_task.poster_id, 'The customer') || ' cancelled after you started',
          'You get ' || private.rupees(v_fine) || ' for your time on '
            || private.label(v_task.title) || '. It is being sent to your bank or UPI.',
          v_task.id);
      end if;
    end if;

    update public.assignments set status = 'refunded' where id = v_assign.id;
    update public.bids set is_locked = false where id = v_assign.bid_id;
  end if;

  if v_planb then
    v_fine := private.plan_b_ask_refund(p_task_id, v_fine);
  end if;

  update public.tasks
     set status = 'CANCELLED',
         completed_at = now()
   where id = p_task_id
  returning * into v_task;

  -- The wallet refund trigger reads penalty_or_refund_minor and returns the
  -- escrow less the fine (wallet-paid tasks only; it ignores Plan B ones).
  insert into public.cancellations_log
    (task_id, cancelled_by, reason, phase, locked_minor, penalty_or_refund_minor)
  values (p_task_id, 'poster', 'normal', v_phase, v_task.locked_minor, v_fine);

  return v_task;
end;
$$;

-- From 331; only the two texts changed.
create or replace function public.run_overdue_tasks()
returns integer
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $function$
declare
  v_n integer := 0;
  v_row record;
begin
  perform private.assert_service_caller();
  for v_row in
    update public.tasks
       set status = 'OVERDUE'
     where status = 'TASK_STARTED'
       and due_at is not null
       and due_at < now()
    returning id, poster_id, title, coalesce(free_cancel_at < now(), false) as free_cancel
  loop
    v_n := v_n + 1;
    begin
      perform private.notify(v_row.poster_id, 'task_overdue',
        'Date passed: "' || left(v_row.title, 60) || '"',
        'The agreed date has passed and the work is not sent yet. '
          || case when v_row.free_cancel then 'Message the worker, give more time, report a problem, or cancel and get everything back.'
                  else 'Message the worker, give more time, or report a problem.' end,
        v_row.id);
      perform private.notify(a.worker_id, 'task_overdue',
        'You are late: "' || left(v_row.title, 60) || '"',
        'The agreed date has passed. Send the work, or message the customer about more time.'
          || case when v_row.free_cancel then ' If they cancel now, you are not paid.' else '' end,
        v_row.id)
        from public.assignments a
       where a.task_id = v_row.id and a.status in ('assigned', 'started');
    exception when others then
      raise warning 'run_overdue_tasks: could not notify for task %: %', v_row.id, sqlerrm;
    end;
  end loop;
  return v_n;
end;
$function$;

-- =================================================================== 2: support fixes a wrong birth date
-- What support decided for someone who has no account (the refused one was deleted, or the phone refused the date
-- before an account was made). Keyed hashes only, like private.age_refusals. Used once, then deleted; gone after 30 days.
create table if not exists private.age_fixes (
  subject_hash text primary key,
  birth_date   date        not null,
  fixed_by     uuid,
  expires_at   timestamptz not null default now() + interval '30 days'
);
comment on table private.age_fixes is
  'Birth dates support corrected for people with no account yet (keyed hashes). Written by admin_fix_birth_date, used once by use_age_fix.';
alter table private.age_fixes enable row level security;
revoke all on private.age_fixes from public, anon, authenticated;

-- The keyed hashes of the sign-in details an account has PROVED are its own. Not age_user_hashes: that one also reads
-- the number in the account's own metadata, which its owner can change, so it may lock someone out but never let one in.
create or replace function private.age_proved_hashes(p_user uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select private.age_subject_hashes(
              case when u.email_confirmed_at is not null then u.email end,
              case when u.phone_confirmed_at is not null and u.phone <> '' then u.phone
                   -- A phone account's number is in its sign-in address (phone-auth).
                   when u.email_confirmed_at is not null and u.email ~ '^p[0-9]{10}@phone[.]taskdrop[.]app$'
                     then substr(u.email, 2, 10) end)
       from auth.users u where u.id = p_user),
    '{}');
$$;
revoke all on function private.age_proved_hashes(uuid) from public, anon, authenticated;

-- Save a birth date support stands behind: the account passes, and the refusals of the sign-in details it has
-- proved are cleared (never those of a number it only wrote in its own metadata: that may be someone else's).
create or replace function private.pass_age_check(p_user uuid, p_birth_date date, p_by uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_was boolean := exists (select 1 from public.age_checks where user_id = p_user and passed);
begin
  insert into public.age_checks (user_id, birth_date, passed, min_age)
  values (p_user, p_birth_date, true, 18)
  on conflict (user_id) do update
    set birth_date = excluded.birth_date, passed = true, min_age = excluded.min_age, checked_at = now();
  update private.age_refusals
     set cleared_at = now(), cleared_by = p_by
   where subject_hash = any (private.age_proved_hashes(p_user)) and cleared_at is null;
  -- The same sign-up event record_birth_date sends for a new account that passes.
  if not v_was and exists (select 1 from public.profiles where id = p_user and onboarded_at is null) then
    perform private.emit_event('user.signed_up', jsonb_build_object('user_id', p_user));
  end if;
end;
$$;
revoke all on function private.pass_age_check(uuid, date, uuid) from public, anon, authenticated;

/**
 * Support corrects a birth date that was typed wrong (people-area staff only). Give the account, or the phone number
 * or email the person signs in with.
 *   'account'          the account passes now, and the lock the age check put on it is lifted
 *   'still_suspended'  the account passes, but staff suspended it for another reason, which stays
 *   'next_sign_in'     there is no account: the date is used when that number or email next signs in (30 days)
 * The audit line never holds the number, the email or the date.
 */
create or replace function public.admin_fix_birth_date(
  p_birth_date date,
  p_reason     text,
  p_user       uuid default null,
  p_phone      text default null,
  p_email      text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me     uuid := auth.uid();
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
  v_reason text := left(btrim(coalesce(p_reason, '')), 400);
  v_email  text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_digits text := nullif(right(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), 10), '');
  v_user   uuid := p_user;
  v_hashes text[];
  v_susp   public.user_suspensions;
  v_out    text;
begin
  perform private.require_people_staff();
  if v_reason = '' then raise exception 'Say how you checked their age'; end if;
  if p_birth_date is null or p_birth_date > v_today or p_birth_date < date '1900-01-01' then
    raise exception 'Enter a real date of birth';
  end if;
  if extract(year from age(v_today, p_birth_date)) < 18 then
    raise exception 'That date is under 18, so they stay locked out';
  end if;
  if v_digits is not null and length(v_digits) <> 10 then raise exception 'Enter the whole 10-digit number'; end if;
  if v_user is null and v_digits is null and v_email is null then
    raise exception 'Give the account, the phone number or the email';
  end if;

  if v_user is null then
    begin
      select u.id into strict v_user
        from auth.users u
       where (v_email is not null and u.email_confirmed_at is not null and lower(u.email) = v_email)
          or (v_digits is not null and u.email_confirmed_at is not null and u.email = 'p' || v_digits || '@phone.taskdrop.app')
          or (v_digits is not null and u.phone_confirmed_at is not null and u.phone in (v_digits, '91' || v_digits, '+91' || v_digits));
    exception
      when no_data_found then v_user := null;
      when too_many_rows then raise exception 'More than one account uses that. Open the right person and fix it there.';
    end;
  elsif not exists (select 1 from auth.users where id = v_user) then
    raise exception 'That account does not exist';
  end if;

  if v_user is not null then
    if exists (select 1 from public.profiles where id = v_user and deleted_at is not null) then
      raise exception 'That account is deleted, so it stays closed';
    end if;
    perform private.pass_age_check(v_user, p_birth_date, v_me);
    select * into v_susp from public.user_suspensions where user_id = v_user and lifted_at is null for update;
    if not found then
      v_out := 'account';
    elsif v_susp.suspended_by is null and v_susp.reason like 'Under the minimum age%' then
      update public.user_suspensions
         set lifted_at = now(), lifted_by = v_me, lift_note = 'Birth date corrected by support'
       where id = v_susp.id;
      update auth.users set banned_until = null where id = v_user;
      perform private.notify(v_user, 'announcement', 'Your account is active again',
        'We corrected your date of birth. You can use TaskDrop as normal.', null);
      v_out := 'account';
    else
      v_out := 'still_suspended';
    end if;
  else
    v_hashes := private.age_subject_hashes(v_email, v_digits);
    delete from private.age_fixes where expires_at < now();
    insert into private.age_fixes (subject_hash, birth_date, fixed_by)
    select distinct h, p_birth_date, v_me from unnest(v_hashes) as h
    on conflict (subject_hash) do update
      set birth_date = excluded.birth_date, fixed_by = excluded.fixed_by, expires_at = excluded.expires_at;
    update private.age_refusals
       set cleared_at = now(), cleared_by = v_me
     where subject_hash = any (v_hashes) and cleared_at is null;
    v_out := 'next_sign_in';
  end if;

  insert into public.admin_audit_log (actor, actor_kind, action, target_table, target_id, detail)
  values (v_me, 'admin', 'people.fix_birth_date', 'event', coalesce(v_user::text, 'no account yet'), v_reason);
  return v_out;
end;
$$;
revoke all on function public.admin_fix_birth_date(date, text, uuid, text, text) from public, anon;
grant execute on function public.admin_fix_birth_date(date, text, uuid, text, text) to authenticated;

/**
 * The app asks this for an account that has not passed the age check: did support correct its birth date? True when
 * the account now passes. p_close_unused: the account was made a moment ago from "Support fixed my birth date" on a
 * locked phone; when support did not, it is deleted again, so a turned-away person leaves no account behind.
 */
create or replace function public.use_age_fix(p_close_unused boolean default false)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me     uuid := auth.uid();
  v_hashes text[];
  v_fix    private.age_fixes;
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  -- One at a time: the app may ask twice at sign-in, and the second must see what the first one saved.
  perform 1 from auth.users where id = v_me for update;
  if exists (select 1 from public.age_checks where user_id = v_me) then
    return exists (select 1 from public.age_checks where user_id = v_me and passed);
  end if;

  v_hashes := private.age_proved_hashes(v_me);
  select * into v_fix from private.age_fixes
   where subject_hash = any (v_hashes) and expires_at > now()
   order by expires_at desc limit 1 for update;
  if found then
    perform private.pass_age_check(v_me, v_fix.birth_date, v_fix.fixed_by);
    delete from private.age_fixes where subject_hash = any (v_hashes);
    return true;
  end if;

  if coalesce(p_close_unused, false)
     and exists (select 1 from auth.users u where u.id = v_me and u.created_at > now() - interval '15 minutes')
     and exists (select 1 from public.profiles p where p.id = v_me and p.onboarded_at is null)
     and not exists (select 1 from public.tasks where poster_id = v_me)
     and not exists (select 1 from public.bids where worker_id = v_me)
     and not exists (select 1 from public.payments where user_id = v_me)
     and not exists (select 1 from public.payouts where user_id = v_me)
     and not exists (select 1 from public.user_roles where user_id = v_me and role = 'admin') then
    delete from auth.users where id = v_me;
  end if;
  return false;
end;
$$;
revoke all on function public.use_age_fix(boolean) from public, anon;
grant execute on function public.use_age_fix(boolean) to authenticated;

-- From 090; the birth date fixes nobody used go after their 30 days.
create or replace function public.outbox_prune()
returns integer
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  v_n integer;
begin
  perform private.assert_service_caller();
  delete from private.outbox where sent_at is not null and sent_at < now() - interval '14 days';
  get diagnostics v_n = row_count;
  delete from public.admin_alerts where created_at < now() - interval '30 days';
  delete from private.age_fixes where expires_at < now();
  return v_n;
end;
$fn$;
