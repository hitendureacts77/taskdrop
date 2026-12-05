# WhatsApp sign-in: the person sends the message (plan S.6)

Owner pick, 2 Dec 2026: the free way. The person sends a message from their own WhatsApp; Meta tells our server which
number sent it. TaskDrop pays nothing (messages people send to a business are free; our one reply is a free service
reply, the first 1,000 a month). No SMS (owner, 3 Dec 2026): when phone sign-in is switched off, the number field and "Text me a code" are hidden; Google and username stay.

## What the person sees

1. Sign-in page: green **Continue with WhatsApp** button above the number field, "No code to type" under it, then
   "or", then today's number field and "Text me a code", Google, Username. Hidden while the switch is off.
2. WhatsApp opens (phone app, or WhatsApp Desktop/Web on a computer) in the TaskDrop chat with
   `Sign me in to TaskDrop: TD-7K3QX9MA` already typed. They tap send.
3. TaskDrop replies in WhatsApp: "You're signed in to TaskDrop. Go back to the app." (or, for an old or unknown
   code: "That sign-in code has expired. Go back to TaskDrop and tap Continue with WhatsApp again.").
4. The app, which was waiting, moves on by itself: a returning number is signed in ("Welcome back"); a new number gets
   today's birth-date step, then its account is made ("Number verified").

While waiting the app shows: "Send the message in WhatsApp", the message text, **Open WhatsApp again**, **Cancel**,
and "Waiting for your message…". After 10 minutes: "That took too long. Try again."

## Pieces

| Piece | Where |
|---|---|
| Table `public.whatsapp_signins` (RLS on, no policies, like `auth_codes`) | new migration |
| Switch `app_controls.signin_whatsapp`, default **false** | same migration; `get_app_controls` and `admin_set_app_control` redefined to include it |
| Actions `wa_start`, `wa_status`, `wa_finish` | `supabase/functions/phone-auth/index.ts` (old actions unchanged) |
| Webhook for Meta | new function `supabase/functions/whatsapp-webhook/` (`verify_jwt = false`) |
| Shared helpers (ref, message parsing, signature) | `supabase/functions/_shared/whatsapp.ts` + Deno tests |
| Secrets | `WHATSAPP_APP_SECRET`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_NUMBER`, `WHATSAPP_VERIFY_TOKEN` in `scripts/set-function-secrets.mjs` and `.env.example` (names only) |
| App | `AccessScreen.tsx`, `AuthProvider.tsx`, controls type, theme token for WhatsApp green |
| Admin | sign-in switches page gets a "WhatsApp" toggle (`../taskdrop-admin`) |

## Table

```
public.whatsapp_signins
  id           uuid primary key default gen_random_uuid()
  ref          text not null unique        -- 8 chars, alphabet without 0/O/1/I/L (about 40 bits)
  secret_hash  text not null               -- sha256 hex of the 32-byte poll secret; the secret lives only on the device
  status       text not null default 'waiting' check (status in ('waiting','verified','used'))
  phone        text                        -- 10 digits, set by the webhook
  wa_message_id text                       -- Meta's message id, so a redelivered webhook does nothing twice
  ip           text                        -- for the start limit
  created_at   timestamptz not null default now()
  expires_at   timestamptz not null        -- created_at + 10 minutes
  verified_at  timestamptz
```

Index on `(ip, created_at)`. Rows older than a day are pruned by the existing prune job (add it to the same pg_cron
prune that clears `auth_codes`, or a new `private.cron_jobs` entry following the 262 keep-time rule).

## Server actions (phone-auth, public endpoint)

- **`wa_start` {}**: refuse unless the `signin_whatsapp` switch is on (via `signInRefusal`, new kind `"whatsapp"`)
  and all five secrets are set (else 503 "WhatsApp sign-in isn't ready yet"). Limit: 10 starts per IP per hour,
  counted from the table. Make `ref` and a 32-byte `secret` with `crypto.getRandomValues`; store `sha256(secret)`.
  Answer `{ ref, secret, text, waLink, expiresAt }` where `text = "Sign me in to TaskDrop: TD-<ref>"` and
  `waLink = https://wa.me/<WHATSAPP_NUMBER>?text=<encoded text>`.
- **`wa_status` { ref, secret }**: row by ref; constant-time compare `sha256(secret)` with `secret_hash` (wrong or
  missing → 404 "Start again"). `waiting` and not expired → `{ status: 'waiting' }`. Expired → `{ status: 'expired' }`.
  `verified` → the account step, exactly as `verify` does it today for `email = p<phone>@phone.taskdrop.app`:
  - account exists: admin-account guard (`isAdminAccount`, refuse with `ADMIN_NO_SMS`), then flip `verified → used`
    in one conditional update (`... where id = $1 and status = 'verified' returning id`; no row → 409 "Start again"),
    mint the magic link, answer `{ ok: true, isNew: false, token_hash, email }`.
  - no account: answer `{ status: 'verified', needsAccount: true, phoneLast4 }`; nothing is used yet.
- **`wa_finish` { ref, secret }** (after the birth step): same secret check; row must be `verified`, not older than
  15 minutes after `verified_at`; signups switch (`signInRefusal(..., "signup")`); flip to `used` conditionally; then
  today's sign-up path (squatter removal, `createUser` with `email_confirm`, mint link) → `{ ok, isNew: true, token_hash, email }`.
- The phone number never appears in a response or a log (only `phoneLast4` for the screen).

## Webhook (whatsapp-webhook, public endpoint)

- `GET`: `hub.mode = subscribe` and `hub.verify_token` equals `WHATSAPP_VERIFY_TOKEN` (constant time) → return
  `hub.challenge` as plain text; else 403.
- `POST`: read the raw body; check `X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(WHATSAPP_APP_SECRET, raw body)` in
  constant time; bad or missing → 401 and a security event. Then always answer 200 fast (Meta retries anything else)
  and do the work in `background()`.
- For each `entry[].changes[].value.messages[]` with `type = "text"`: `from` must be `91` + a 10-digit number that
  `acceptsPhone` accepts, else ignore. Find `TD-([A-Z0-9]{8})` (case-insensitive) in `text.body`. Conditional update
  `set status = 'verified', phone, wa_message_id, verified_at = now() where ref = $1 and status = 'waiting' and
  expires_at > now()`. Matched → send the "signed in" reply. Not matched and the same `wa_message_id` is not already on a
  row → send the "expired" reply. No `TD-` in the text → no reply.
- Replies go to `POST https://graph.facebook.com/v23.0/<WHATSAPP_PHONE_NUMBER_ID>/messages` with the bearer token, via
  `outsideCall` (timeout). At most 5 replies per sender per hour (count in memory per instance is not enough: count
  rows with that phone in the last hour; skip the expired reply past the cap).
- Never log the sender number or the message text.

## Security notes

- The poll secret never leaves the device that started, so seeing someone's `ref` (screen, message) is not enough to
  take the session.
- A forged webhook is refused by the signature check; a guessed ref (40 bits, 10-minute life, 10 starts per IP hour)
  can only sign the guesser's own WhatsApp number into someone else's waiting screen, which gives them nothing.
- **"Is this you?" step (migration 283, security pass 2 Dec).** The first message no longer signs anyone in. The
  webhook moves the row to `confirming` and replies to the sender with the device that started ("Chrome on Windows",
  from its User-Agent: a hint, never a check), the start time in India, a warning that TaskDrop never asks anyone to
  send a code or tap Yes for someone else, and two buttons: **Yes, it's me** (row -> `verified`, then wa_status signs
  the waiting screen in as before) and **No, block it** (row -> `refused`, security event, "Blocked. Nobody was
  signed in."). Only the number that sent the code can answer, within the 10 minutes. This is the answer to the
  "send this code for me" scam (someone starts on their own phone and talks the owner of a number into sending their
  code). The buttons are free: they answer a message the person just sent.
- **One code, two numbers.** If a second, different number sends a code that is `confirming` or `verified`, the row
  becomes `refused` and nobody is signed in (someone read the code off another person's screen and sent it first).
  If the code was already `used`, the second sender is told to sign out if TaskDrop shows an account that isn't
  theirs. Both raise a security event.
- `refused` answers wa_status like an expired sign-in; `confirming` answers "waiting", so apps already out need no
  update (the new waiting-screen line "tap Yes, it's me" ships with the next app update).
- Admin accounts never get a session this way (same guard as SMS).
- `dev_otp_for_all` and `TEST_PHONES` do not apply here.

## Owner steps (nothing works until these are done)

1. business.facebook.com: make (or reuse) the TaskDrop business portfolio.
2. developers.facebook.com: Create app → Business → add the WhatsApp product.
3. Add a phone number that is not on WhatsApp yet (a spare SIM works), display name "TaskDrop", verify it with the
   code Meta sends. Meta reviews the display name.
4. Business settings → System users: make one, give it the app with `whatsapp_business_messaging` and
   `whatsapp_business_management`, and make a permanent token.
5. App → WhatsApp → Configuration → Webhook: callback
   `https://wjxvingpfbfvkfqhrguj.supabase.co/functions/v1/whatsapp-webhook`, a verify token you make up, subscribe to
   `messages`.
6. Save in `.env.all-secrets` (PROD_ section): `WHATSAPP_APP_SECRET` (App settings → Basic), `WHATSAPP_TOKEN`,
   `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_NUMBER` (digits only, with 91), `WHATSAPP_VERIFY_TOKEN`. Then tell Claude
   "done S.6 whatsapp": the secrets get synced and the switch turned on for staging.
