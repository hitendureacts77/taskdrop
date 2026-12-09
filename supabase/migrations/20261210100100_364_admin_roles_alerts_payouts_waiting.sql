-- 364: admin end to end, area T (plan task 1.41): role checks on admin reads, team alerts read per person,
-- and a read-only "payouts waiting" list for Needs you and the sidebar badge.
--
-- 1. Company money totals refuse Sales in so many words. Until now these five functions (security invoker) leaned on
--    the Sales-blind row rules: wallets, payouts and the ledger already read as empty for Sales, so Sales got silent
--    zeros, and admin_escrow_totals added up held money from assignments + tasks, which have no Sales-blind rule, so
--    Sales could read how much money all running jobs hold. Viewer, Finance, Support and Admin are unchanged (the
--    panel shows these figures to every role but Sales). The panel never calls them for Sales.
-- 2. admin_staff_performance: a full admin sees every colleague; any other role sees only its own row.
-- 3. Team alerts: the read state was one admin_alerts.read_at for the whole team (one person's "mark all read"
--    cleared everyone's list). Now each staff member keeps their own: table admin_alert_reads + view
--    admin_alerts_mine (read_at = MY read time). The team-wide update rule is dropped. admin_alerts.read_at stays for
--    old rows and is no longer written by the panel. Old reads are carried over for everyone who was staff.
--    Sales could read no alert at all (Sales-blind rule on the whole table); now Sales reads only an allow-list of kinds
--    that carry no company money (help requests and system health). Any new kind stays hidden from Sales by default.
-- 4. admin_payouts_waiting(): worker payouts due, being sent or failed, for Needs you and the badge: who, how much,
--    since when. No bank or UPI details, no audit row per read (the Payouts page keeps its own audited queue). Every
--    staff role that may see money (not Sales). The payouts work owns the payout functions; this only reads.
-- 5. admin_log_event stays callable by every staff role, Viewer included, on purpose: it only ever writes a row with
--    the caller's own id as actor (actor = auth.uid()), and Viewer needs it so its CSV exports and opened contact
--    details are recorded. Written down as a comment on the function.

-- ===================================================================== 1. money totals refuse Sales ===

do $$
declare
  v_fn  regprocedure;
  v_def text;
  v_new text;
begin
  foreach v_fn in array array[
    'public.admin_wallet_totals()'::regprocedure,
    'public.admin_payout_totals(timestamptz)'::regprocedure,
    'public.admin_earned_since(timestamptz)'::regprocedure,
    'public.admin_escrow_totals(boolean)'::regprocedure,
    'public.admin_people_with_money(text, uuid[], boolean, integer, integer)'::regprocedure]
  loop
    v_def := pg_get_functiondef(v_fn);
    if position('is_money_blind' in v_def) > 0 then
      continue; -- already done (the migration ran before)
    end if;
    -- Each body starts with the same admins-only check; the Sales check goes straight after it.
    v_new := regexp_replace(v_def,
      E'(raise exception ''Admins only'' using errcode = ''42501'';\\n  end if;\\n)',
      E'\\1  if private.is_money_blind() then\n    raise exception ''Your staff role (Sales) does not include company money'' using errcode = ''42501'';\n  end if;\n');
    if v_new = v_def then
      raise exception '364: could not add the Sales check to %', v_fn;
    end if;
    execute v_new;
  end loop;
end $$;

-- ============================================================ 2. team performance: own row unless full admin ===

create or replace function public.admin_staff_performance(p_from timestamp with time zone, p_to timestamp with time zone)
 returns table(user_id uuid, staff_role text, tasks_done bigint, tasks_on_time bigint, tasks_open bigint, tasks_overdue bigint,
               notes bigint, ticket_replies bigint, reports_handled bigint, disputes_decided bigint, suspensions bigint,
               broadcasts bigint, customers_owned bigint, first_response_minutes numeric)
 language plpgsql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  -- A full admin sees everyone; so do callers with no signed-in person (the owner at a SQL prompt, the service key),
  -- who pass is_admin() only for those reasons. Every other staff role sees only its own row.
  v_all boolean := auth.uid() is null or coalesce(private.staff_role(auth.uid()), '') = 'admin';
begin
  if not private.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'Choose a valid date range'; end if;
  if p_to - p_from > interval '400 days' then raise exception 'At most 400 days at a time'; end if;

  return query
  select ur.user_id,
         coalesce(s.staff_role, 'admin'),
         (select count(*) from public.crm_tasks t where t.completed_by = ur.user_id and t.completed_at >= p_from and t.completed_at < p_to),
         (select count(*) from public.crm_tasks t where t.completed_by = ur.user_id and t.completed_at >= p_from and t.completed_at < p_to
                 and (t.due_at is null or t.completed_at <= t.due_at)),
         (select count(*) from public.crm_tasks t where t.owner_id = ur.user_id and t.status = 'open'),
         (select count(*) from public.crm_tasks t where t.owner_id = ur.user_id and t.status = 'open' and t.due_at < now()),
         (select count(*) from public.crm_notes n where n.author_id = ur.user_id and n.created_at >= p_from and n.created_at < p_to),
         (select count(*) from public.support_messages m where m.sender_id = ur.user_id and m.from_staff and m.created_at >= p_from and m.created_at < p_to),
         (select count(*) from public.reports r where r.handled_by = ur.user_id and r.handled_at >= p_from and r.handled_at < p_to),
         (select count(*) from public.dispute_decisions d where d.decided_by = ur.user_id and d.created_at >= p_from and d.created_at < p_to),
         (select count(*) from public.user_suspensions x where x.suspended_by = ur.user_id and x.suspended_at >= p_from and x.suspended_at < p_to),
         (select count(*) from public.crm_broadcasts b where b.sent_by = ur.user_id and b.sent_at >= p_from and b.sent_at < p_to),
         (select count(*) from public.crm_owners o where o.owner_id = ur.user_id),
         (select round(avg(extract(epoch from (fr.first_at - tk.created_at)) / 60.0)::numeric, 1)
            from public.support_tickets tk
            join lateral (
              select m.sender_id, m.created_at as first_at
                from public.support_messages m
               where m.ticket_id = tk.id and m.from_staff
               order by m.created_at limit 1
            ) fr on true
           where fr.sender_id = ur.user_id and tk.created_at >= p_from and tk.created_at < p_to)
    from public.user_roles ur
    left join public.admin_staff s on s.user_id = ur.user_id
   where ur.role = 'admin'
     and (v_all or ur.user_id = auth.uid());
end;
$function$;

-- ======================================================================= 3. team alerts read per person ===

create table if not exists public.admin_alert_reads (
  alert_id uuid not null references public.admin_alerts (id) on delete cascade,
  user_id  uuid not null default auth.uid() references auth.users (id) on delete cascade,
  read_at  timestamptz not null default now(),
  primary key (alert_id, user_id)
);
create index if not exists admin_alert_reads_user_idx on public.admin_alert_reads (user_id);

alter table public.admin_alert_reads enable row level security;

revoke all on public.admin_alert_reads from anon, authenticated;
grant select, insert, delete on public.admin_alert_reads to authenticated;

-- Each staff member reads and changes only their own read marks. Viewer may too: marking an alert read changes only
-- that person's own list, nothing anyone else sees.
drop policy if exists admin_alert_reads_own_read on public.admin_alert_reads;
create policy admin_alert_reads_own_read on public.admin_alert_reads
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_admin()));

drop policy if exists admin_alert_reads_own_insert on public.admin_alert_reads;
create policy admin_alert_reads_own_insert on public.admin_alert_reads
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_admin()));

drop policy if exists admin_alert_reads_own_delete on public.admin_alert_reads;
create policy admin_alert_reads_own_delete on public.admin_alert_reads
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_admin()));

-- Nobody marks an alert read for the whole team any more.
drop policy if exists admin_alerts_mark_read on public.admin_alerts;
revoke update on public.admin_alerts from authenticated;

-- Sales reads only kinds that carry no company money (was: none at all). An allow-list, so a new money kind
-- (money_mismatch, money_move_failed, digest, reconcile, ...) stays hidden from Sales by default. Keep the list in step
-- with SALES_ALERT_KINDS in the admin repo (src/lib/alerts-text.ts).
drop policy if exists sales_blind_admin_alerts on public.admin_alerts;
create policy sales_blind_admin_alerts on public.admin_alerts
  as restrictive for select to authenticated
  using (not (select private.is_money_blind())
         or kind = any (array['support', 'job_failed', 'outbox_stuck', 'ai_cap_reached', 'ai_provider_refused']));

-- The alerts as one staff member sees them: read_at is that person's own read time (null = unread for them).
-- security_invoker, so the row rules of admin_alerts (staff only, Sales without money kinds) still apply.
create or replace view public.admin_alerts_mine with (security_invoker = true) as
  select a.id, a.kind, a.title, a.body, a.data, a.created_at, r.read_at
    from public.admin_alerts a
    left join public.admin_alert_reads r on r.alert_id = a.id and r.user_id = (select auth.uid());

revoke all on public.admin_alerts_mine from anon, authenticated;
grant select on public.admin_alerts_mine to authenticated;

-- Carry the old team-wide reads over: an alert someone had marked read stays read for everyone who is staff now.
insert into public.admin_alert_reads (alert_id, user_id, read_at)
select a.id, ur.user_id, a.read_at
  from public.admin_alerts a
  cross join public.user_roles ur
 where a.read_at is not null and ur.role = 'admin'
on conflict do nothing;

-- ========================================================= 4. payouts waiting (read-only, no bank details) ===

create or replace function public.admin_payouts_waiting(p_limit integer default 50)
returns table (id uuid, task_id uuid, task_title text, worker_id uuid, worker_name text, amount_minor bigint,
               status text, since timestamptz)
language plpgsql
stable security definer
set search_path to ''
as $$
begin
  if private.is_admin() is not true then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  if private.is_money_blind() then
    raise exception 'Your staff role (Sales) does not include company money' using errcode = '42501';
  end if;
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

-- =================================================================== 5. admin_log_event: why Viewer may ===

comment on function public.admin_log_event(text, text, text) is
  'Writes a staff "event" row to admin_audit_log with actor = the caller (auth.uid()), so nobody can write a row in '
  'someone else''s name. Every staff role may call it, Viewer included, on purpose: Viewer''s CSV exports and opened '
  'contact details must be recorded too (migration 364, plan task 1.41 area T).';
