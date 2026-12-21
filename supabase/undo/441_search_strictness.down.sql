-- Undo of migration 441 (search match strictness): back to the first default, unless staff chose another value since.
update public.settings
   set value = to_jsonb(0.80)
 where key = 'search_semantic_min'
   and value = to_jsonb(0.86);
