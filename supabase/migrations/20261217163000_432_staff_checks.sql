-- 432: staff checks.
--
--   1. The payout lists say when the worker is suspended (a new last column, suspended).
--   2. A promotion stopped by staff is marked on the promotion itself (task_promotions.paused_by_staff_at). A late
--      payment looks there, not in the audit log, where any staff role can write a line.
--   3. Changes of staff run one at a time, and removing an admin never removes the last full admin.
--   4. Signing a person out everywhere, the two age-check tools and the list of waiting payouts ask for the
--      authenticator code when the project asks for it (private.assert_admin_mfa, 386).
--   5. "[e2e" in a title keeps staff alerts quiet only when one of the fixed test accounts is behind it.
--   6. Reports: a message must be in a chat the reporter can read, there is a daily limit (report_cap_day, 20), and
--      a staff member cannot close a report about themselves (admin_resolve_report, admin_warn_user).
--
-- Each function is its last version (341, 382, 309, 024 with the check 124 added to it, 097, 142, 350, 364, 130, 093, 128)
-- with the lines marked 432 changed. Signatures stay the same, except the new column in the two payout lists.
-- Safe to run twice.
-- supabase/tests/staff_checks_432.test.sql.

-- --------------------------------------------------------------------------------------------- 1. payout lists --

drop function if exists public.admin_worker_payout_queue(text);
create function public.admin_worker_payout_queue(p_status text default 'due')
returns table (id uuid, task_id uuid, task_title text, worker_id uuid, worker_name text, amount_minor bigint,
               kind text, rail text, status text, method text, upi text, account_number text, ifsc text,
               holder_name text, utr text, note text, created_at timestamptz, sent_at timestamptz,
               suspended boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := private.assert_money_staff();
  v_status text := coalesce(nullif(p_status, ''), 'due');
begin
  if v_status not in ('due', 'sending', 'sent', 'failed', 'cancelled') then raise exception 'Unknown payout status'; end if;
  insert into public.admin_audit_log (actor, actor_kind, action, target_table, target_id, detail)
  values (v_me, 'admin', 'money.payout_queue_view', 'worker_payouts', v_status, null);
  return query
    select p.id, p.task_id, left(t.title, 120), p.worker_id, pr.display_name, p.amount_minor, p.kind, p.rail, p.status,
           d.method,
           -- Full details only where staff still have to send the money.
           case when p.status in ('due', 'failed') then d.upi
                when d.upi is not null then '••••@' || split_part(d.upi, '@', 2) end,
           case when p.status in ('due', 'failed') then d.account_number
                when d.account_number is not null then '••' || right(d.account_number, 4) end,
           d.ifsc, d.holder_name, p.utr, p.note, p.created_at, p.sent_at,
           exists (select 1 from public.user_suspensions us where us.user_id = p.worker_id and us.lifted_at is null)  -- 432
      from public.worker_payouts p
      left join public.tasks t on t.id = p.task_id
      left join public.profiles pr on pr.id = p.worker_id
      left join private.payout_destinations d on d.user_id = p.worker_id
     where p.status = v_status
     order by case when v_status in ('due', 'failed') then p.created_at end asc,
              p.created_at desc
     limit 500;
end;
$$;
revoke all on function public.admin_worker_payout_queue(text) from public, anon;
grant execute on function public.admin_worker_payout_queue(text) to authenticated;

drop function if exists public.admin_worker_payout_queue_masked(text);
create function public.admin_worker_payout_queue_masked(p_status text default 'due')
returns table (id uuid, task_id uuid, task_title text, worker_id uuid, worker_name text, amount_minor bigint,
               kind text, rail text, status text, method text, upi text, account_number text, ifsc text,
               holder_name text, utr text, note text, created_at timestamptz, sent_at timestamptz,
               suspended boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := private.assert_money_viewer();
  v_status text := coalesce(nullif(p_status, ''), 'due');
begin
  if v_status not in ('due', 'sending', 'sent', 'failed', 'cancelled') then raise exception 'Unknown payout status'; end if;
  insert into public.admin_audit_log (actor, actor_kind, action, target_table, target_id, detail)
  values (v_me, 'admin', 'money.payout_queue_view_masked', 'worker_payouts', v_status, null);
  return query
    select p.id, p.task_id, left(t.title, 120), p.worker_id, pr.display_name, p.amount_minor, p.kind, p.rail, p.status,
           d.method,
           case when d.upi is not null then '••••@' || split_part(d.upi, '@', 2) end,
           case when d.account_number is not null then '••' || right(d.account_number, 4) end,
           null::text, null::text, p.utr, p.note, p.created_at, p.sent_at,
           exists (select 1 from public.user_suspensions us where us.user_id = p.worker_id and us.lifted_at is null)  -- 432
      from public.worker_payouts p
      left join public.tasks t on t.id = p.task_id
      left join public.profiles pr on pr.id = p.worker_id
      left join private.payout_destinations d on d.user_id = p.worker_id
     where p.status = v_status
     order by case when v_status in ('due', 'failed') then p.created_at end asc,
              p.created_at desc
     limit 500;
end;
$$;
revoke all on function public.admin_worker_payout_queue_masked(text) from public, anon;
grant execute on function public.admin_worker_payout_queue_masked(text) to authenticated;

-- ------------------------------------------------------------------------------ 2. promotions stopped by staff --

-- Filled once, when the column is made, from the lines admin_pause_promotion wrote itself (098, 257, 309).
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'task_promotions' and column_name = 'paused_by_staff_at') then
    alter table public.task_promotions add column paused_by_staff_at timestamptz;
    update public.task_promotions p
       set paused_by_staff_at = a.at
      from (select l.target_id, l.detail, min(l.at) as at
              from public.admin_audit_log l
             where l.action = 'pause_promotion' and l.target_table = 'event'
             group by l.target_id, l.detail) a
     where p.status = 'cancelled'
       and a.target_id = p.id::text
       and a.detail like 'task ' || p.task_id::text || '; %';
  end if;
end;
$$;
comment on column public.task_promotions.paused_by_staff_at is
  '432: when staff stopped this promotion (admin_pause_promotion). Set means a late payment must not start it again.';

create or replace function public.admin_pause_promotion(p_promotion_id uuid, p_reason text)
returns public.task_promotions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor  uuid := private.assert_money_staff();
  v_row    public.task_promotions;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_unused bigint := 0;
begin
  if v_reason is null then
    raise exception 'Say why you are stopping this promotion';
  end if;

  select * into v_row from public.task_promotions where id = p_promotion_id for update;
  if not found then
    raise exception 'That promotion no longer exists';
  end if;
  if v_row.status not in ('pending', 'active') then
    raise exception 'That promotion has already finished';
  end if;

  -- 309 (owner, 3 Dec): promotion money never comes back, a staff stop included, so nothing is owed
  -- (v_unused stays 0). 257 owed the unused part back here.

  update public.task_promotions
     set status = 'cancelled', ends_at = least(coalesce(ends_at, now()), now()), updated_at = now(),
         refund_due_minor = v_unused,
         paused_by_staff_at = now()  -- 432
   where id = v_row.id;

  -- 309: a paid promotion is all revenue (refund_due_minor is 0); an unpaid one books nothing.
  perform private.settle_campaign(v_row.id);

  perform private.notify(v_row.user_id, 'admin_promo_stopped',
    'Your promotion was stopped',
    'TaskDrop stopped your promotion. '
    || case when v_row.payment_id is not null
            then 'Promotion money isn''t refunded. '
            else '' end
    || 'Reason: ' || left(v_reason, 200),
    v_row.task_id);

  perform public.admin_log_event('pause_promotion', v_row.id::text,
    left('task ' || v_row.task_id || '; not refunded (309); ' || v_reason, 500));

  select * into v_row from public.task_promotions where id = p_promotion_id;
  return v_row;
end;
$$;
revoke all on function public.admin_pause_promotion(uuid, text) from public, anon;
grant execute on function public.admin_pause_promotion(uuid, text) to authenticated;

create or replace function public.activate_promotion_from_payment(p_payment_id uuid)
returns public.task_promotions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pay public.payments;
  v_row public.task_promotions;
  v_title   text;     -- 309
  v_task_st text;     -- 309
  v_staff   boolean;  -- 309
  v_other   boolean;  -- 309
begin
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found or v_pay.purpose::text <> 'promotion' or v_pay.status::text <> 'paid' then
    return null;
  end if;

  -- Already running a campaign (an earlier call, or the app): nothing more to do.
  select * into v_row from public.task_promotions where payment_id = p_payment_id;
  if found then
    return v_row;
  end if;

  if v_pay.promotion_id is not null then
    select * into v_row from public.task_promotions
     where id = v_pay.promotion_id for update;
  else
    select * into v_row from public.task_promotions p
     where p.user_id = v_pay.user_id
       and p.task_id is not distinct from v_pay.task_id
       and p.status = 'pending'
       and p.payment_id is null
       and p.amount_minor = v_pay.amount_minor
       and p.created_at <= v_pay.created_at
     order by p.created_at desc, p.id
     limit 1
     for update;
  end if;
  if not found then
    return null;
  end if;

  -- The checks of activate_promotion (111), for the payment's owner instead of the caller.
  if v_row.user_id <> v_pay.user_id then
    raise exception 'That is not your campaign';
  end if;
  if v_row.status = 'active' then
    return v_row;
  end if;
  -- 309: a cancelled campaign is handled below (paid after it was cancelled); anything else is refused.
  if v_row.status not in ('pending', 'cancelled') then
    raise exception 'That campaign is no longer pending';
  end if;
  if v_pay.task_id is distinct from v_row.task_id then
    raise exception 'That payment was not for this campaign';
  end if;
  if v_pay.amount_minor < v_row.amount_minor then
    raise exception 'That payment does not cover the campaign';
  end if;
  if v_row.payment_id is not null and v_row.payment_id <> p_payment_id then
    raise exception 'That payment already runs another campaign';
  end if;

  -- 309: the payment settled after the campaign was cancelled (the payment page was left, then paid; or
  -- the 30-minute clean-up). Owner, 3 Dec: promotion money never comes back. If the post is still open,
  -- nothing else runs on it and staff did not stop this campaign, it starts now: they get what they paid
  -- for. Otherwise the money is kept, booked as ad revenue and the payer is told. Never refunded.
  if v_row.status = 'cancelled' then
    -- The same lock start_promotion takes, so a new campaign cannot start on this post meanwhile.
    perform pg_advisory_xact_lock(hashtextextended('promo-start:' || v_row.task_id::text, 0));
    select left(t.title, 80), t.status::text into v_title, v_task_st from public.tasks t where t.id = v_row.task_id;
    v_staff := v_row.paused_by_staff_at is not null;  -- 432: not the audit log, which any staff role can write to
    v_other := exists (select 1 from public.task_promotions o
                        where o.task_id = v_row.task_id and o.id <> v_row.id
                          and (o.status = 'active' or (o.status = 'pending' and private.promotion_is_paid(o.id))));

    update public.payments set credited_at = coalesce(credited_at, now()) where id = v_pay.id;

    if v_task_st = 'OPEN' and not v_staff and not v_other then
      -- An unpaid campaign started meanwhile gives way to the paid one.
      update public.task_promotions o
         set status = 'cancelled', settled_at = coalesce(o.settled_at, now()), updated_at = now()
       where o.task_id = v_row.task_id and o.id <> v_row.id and o.status = 'pending'
         and o.payment_id is null and not private.promotion_is_paid(o.id);

      update public.task_promotions
         set status = 'active',
             payment_id = p_payment_id,
             starts_at = now(),
             ends_at = now() + make_interval(days => v_row.days),
             settled_at = null,
             refund_due_minor = 0,
             updated_at = now()
       where id = v_row.id
      returning * into v_row;

      perform private.notify(v_row.user_id, 'promotion_started', 'Your promotion has started',
        'Your payment arrived after the promotion was cancelled. '
        || coalesce('"' || v_title || '" is still open, so ', 'Your post is still open, so ')
        || 'it runs now for ' || v_row.days || case when v_row.days = 1 then ' day.' else ' days.' end,
        v_row.task_id);
      return v_row;
    end if;

    -- Kept: tied to this payment so a second call returns early above, and booked once as revenue.
    update public.task_promotions
       set payment_id = p_payment_id, settled_at = coalesce(settled_at, now()), refund_due_minor = 0, updated_at = now()
     where id = v_row.id
    returning * into v_row;

    insert into public.platform_ledger (task_id, kind, amount_minor, note)
    values (v_row.task_id, 'ad_revenue', v_pay.amount_minor,
            'promotion ' || v_row.id || ' paid after it was cancelled ('
            || case when v_staff then 'stopped by staff'
                    when coalesce(v_task_st, '') <> 'OPEN' then 'post no longer open'
                    else 'another promotion running' end
            || '): kept, not refunded (309)');

    perform private.notify(v_row.user_id, 'promotion_payment_kept', 'Promotion payment received',
      private.rupees(v_pay.amount_minor) || coalesce(' for promoting "' || v_title || '"', ' for a promotion')
      || ' arrived after the promotion was cancelled'
      || case when v_staff then ''
              when coalesce(v_task_st, '') <> 'OPEN' then ' and the post is no longer open'
              else ' while another promotion was running' end
      || ', so it could not run. Promotion money isn''t refunded.',
      v_row.task_id);
    return v_row;
  end if;

  update public.payments set credited_at = coalesce(credited_at, now()) where id = v_pay.id;

  update public.task_promotions
     set status = 'active',
         payment_id = p_payment_id,
         starts_at = now(),
         ends_at = now() + make_interval(days => v_row.days),
         updated_at = now()
   where id = v_row.id
  returning * into v_row;

  return v_row;
end;
$$;
revoke all on function public.activate_promotion_from_payment(uuid) from public, anon, authenticated;
grant execute on function public.activate_promotion_from_payment(uuid) to service_role;

-- ----------------------------------------------------------------------------------------- 3. changes of staff --

create or replace function public.admin_set_admin(p_user_id uuid, p_on boolean)
returns boolean
language plpgsql security definer set search_path = '' as $fn$
begin
  perform private.require_admin_staff();
  if not private.is_admin() then raise exception 'Admins only'; end if;
  -- 432: one change of staff at a time, and the caller is looked at again: they may have been removed while waiting.
  perform pg_advisory_xact_lock(hashtextextended('staff-roles', 0));
  perform private.require_admin_staff();
  -- Removing your own access locks the owner out of their own product.
  if p_user_id = auth.uid() and not p_on then
    raise exception 'You cannot remove your own admin access';
  end if;

  if p_on then
    insert into public.user_roles (user_id, role) values (p_user_id, 'admin')
    on conflict do nothing;
  else
    -- 432: never leave TaskDrop without a full admin (the same rule as admin_set_staff).
    if private.staff_role(p_user_id) = 'admin' and not exists (
      select 1 from public.user_roles ur
       where ur.role = 'admin' and ur.user_id <> p_user_id and private.staff_role(ur.user_id) = 'admin'
    ) then
      raise exception 'This is the last full admin; make someone else a full admin first';
    end if;
    delete from public.user_roles where user_id = p_user_id and role = 'admin';
  end if;

  return p_on;
end;
$fn$;
revoke all on function public.admin_set_admin(uuid, boolean) from public, anon;
grant execute on function public.admin_set_admin(uuid, boolean) to authenticated;

create or replace function public.admin_set_staff(p_user_id uuid, p_role text, p_notify boolean default null)
returns text
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_current text;
  v_full    int;
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  if p_role not in ('admin', 'finance', 'support', 'sales', 'viewer') then
    raise exception 'Unknown staff role %', p_role;
  end if;
  -- 432: one change of staff at a time, and the caller is looked at again: they may have been removed while waiting.
  perform pg_advisory_xact_lock(hashtextextended('staff-roles', 0));
  if not private.is_admin() then raise exception 'Admins only'; end if;
  v_current := coalesce((select staff_role from public.admin_staff where user_id = p_user_id), 'admin');

  if p_user_id = auth.uid() and p_role <> v_current then
    raise exception 'You cannot change your own staff role';
  end if;

  -- Never leave TaskDrop without a full admin.
  if v_current = 'admin' and p_role <> 'admin' and private.has_role(p_user_id, 'admin') then
    select count(*) into v_full
      from public.user_roles ur
      left join public.admin_staff s on s.user_id = ur.user_id
     where ur.role = 'admin' and coalesce(s.staff_role, 'admin') = 'admin';
    if v_full <= 1 then
      raise exception 'This is the last full admin; make someone else a full admin first';
    end if;
  end if;

  insert into public.admin_staff (user_id, staff_role, notify, updated_at, updated_by)
  values (p_user_id, p_role, coalesce(p_notify, true), now(), auth.uid())
  on conflict (user_id) do update
    set staff_role = excluded.staff_role,
        notify     = coalesce(p_notify, public.admin_staff.notify),
        updated_at = now(),
        updated_by = auth.uid();
  return p_role;
end;
$fn$;
revoke all on function public.admin_set_staff(uuid, text, boolean) from public, anon;
grant execute on function public.admin_set_staff(uuid, text, boolean) to authenticated;

-- ----------------------------------------------------------------------------------- 4. the authenticator code --

create or replace function public.admin_sign_out_everywhere(p_user uuid, p_reason text)
returns integer
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid := auth.uid();
  v_count integer;
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  if not private.staff_can(v_actor, 'admin') then
    raise exception 'Your staff role (%) can''t do this. Ask a full admin.', private.staff_role(v_actor)
      using errcode = '42501';
  end if;
  perform private.assert_admin_mfa();  -- 432
  if p_reason is null or btrim(p_reason) = '' then raise exception 'Say why, so the next admin knows'; end if;
  if p_user = v_actor then raise exception 'Use Sign out on your own devices instead'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'That person no longer exists'; end if;

  v_count := private.end_sessions(p_user, null);

  perform public.admin_log_event(
    'user_signed_out_everywhere',
    'user:' || p_user,
    left('reason: ' || left(btrim(p_reason), 200) || '; sessions ended: ' || v_count, 500));
  return v_count;
end;
$fn$;
revoke all on function public.admin_sign_out_everywhere(uuid, text) from public, anon;
grant execute on function public.admin_sign_out_everywhere(uuid, text) to authenticated;

create or replace function private.require_age_staff()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  if coalesce(private.staff_role(auth.uid()), '') not in ('admin', 'support') then
    raise exception 'Your staff role (%) can''t do this. Only Admin and Support can lift the age check.',
      private.staff_role(auth.uid())
      using errcode = '42501';
  end if;
  perform private.assert_admin_mfa();  -- 432
end;
$$;
revoke all on function private.require_age_staff() from public, anon, authenticated;

create or replace function public.admin_payouts_waiting(p_limit integer default 50)
returns table (id uuid, task_id uuid, task_title text, worker_id uuid, worker_name text, amount_minor bigint,
               status text, since timestamptz)
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  if private.is_admin() is not true then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  if private.is_money_blind() then
    raise exception 'Your staff role (Sales) does not include company money' using errcode = '42501';
  end if;
  perform private.assert_admin_mfa();  -- 432
  return query
    select p.id, p.task_id, left(t.title, 120), p.worker_id,
           case when pr.deleted_at is null then left(pr.display_name, 60) end,
           p.amount_minor::bigint, p.status,
           -- A failed one waits since it failed; a due one since it became due.
           case when p.status = 'failed' then coalesce(p.updated_at, p.created_at) else p.created_at end
      from public.worker_payouts p
      left join public.tasks t on t.id = p.task_id
      left join public.profiles pr on pr.id = p.worker_id
     where p.status in ('due', 'sending', 'failed')
     order by p.created_at
     limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;
revoke all on function public.admin_payouts_waiting(integer) from public, anon;
grant execute on function public.admin_payouts_waiting(integer) to authenticated;

-- ----------------------------------------------------------------------------------- 5. alerts about test jobs --

-- The accounts the end-to-end tests sign in as: supabase/seed/test_data.sql (5eed0000...) and fake_world.sql with the
-- panel's test staff (fa4e0001...). Their ids are fixed by those files; a sign-up always gets a random one.
create or replace function private.is_test_account(p_user uuid)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(left(p_user::text, 24) in ('5eed0000-0000-4000-8000-', 'fa4e0001-0000-4000-8000-'), false)
$$;
revoke all on function private.is_test_account(uuid) from public, anon, authenticated;

create or replace function private.notify_staff(p_area text, p_title text, p_body text, p_except uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  -- 432: the words alone are not enough; the person behind it must be one of the test accounts.
  if (coalesce(p_title, '') like '%[e2e%' or coalesce(p_body, '') like '%[e2e%')
     and (private.is_test_account(auth.uid()) or private.is_test_account(p_except)) then
    return; -- an automated test job, nothing for a person to act on
  end if;
  for r in
    select ur.user_id
      from public.user_roles ur
      left join public.admin_staff s on s.user_id = ur.user_id
     where ur.role = 'admin'
       and coalesce(s.notify, true)
       and ur.user_id is distinct from p_except
       and (coalesce(s.staff_role, 'admin') = 'admin'
            or (p_area = 'money' and s.staff_role = 'finance')
            or (p_area = 'people' and s.staff_role = 'support'))
  loop
    perform private.notify(r.user_id, 'staff_alert', p_title, p_body, null, null);
  end loop;
exception when others then
  null; -- an alert must never stop the action that caused it
end;
$$;
revoke all on function private.notify_staff(text, text, text, uuid) from public, anon, authenticated;

-- -------------------------------------------------------------------------------------------------- 6. reports --

create or replace function public.report_content(p_type text, p_target uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_me   uuid := auth.uid();
  v_id   uuid;
  v_owner uuid;
  v_cap  bigint;  -- 432
begin
  if v_me is null then raise exception 'Sign in first'; end if;
  if p_type not in ('user', 'task', 'message', 'review') then raise exception 'Unknown kind of report'; end if;
  if p_reason is null or btrim(p_reason) = '' then raise exception 'Say what is wrong'; end if;

  if p_type = 'user' then
    if not exists (select 1 from public.profiles where id = p_target) then raise exception 'That person no longer exists'; end if;
    v_owner := p_target;
  elsif p_type = 'task' then
    select poster_id into v_owner from public.tasks where id = p_target;
    if not found then raise exception 'That job no longer exists'; end if;
  elsif p_type = 'review' then
    select author_id into v_owner from public.reviews where id = p_target;
    if not found then raise exception 'That review no longer exists'; end if;
  elsif p_type = 'message' then
    -- 432: a message in a chat this person can read. One answer for "not there" and "not yours".
    select m.sender_id into v_owner from public.messages m
     where m.id = p_target and private.can_read_task_message(m.task_id, m.created_at, v_me);
    if not found then raise exception 'That message no longer exists'; end if;
  end if;
  if v_owner is not null and v_owner = v_me then raise exception 'You cannot report yourself'; end if;

  -- 432: a daily limit, counted one at a time for each person. Reporting the same thing again gives back the open
  -- report, as before, and does not count.
  perform pg_advisory_xact_lock(hashtextextended('report-day:' || v_me::text, 0));
  select r.id into v_id from public.reports r
   where r.reporter_id = v_me and r.target_type = p_type and r.target_id = p_target and r.status = 'open';
  if v_id is not null then return v_id; end if;
  v_cap := private.setting_int('report_cap_day', 20);
  if (select count(*) from public.reports r
       where r.reporter_id = v_me and r.created_at > now() - interval '1 day') >= v_cap then
    raise exception 'You can send up to % reports a day. Please come back tomorrow.', v_cap
      using errcode = 'P0001';
  end if;

  insert into public.reports (reporter_id, target_type, target_id, reason)
  values (v_me, p_type, p_target, left(btrim(p_reason), 500))
  on conflict (reporter_id, target_type, target_id) where status = 'open' do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.reports
     where reporter_id = v_me and target_type = p_type and target_id = p_target and status = 'open';
  else
    perform private.notify_staff('people', 'New report',
      format('Someone reported a %s. Open the admin panel.', p_type), v_me);
  end if;
  return v_id;
end;
$fn$;
revoke all on function public.report_content(text, uuid, text) from public, anon;
grant execute on function public.report_content(text, uuid, text) to authenticated;

-- Whether a report is about this person: them, or something they posted, sent or wrote, or a review of them.
create or replace function private.report_is_about(p_report uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.reports r
     where r.id = p_report
       and case r.target_type
             when 'user' then r.target_id = p_user
             when 'task' then exists (select 1 from public.tasks t where t.id = r.target_id and t.poster_id = p_user)
             when 'message' then exists (select 1 from public.messages m where m.id = r.target_id and m.sender_id = p_user)
             when 'review' then exists (select 1 from public.reviews v where v.id = r.target_id and p_user in (v.author_id, v.subject_id))
             else false
           end)
$$;
revoke all on function private.report_is_about(uuid, uuid) from public, anon, authenticated;

create or replace function public.admin_resolve_report(p_report uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare v_row public.reports;
begin
  perform private.require_people_staff();
  if p_status not in ('actioned', 'dismissed') then raise exception 'Choose actioned or dismissed'; end if;

  -- 432: nobody closes a report about themselves, or about something they wrote or posted.
  if private.report_is_about(p_report, auth.uid()) then
    raise exception 'This report is about you. Another staff member has to close it.' using errcode = '42501';
  end if;

  update public.reports
     set status = p_status, handled_by = auth.uid(), handled_at = now(), resolution = left(nullif(btrim(coalesce(p_note, '')), ''), 500)
   where id = p_report and status = 'open'
   returning * into v_row;
  if not found then raise exception 'That report is already handled'; end if;
  perform public.admin_log_event('report.' || p_status, v_row.target_id::text, format('%s report %s', v_row.target_type, p_report));
end;
$fn$;
revoke all on function public.admin_resolve_report(uuid, text, text) from public, anon;
grant execute on function public.admin_resolve_report(uuid, text, text) to authenticated;

create or replace function public.admin_warn_user(p_user uuid, p_reason text, p_report uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
  v_id     uuid;
  v_report public.reports;
begin
  perform private.require_people_staff();
  if v_reason = '' then raise exception 'Say what the warning is for'; end if;
  if p_user is null or not exists (select 1 from public.profiles where id = p_user) then
    raise exception 'That person does not exist';
  end if;
  if p_user = auth.uid() then raise exception 'You can''t warn yourself'; end if;

  if p_report is not null then
    select * into v_report from public.reports where id = p_report;
    if not found then raise exception 'That report does not exist'; end if;
    -- 432: a warning closes the report, so the same rule as admin_resolve_report.
    if private.report_is_about(p_report, auth.uid()) then
      raise exception 'This report is about you. Another staff member has to close it.' using errcode = '42501';
    end if;
  end if;

  insert into public.user_warnings (user_id, reason, warned_by, report_id)
  values (p_user, v_reason, auth.uid(), p_report)
  returning id into v_id;

  perform private.notify(p_user, 'admin_warning', 'A warning from TaskDrop',
    v_reason || ' Please follow the community rules. More problems can get your account suspended.');

  -- Close the report that led to it, if it is still open.
  if p_report is not null then
    update public.reports
       set status = 'actioned', handled_by = auth.uid(), handled_at = now(),
           resolution = left('Warned the person: ' || v_reason, 500)
     where id = p_report and status = 'open';
  end if;

  perform public.admin_log_event('user.warn', p_user::text, left(v_reason, 400));
  return v_id;
end;
$fn$;
revoke all on function public.admin_warn_user(uuid, text, uuid) from public, anon;
grant execute on function public.admin_warn_user(uuid, text, uuid) to authenticated;
