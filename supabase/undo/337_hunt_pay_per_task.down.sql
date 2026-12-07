-- Undo 337 (Hunts with pay per task). Run by a person, in this order.
--
-- 1. Pause Hunts again first, so no new find is accepted while the rest is undone: run private.shape_hunt,
--    public.hunt_send_find, public.start_promotion and private.promo_candidates from
--    migrations/20261207120000_333_around_task_logic.sql.
-- 2. Wait until no accepted find is unpaid (its payment would not open the find after step 3):
--      select t.id from public.tasks t where t.hunt_window is not null and t.status = 'LOCKED';
-- 3. Run this file.
-- 4. Run the earlier bodies of the functions 337 rewrote: public.lock_bid (5 arguments) from 227,
--    public.hunt_accept_find, public.hunt_finds_for_task and public.hunt_decline_find from 158,
--    public.request_revision from 310, private.user_working_task from 173.
-- 5. Then drop the helpers (they are used by the 337 bodies until step 4):
--      drop function if exists private.hunt_open_paid(uuid);
--      drop function if exists private.hunt_hire_ended(uuid);
--      drop function if exists private.hunt_chosen(public.hunt_finds);
--      alter table public.hunt_finds drop column if exists hold_id;

drop trigger if exists notifications_hunt_words on public.notifications;
drop function if exists private.hunt_notice_words();
drop trigger if exists tasks_zz_hunt_reopened on public.tasks;
drop function if exists private.hunt_reopened();
drop trigger if exists tasks_hunt_paid on public.tasks;
drop function if exists private.hunt_paid();
