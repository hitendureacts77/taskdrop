# Google Cloud — verify your identity (due 19 Feb 2027)

**Who does this:** you (the owner). Claude cannot do it — it needs your sign-in and your
government ID. Claude has **not** submitted anything.

## What this is

Google now asks the person who owns a Google Cloud account to prove who they are. Until
you do, Google is **blocking two console pages** we still need (plan 2.2):

- the alert email on the Google budget (`taskdrop-monthly-100` / `taskdrop-production-monthly`), and
- changing the **Places API** daily cap.

**Deadline Google gave: 19 February 2027.** After that date an unverified account can lose
access, so do it well before.

This is **separate** from making the Google sign‑in screen say "TaskDrop" (that is brand
verification + a custom domain, plan **2.22(e) / 5.2**, deferred to production — not this task).

## Before you start — have these ready

- The Google account that owns the project: **hitendureacts@gmail.com**.
- Project name in the console: **Taskdrop**.
- Your **legal name**, spelled exactly as on your government photo ID.
- Your **address**, matching your Google Payments profile.
- A **government photo ID** to upload (passport / Aadhaar / driving licence / PAN — Google
  shows which it accepts for India).
- Your **phone** (Google may send a code).
- Decide **account type**: **Individual** (your personal account) unless TaskDrop is now a
  registered company — then **Organization** (that path asks for business documents / a
  D‑U‑N‑S number instead of your personal ID).

## Steps (what you click)

1. Open **https://console.cloud.google.com** and sign in as **hitendureacts@gmail.com**.
2. Pick the **Taskdrop** project (top project selector).
3. Find the **"Verify your identity"** prompt. It appears as a banner/notification in the
   console, and Google also emails a **"Verify now"** button to hitendureacts@gmail.com. If
   you can't see it, open the Payments profile at **https://payments.google.com → Settings**,
   where the same verification request is shown.
4. Click **Verify now / Get started**.
5. Choose the **account type** (Individual, as above).
6. **Confirm your legal name and address.** They must match your Payments profile exactly —
   fix either side if they differ.
7. **Upload the government photo ID** Google asks for, and complete any **phone code** or
   selfie step.
8. Click **Submit**. Google reviews it — usually a few business days — and emails
   hitendureacts@gmail.com when it's done.

## After Google confirms it

Tell Claude ("Google identity verification is done"). Claude will then finish the two
blocked console tasks (budget alert email + Places API daily cap, plan 2.2).

## Do not

- You do **not** need to pay anything for this.
- Do **not** paste any ID number or code into the chat. Claude never needs them.
