-- Undo 315. Deploy the api and places-search functions from before this change first (the api falls back to a
-- plain profiles read when task_people is missing; places-search does not fall back).
drop function if exists public.take_places_search(uuid, integer, integer, boolean);
drop function if exists public.task_people(uuid[], boolean);
alter table private.api_rate set logged;
