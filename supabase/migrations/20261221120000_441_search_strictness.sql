-- 441: search asks for a closer match in meaning (plan task 1.42, item 7).
--   At 0.80 a nonsense search ("qzxwv nonsense") still brought up a dozen tasks. Only the untouched default is raised:
--   a value staff chose in the admin (Settings, "Smart search: match strictness") is left alone. Safe to run twice.
-- Undo: supabase/undo/441_search_strictness.down.sql

update public.settings
   set value = to_jsonb(0.86)
 where key = 'search_semantic_min'
   and value = to_jsonb(0.80);
