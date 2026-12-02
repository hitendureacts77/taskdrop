-- 283: WhatsApp sign-in asks "Is this you?" before anyone is signed in (plan S.6, security pass 2 Dec).
--
-- Why: with 281 the first message signed the starter in. Someone could start a sign-in on their own phone and talk
-- the owner of a number into sending their code ("I'm TaskDrop support, send this to verify"), and get that
-- person's account. Now the webhook only moves a row to 'confirming' and sends the sender two buttons; the tap on
-- "Yes, it's me" moves it to 'verified' (phone-auth then hands over the session as before), "No, block it" moves it
-- to 'refused'. A code sent by two different numbers is also 'refused', so someone who read a code off another
-- person's screen and sent it first gets nobody in.
--
-- 1. status may also be 'confirming' and 'refused' (the old three values keep their meaning).
-- 2. device: a short name for the device that started ("Chrome on Windows"), shown in the question. Not a check.
-- 3. confirm_message_id: Meta's id of the button tap, so a redelivered tap does nothing twice.
--
-- Adds only (the check constraint is widened, no value it accepted before is refused). Forward-only.

alter table public.whatsapp_signins drop constraint if exists whatsapp_signins_status_check;
alter table public.whatsapp_signins add constraint whatsapp_signins_status_check
  check (status in ('waiting', 'confirming', 'verified', 'used', 'refused'));

alter table public.whatsapp_signins add column if not exists device text
  check (device is null or char_length(device) <= 60);
alter table public.whatsapp_signins add column if not exists confirm_message_id text;

create index if not exists whatsapp_signins_confirm_message_idx on public.whatsapp_signins (confirm_message_id)
  where confirm_message_id is not null;

comment on column public.whatsapp_signins.device is
  'Short name of the device that started the sign-in, from its User-Agent (migration 283). Shown in the WhatsApp question; a hint, never a check.';
comment on column public.whatsapp_signins.confirm_message_id is
  'Meta message id of the Yes/No button tap (migration 283), so a redelivered tap is ignored.';
