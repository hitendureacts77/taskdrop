-- 272: undo for the admin's bulk actions (full app review 30 Nov 2026, E6).
--
-- The admin can now dismiss several reports, or resolve several answered help requests, in one go. Both need a way
-- back, and there was none:
--   * admin_reopen_report          a DISMISSED report goes back to Open. (An acted-on report is not reopened: something
--                                  was done to a person or a post because of it.)
--   * admin_reopen_support_ticket  a RESOLVED help request goes back to where it was: "answered" when staff wrote last,
--                                  else "waiting", with the time of that last message so its place in the queue is the
--                                  same. The notification the person got on resolving is not taken back.
-- Both are for the people area (Admin, Support, Sales) and are written to the audit log. Only adds.

create or replace function public.admin_reopen_report(p_report uuid)
returns void
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare v_row public.reports;
begin
  perform private.require_people_staff();
  begin
    update public.reports
       set status = 'open', handled_by = null, handled_at = null, resolution = null
     where id = p_report and status = 'dismissed'
     returning * into v_row;
  exception when unique_violation then
    raise exception 'They have reported this again since, so the newer report is the open one';
  end;
  if v_row.id is null then raise exception 'That report is not dismissed'; end if;
  perform public.admin_log_event('report.reopened', v_row.target_id::text, format('%s report %s', v_row.target_type, p_report));
end;
$fn$;
revoke all on function public.admin_reopen_report(uuid) from public, anon;
grant execute on function public.admin_reopen_report(uuid) to authenticated;

create or replace function public.admin_reopen_support_ticket(p_ticket uuid)
returns void
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_status text;
  v_staff  boolean;
  v_at     timestamptz;
begin
  perform private.require_people_staff();
  select t.status into v_status from public.support_tickets t where t.id = p_ticket for update;
  if v_status is distinct from 'resolved' then raise exception 'That help request is not resolved'; end if;
  select m.from_staff, m.created_at into v_staff, v_at
    from public.support_messages m
   where m.ticket_id = p_ticket
   order by m.created_at desc, m.id desc
   limit 1;
  update public.support_tickets
     set status = case when coalesce(v_staff, false) then 'answered' else 'waiting' end,
         updated_at = coalesce(v_at, now())
   where id = p_ticket;
  perform public.admin_log_event('support.reopen', p_ticket::text, 'Put a resolved help request back');
end;
$fn$;
revoke all on function public.admin_reopen_support_ticket(uuid) from public, anon;
grant execute on function public.admin_reopen_support_ticket(uuid) to authenticated;
