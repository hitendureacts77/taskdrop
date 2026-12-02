-- 278: chat messages may carry the sender's own id for them (B4, full app review 2026-11-30).
--
-- The app shows a message as "sending" the moment it is typed and may send it again after a dropped
-- connection ("failed - tap to retry"). Each message gets a random id on the phone (client_id); the
-- same message sent twice carries the same id, and this unique index makes the second insert fail, so a
-- retry can never post a message twice. The api answers that repeat with the row already saved.
--
-- Only adds: one nullable column, one index, one column grant. Old apps send no client_id; NULLs never
-- clash in a unique index, so their messages are untouched.

alter table public.messages add column if not exists client_id uuid;

comment on column public.messages.client_id is
  'The sender''s own id for this message, made on the phone; unique per sender, so a retried send is saved once (278).';

-- Per sender: one person cannot block another person's message by guessing its id.
create unique index if not exists messages_sender_client_id_key on public.messages (sender_id, client_id);

-- 073 grants inserts column by column; the new column joins task_id, sender_id and body.
grant insert (client_id) on public.messages to authenticated;
