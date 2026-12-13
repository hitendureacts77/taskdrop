-- 402 -- Lifting an age lock through "Let back in" is Admin or Support only (task 2.25, Claude Security finding F4).
--
-- Migration 350 made admin_clear_age_refusal and admin_fix_birth_date Admin/Support only, because the 18+ check is
-- a legal control. crm_unsuspend_user still needed only private.require_people_staff(), which lets Sales through,
-- and it never looked at why the account was suspended. So a Sales staff member could post the panel's
-- unsuspendUser action directly and lift the suspension the age check put on an account, with no birth-date record.
--
-- This migration keeps crm_unsuspend_user's signature and body (the live one: 087 plus the 124 guard) and adds one
-- check: when the open suspension is the age check's own (suspended_by is null and the reason starts
-- 'Under the minimum age', as in 350), the caller must pass private.require_age_staff().
--
-- Add-only (create or replace) and safe to run twice.

create or replace function public.crm_unsuspend_user(p_user uuid, p_note text default null)
returns public.user_suspensions
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $fn$
declare v_row public.user_suspensions;
begin
  perform private.require_people_staff();
  if not private.is_admin() then raise exception 'Admins only'; end if;
  if exists (
    select 1 from public.user_suspensions
     where user_id = p_user and lifted_at is null
       and suspended_by is null and reason like 'Under the minimum age%'
  ) then
    perform private.require_age_staff();
  end if;
  if exists (select 1 from public.profiles where id = p_user and deleted_at is not null) then
    raise exception 'That account is deleted, so it stays closed';
  end if;
  update public.user_suspensions
     set lifted_at = now(), lifted_by = auth.uid(), lift_note = nullif(left(btrim(coalesce(p_note, '')), 500), '')
   where user_id = p_user and lifted_at is null
  returning * into v_row;
  if not found then raise exception 'That person is not suspended'; end if;
  update auth.users set banned_until = null where id = p_user;
  perform private.notify(p_user, 'announcement', 'Your account is active again',
    'You can use TaskDrop as normal. Sign in again to continue.', null);
  return v_row;
end;
$fn$;
