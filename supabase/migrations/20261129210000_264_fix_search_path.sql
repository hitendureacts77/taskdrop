-- 264: give the last two functions without one a fixed search_path (debug round 9, B182).
--
-- The security advisor warned `function_search_path_mutable` for private.money_ledger_append_only (migration 195)
-- and private.chat_grace (migration 215). Neither is SECURITY DEFINER and neither body names a table or function
-- (one raises an error, the other returns an interval literal), so an empty search_path changes nothing they do.
-- Same pattern as migrations 003 and 073. Forward-only: nothing dropped or renamed.

alter function private.money_ledger_append_only() set search_path = '';
alter function private.chat_grace() set search_path = '';
