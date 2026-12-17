-- Undo 415 (the public place label is the area only): the three helper functions go. Nothing reads them.
-- The labels are NOT put back: the part taken out of a task's label is in task_private.address, where its customer,
-- the person hired and staff read it.
begin;
drop function if exists private.backfill_area_labels();
drop function if exists private.public_area(text);
drop function if exists private.rough_place(text);
commit;
