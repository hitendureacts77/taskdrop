-- Undo of migration 440 (the website's "Request TaskDrop in your area" form). Deletes the requests collected so far.
drop function if exists public.save_area_request(text, text);
drop table if exists public.area_requests;
