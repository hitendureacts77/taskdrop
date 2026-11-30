-- 267 — an emergency is its own kind of task (owner, 30 Nov 2026).
--
-- The red Emergency button (first built as the "Now" button) posted its tasks
-- with flag 'urgent'. But 'urgent' is also what an ordinary task gets when its
-- poster picks "Right now" or Flash Drop, so ordinary tasks were drawn red
-- beside the real emergencies. The owner: "only the emergency task" may show
-- as an emergency.
--
-- This file only adds the value. The app's Emergency sheet posts with it, and
-- only tasks carrying it are drawn red. Nothing old changes: 'urgent' keeps
-- every meaning it had (the Flash Drop triggers, the urgent list), and an older
-- app that still posts 'urgent' from its Now sheet simply gets a normal urgent
-- task. (A new enum value cannot be used in the transaction that adds it, so
-- nothing else is done here.)

alter type public.task_flag add value if not exists 'emergency';
