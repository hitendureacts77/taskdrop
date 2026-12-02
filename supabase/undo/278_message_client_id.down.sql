-- Undo 278. The api (sendMessage with clientId) must be rolled back first, or every send with an id fails.
revoke insert (client_id) on public.messages from authenticated;
drop index if exists public.messages_sender_client_id_key;
alter table public.messages drop column if exists client_id;
