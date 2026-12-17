# ImageKit — finish the production account setup

**Who does this:** you (the owner). Claude cannot sign in — the login opens a Google
pop‑up / needs the account password, which Claude can't reach. Claude has **not** tried.

## What this is

The production photo account already exists (made 15 Nov, plan 5.5):

- **ImageKit ID:** `taskdropproduction`
- **Email:** `hitendure.acts@gmail.com` — the **dotted form** of your main inbox
  (ImageKit refused the `+prod` form on 15 Nov). It is the **same inbox** as
  hitendureacts@gmail.com, just written with a dot.
- **Processing region:** should be **Mumbai (India)**, the same as staging.

This is a **different account** from the staging one ("Hitendu", hitendureacts@gmail.com).
It still needs your sign‑in to (a) confirm its region, (b) turn on usage alerts, (c) turn on
2‑step, and (d) hand its production keys to the production secret stores.

## Steps (what you click)

1. Open **https://imagekit.io/dashboard** and **sign in to the `taskdropproduction`
   account** with **hitendure.acts@gmail.com** (and its password, or the Google button for
   that Gmail). Make sure the account name/ID shows **taskdropproduction**, not the staging
   "Hitendu" account.
2. **Confirm the region is Mumbai (India):** Settings → the media/processing region. (Plan
   open item 230 — the region was never written down; please confirm it reads Mumbai.)
3. **Turn on usage alerts** (plan 2.2): Settings → the usage / billing‑limit alerts → set a
   threshold and send alerts to **hitendureacts@gmail.com**.
4. **Turn on 2‑step verification** for the ImageKit login (plan 2.1c), under the account /
   security settings.
5. **Copy the production keys:** Developer / API keys → the **URL endpoint**, **Public key**
   and **Private key** for `taskdropproduction`.

## Where the production keys go (plan 6.1)

Put them **straight into the secret stores — never into the chat**:

- **`.env.all-secrets`** (the one secrets file), under an ImageKit‑production heading, as
  `NAME=value` lines. This keeps the one‑file rule.
- The **production** Vercel projects that use ImageKit — the staging keys live in the
  `taskdrop-admin` project as `IMAGEKIT_URL_ENDPOINT` and `IMAGEKIT_PRIVATE_KEY`, so the
  production values go in **`taskdrop-admin-production`** (and `taskdrop-production` if it is
  wired for ImageKit).
- The **Supabase production** function secrets, if the server functions sign ImageKit
  uploads there.

If you'd rather, paste the three values into the chat **only after** you've put them in
`.env.all-secrets` yourself — or simpler: once they're in the secrets file, tell Claude and
it will copy them into the matching production stores for you (it reads from the file, never
prints them).

## After it's done

Tell Claude ("ImageKit production is set up"). Claude will confirm production image uploads
work and record the Mumbai region in the plan (tasks 5.5 / open item 230).
