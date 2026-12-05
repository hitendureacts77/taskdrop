-- Undo 328. Offers already withdrawn or declined stay removed (the workers were told); the decline records go with
-- the table. The kinds-to-groups function goes back to migration 322's body (the two new kinds are then always pushed).
drop trigger if exists tasks_tell_offers_not_picked on public.tasks;
drop function if exists private.tell_offers_not_picked();
drop trigger if exists bids_refuse_declined on public.bids;
drop function if exists private.bids_refuse_declined();
drop function if exists public.decline_offer(uuid);
drop function if exists public.withdraw_offer(uuid);
drop function if exists private.offer_removable(public.bids, public.tasks);
drop table if exists public.offer_declines;

create or replace function private.notification_push_group(p_kind text)
returns text
language sql
immutable
set search_path to 'pg_temp'
as $fn$
  select case
    when p_kind in ('quote', 'invite_accepted', 'invite_declined', 'invite_ended', 'invites_ended', 'invites_expired',
                    'invite_lost', 'hunt_find', 'hunt_ask', 'hunt_accepted', 'hunt_declined', 'hunt_closed') then 'offers'
    when p_kind in ('message', 'question') then 'messages'
    when p_kind in ('started', 'submitted', 'revision', 'cancelled', 'reopened', 'auto_completed', 'hire_dropped',
                    'repeat_posted', 'task_shared', 'promotion_started', 'promotion_live', 'promotion_paused',
                    'promotion_ended', 'admin_promo_stopped', 'due_reminder', 'review_reminder') then 'updates'
    when p_kind in ('feedback', 'referral') then 'tips'
    when p_kind = 'task_alert' then 'task_alerts'
    else null
  end;
$fn$;
revoke all on function private.notification_push_group(text) from public, anon, authenticated;
