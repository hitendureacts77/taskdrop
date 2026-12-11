-- 386 -- Admin guards in the database, not only in the panel (holes H87, H88, H89, H90; 2.20 audit + 2.14 hunt,
-- 12 Dec 2026).
--
-- The admin panel signs staff in with their own Supabase session, and the database functions behind it can also
-- be called directly with that session. Four checks lived only in the panel:
--
--   H87  The authenticator code (aal2). Launch areas, CRM rules and the AI block switch asked for it in the panel
--        only; a stolen full-admin session without the code could call the functions directly. Now the
--        require_admin_mfa trigger (080) guards launch_areas and crm_rules too, and admin_set_ai_blocked asks for
--        it itself. (Staff role changes were already guarded: require_staff_permission asks for the code on
--        admin_staff, with your own alerts switch left code-free.)
--   H88  The audit trail. CRM notes, tags, segments, rules, launch areas and help-request changes were logged by
--        the panel after the change, best effort. Now a trigger logs them in the same transaction (audit_change;
--        for notes a lighter one that never copies the note's text). Both log only staff, service and operator
--        writes, so a person's own help request is not logged.
--   H89  A dispute decided by someone who is part of the job. A Finance or full admin login that is the task's
--        poster or worker could decide the dispute and pay itself. Now a decision row is refused when the staff
--        member deciding is the poster or a worker on that task.
--   H90  The broadcast limits (3 a minute, 20 an hour, no same message to the same people within 2 minutes) lived
--        only in the panel; a direct call could push to up to 5,000 people per call with no limit. Now the same
--        limits are checked when the broadcast row is written, which is in the same transaction as the send.
--
-- Add-only (create or replace, drop trigger if exists + create) and safe to run twice.

-- ------------------------------------------------------------------ H87: the authenticator code --

-- The same test for a function that writes no guarded table (admin_set_ai_blocked writes private.day_counts).
create or replace function private.assert_admin_mfa()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_claims   jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  v_required boolean;
begin
  if coalesce(v_claims ->> 'role', '') = 'service_role' or auth.uid() is null then
    return;
  end if;
  select s.value = 'true'::jsonb into v_required from public.settings s where s.key = 'admin_require_mfa';
  if coalesce(v_required, true) and coalesce(v_claims ->> 'aal', '') <> 'aal2' then
    raise exception 'Verify your authenticator code first (Security page in the admin panel)'
      using errcode = '42501';
  end if;
end;
$$;
revoke all on function private.assert_admin_mfa() from public, anon, authenticated;

drop trigger if exists require_admin_mfa on public.launch_areas;
create trigger require_admin_mfa
  before insert or update or delete on public.launch_areas
  for each row execute function private.require_admin_mfa();

drop trigger if exists require_admin_mfa on public.crm_rules;
create trigger require_admin_mfa
  before insert or update or delete on public.crm_rules
  for each row execute function private.require_admin_mfa();

-- The live body, plus the code check after the role check.
create or replace function public.admin_set_ai_blocked(p_user uuid, p_blocked boolean, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = 'public', 'private', 'pg_temp'
as $$
begin
  if not private.is_admin() or not private.staff_can(auth.uid(), 'admin') then
    raise exception 'Only a full admin can stop the AI for a person' using errcode = '42501';
  end if;
  perform private.assert_admin_mfa();
  if p_user is null or p_blocked is null then raise exception 'Say who, and stop or allow'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give a reason'; end if;
  if p_blocked and not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'No such person';
  end if;

  if p_blocked then
    insert into private.day_counts (name, day, key, n) values ('ai_blocked', private.ai_block_day(), p_user::text, 1)
    on conflict (name, day, key) do update set n = 1;
  else
    delete from private.day_counts where name = 'ai_blocked' and day = private.ai_block_day() and key = p_user::text;
  end if;

  perform public.admin_log_event(case when p_blocked then 'ai_user_blocked' else 'ai_user_allowed' end,
    'profiles:' || p_user::text, left('reason: ' || btrim(p_reason), 300));
  return jsonb_build_object('user_id', p_user, 'blocked', p_blocked, 'at', now());
end;
$$;

-- ------------------------------------------------------------------ H88: the audit trail --

-- Notes hold free text about a person, and account deletion erases them (108); the audit line keeps who, which
-- note, whose, and what kind of change, never the text itself.
create or replace function private.audit_crm_note()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_kind  text;
  v_row   public.crm_notes := coalesce(new, old);
  v_facts jsonb;
begin
  if v_actor is not null and coalesce(private.has_role(v_actor, 'admin'), false) then
    v_kind := 'admin';
  elsif coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role' then
    v_kind := 'service';
  elsif v_actor is null and session_user in ('postgres', 'supabase_admin') then
    v_kind := 'operator';
  else
    return coalesce(new, old);
  end if;
  v_facts := jsonb_build_object('user_id', v_row.user_id, 'author_id', v_row.author_id);
  if tg_op = 'UPDATE' then
    v_facts := v_facts || jsonb_build_object(
      'text_changed', new.body is distinct from old.body,
      'pinned', new.pinned, 'follow_up_at', new.follow_up_at, 'done_at', new.done_at);
  end if;
  insert into public.admin_audit_log (actor, actor_kind, action, target_table, target_id, before, after)
  values (v_actor, v_kind, tg_op || ' crm_notes', 'crm_notes', v_row.id::text,
          case when tg_op = 'INSERT' then null else v_facts end,
          case when tg_op = 'DELETE' then null else v_facts end);
  return coalesce(new, old);
end;
$$;
revoke all on function private.audit_crm_note() from public, anon, authenticated;

drop trigger if exists audit_crm_notes on public.crm_notes;
create trigger audit_crm_notes after insert or update or delete on public.crm_notes
  for each row execute function private.audit_crm_note();

drop trigger if exists audit_crm_user_tags on public.crm_user_tags;
create trigger audit_crm_user_tags after insert or delete on public.crm_user_tags
  for each row execute function private.audit_change();

drop trigger if exists audit_crm_tags on public.crm_tags;
create trigger audit_crm_tags after insert or update or delete on public.crm_tags
  for each row execute function private.audit_change();

drop trigger if exists audit_crm_segments on public.crm_segments;
create trigger audit_crm_segments after insert or update or delete on public.crm_segments
  for each row execute function private.audit_change();

drop trigger if exists audit_crm_rules on public.crm_rules;
create trigger audit_crm_rules after insert or update or delete on public.crm_rules
  for each row execute function private.audit_change();

drop trigger if exists audit_launch_areas on public.launch_areas;
create trigger audit_launch_areas after insert or update or delete on public.launch_areas
  for each row execute function private.audit_change();

drop trigger if exists audit_support_tickets on public.support_tickets;
create trigger audit_support_tickets after update on public.support_tickets
  for each row execute function private.audit_change();

-- ------------------------------------------------------------------ H89: no judging your own job --

create or replace function private.refuse_own_dispute()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null then
    return new;  -- service role or the operator (jobs, seeds)
  end if;
  if exists (select 1 from public.tasks t where t.id = new.task_id and t.poster_id = v_actor)
     or exists (select 1 from public.assignments a where a.task_id = new.task_id and a.worker_id = v_actor) then
    raise exception 'You are part of this job. Ask another member of staff to decide it.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.refuse_own_dispute() from public, anon, authenticated;

drop trigger if exists refuse_own_dispute on public.dispute_decisions;
create trigger refuse_own_dispute
  before insert on public.dispute_decisions
  for each row execute function private.refuse_own_dispute();

-- ------------------------------------------------------------------ H90: broadcast limits --

-- The panel's numbers (taskdrop-admin src/lib/action-limits.ts): 3 a minute, 20 an hour, and the same title and
-- text to the same people is refused for 2 minutes. Counted from the sent rows themselves, one sender at a time.
create or replace function private.limit_staff_broadcasts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_by    uuid;
begin
  if v_actor is null then
    return new;  -- service role or the operator
  end if;
  v_by := coalesce(new.sent_by, v_actor);
  perform pg_advisory_xact_lock(hashtextextended('crm_broadcast:' || v_by::text, 0));

  if exists (select 1 from public.crm_broadcasts b
              where b.sent_by = v_by and b.sent_at > now() - interval '2 minutes'
                and b.title is not distinct from new.title and b.body is not distinct from new.body
                and b.to_user is not distinct from new.to_user
                and (new.to_user is not null or b.criteria is not distinct from new.criteria)) then
    raise exception 'You sent this same message to the same people a moment ago, so it was not sent again. If you really mean to send it twice, wait two minutes.'
      using errcode = 'P0001';
  end if;
  if (select count(*) from public.crm_broadcasts b where b.sent_by = v_by and b.sent_at > now() - interval '1 minute') >= 3
     or (select count(*) from public.crm_broadcasts b where b.sent_by = v_by and b.sent_at > now() - interval '1 hour') >= 20 then
    raise exception 'Too many broadcasts in a short time. Please wait a little and try again.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function private.limit_staff_broadcasts() from public, anon, authenticated;

drop trigger if exists limit_staff_broadcasts on public.crm_broadcasts;
create trigger limit_staff_broadcasts
  before insert on public.crm_broadcasts
  for each row execute function private.limit_staff_broadcasts();

create index if not exists crm_broadcasts_sent_by_sent_at_idx on public.crm_broadcasts (sent_by, sent_at desc);
