# Live checklist: everything that is meant to update by itself

Made from the code on 10 Dec 2026 (launch day, Phase 4, lane 4), against `redesigned-2.0` at `515ebca4`. Each line says
what it is, where it lives, and how it was checked on staging (see the result table at the end of each part).
Plain words: this is the list of "things that must keep working without anyone pressing a button".

## 1. Realtime (Supabase Realtime, private broadcast only; no table is published)

The database publication holds only `realtime.messages` (the broadcast table). No data table is published, so
there is nothing a stranger could read through "postgres_changes"; access is by channel rules only.

| # | Channel / source | Who joins | Sent by (database) | Heard in code | Carries |
|---|---|---|---|---|---|
| R1 | `user:<uid>` private channel, event `ping` | the signed-in person, only their own (rule on `realtime.messages`) | `private.ping_new_notification` (mig 083), `private.ping_new_message` + `message_ping` (083, 279) | `apps/mobile/src/lib/live.ts` (one channel per person, retry with growing wait, `resync` on every rejoin) | `kind: notification` (id) or `kind: message` (task id + the row) |
| R2 | R1 listener: chat thread | open chat | R1 message pings | `data/api.ts` `subscribeToMessages` (catch-up by `listMessages after`, one fetch at a time) | new chat message, no duplicate, catch-up after a drop |
| R3 | R1 listener: bell and badges | every screen | R1 notification pings | `data/extras.ts` `subscribeToPings` -> `providers/SyncProvider.tsx` | new offer, task status change, money notices (they are all notifications) |
| R4 | R1 listener: inbox list | Messages tab | R1 message pings | `subscribeToChatPings` | unread chat counts |
| R5 | R1 listener: toast / pop-up | any screen | R1 notification pings | `subscribeToNotifications` (reads the notification once, shared) | win pop-up, in-app banner |
| R6 | `admin:live` private channel, event `event` | staff only (rule on `realtime.messages`) | `private.admin_live` and the `live_*` triggers (mig 091, 104: profile created, task posted, status, quote, payout, wallet) | `Taskdrop administrator/src/components/LiveProvider.tsx` (token from `/api/live/token`; money events dropped for roles that cannot see money) | dashboard live feed, "Needs you" counts |

Not realtime but meant to update by itself (timers in the app):

| # | What | How often | Where |
|---|---|---|---|
| T1 | Presence ("Active now") | write every 60 s while in front, at once on return; others read it with the active-workers lists | `components/PresenceBeat.tsx`, `touchPresence` |
| T2 | "Just posted", Home feeds, Explore, map pins | no push; re-read when a tab comes back into view, after any ping or write, never older than 30 s (`lib/freshness.ts`) | `data/api.ts`, `HomeLive`, `JobsMap.*` |
| T3 | App switches (`app-config`) | at start, every 5 min, on return to front | `lib/appConfig.ts` |
| T4 | Support ticket, Crew screen | every 15 s while visible | `screens/TicketScreen.tsx`, `CrewScreen.tsx` |
| T5 | Pay screens waiting for the money | every few seconds for at most about 2 minutes | `EscrowScreen.tsx`, `InvitesScreen.tsx` |
| T6 | WhatsApp sign-in check | every 2.5 s while the sign-in sheet is open | `lib/useSignInFlow.ts` |
| T7 | Admin clocks (age of items) | every 30 s, only visible tabs | `LiveFeed`, `NeedsYou`, `use-visible-interval` |

## 2. Push senders (Expo push)

| # | Sender | Trigger | Rule for "only the important" (task 1.38, mig 336) |
|---|---|---|---|
| P1 | Inngest `push-send` | outbox event `notification.created`, emitted by `private.push_notification` only when the person has a push token | `private.push_allowed` = `notification_important(kind)` and push group not `bell` and the person's switches; `push_job_load` also drops notices already read |
| P2 | Inngest `task-alerts-push` | event `task_alerts.ready` (new task near a worker, or the 08:00 batch after quiet hours) | same `push_job_load` checks per notification |
| P3 | Inngest `push-receipts` | hourly at :52 | asks Expo whether phones took the push; removes dead tokens |
| P4 | Inngest `push-notification` | retired (event name never sent); kept so old runs finish | n/a |
| P5 | Database direct call to Expo | only when `private.push_via_inngest()` is false (fallback path in `push_notification`) | same `push_allowed` |

Device checks (phone open / background / closed, tap opens the right screen, production app only hears production) cannot be done without the phone.

## 3. pg_cron jobs (19 scheduled, all through `private.run_cron_job`, which writes `private.job_runs`)

| Job | When (UTC) | Money | Notes |
|---|---|---|---|
| job-watchdog | 4-59/10 min | no | raises a `job_failed` alert when a job went stale |
| outbox-watchdog | 5-59/10 min | no | watches Inngest delivery |
| overdue-tasks | 1-59/10 min | no | |
| public-snapshots | 3-59/10 min | no | |
| task-reminders | 2-59/15 min | no | |
| auto-complete-due | 12-59/15 min | **yes** | money sweep: auto-approves work nobody reviewed |
| sms-pumping-watch | :08 :26 :38 :56 | no | |
| housekeeping | hourly :19 | no | prunes, among others, push tickets older than a day |
| settle-finished-campaigns | hourly :07 | **yes** | money sweep: ends and settles promotions |
| chat-purge | hourly :37 | no | |
| dispute-late-alert | hourly :20 | no | new in mig 382 (10 Dec) |
| crm-rules | every 3 h | no | |
| daily-digest, daily-digest-catchup | 03:30, 04:30 | no | once per India day |
| task-alerts-morning | 02:52 | no | quiet-hours task alerts |
| outbox-prune, outbox-prune-catchup | 22:49, 23:49 | no | |
| user-sync-repair, user-sync-repair-catchup | 21:40, 22:40 | no | |

Also registered but not scheduled: `settle-cleared-often` (gap 100 years, money), `selftest-ok`, `selftest-fail`.
Failure path: `run_cron_job` -> `report_job_failure` -> team alert `job_failed` (Admin Alerts) + outbox event `job.failed` -> Inngest `job-failure-report` -> Sentry.

## 4. Inngest functions (16, served at `/functions/v1/inngest`)

outbox-sweeper (every 15 min, also reads pg_cron health) | job-failure-report (event `job.failed`) | team-alert (events support.opened, dispute.opened, money.mismatch, money.move_failed) | nightly-reconcile (02:30 IST) | push-send | task-alerts-push | push-receipts (:52) | push-notification (retired) | account-files (event `user.deleted`) | media-purge (:41) | stray-imagekit-files (Sunday 03:30 IST) | safety-alarm (:23) | money-moves (:12 and event `money.move`) | money-payouts (every 6 h at :15 and event `money.payout`) | money-match (02:30 IST) | morning-brief-note (09:10 and 10:10 IST)

## 5. Webhooks (public, signature checked on the exact bytes first)

| # | Endpoint | From | Events acted on | Refusals |
|---|---|---|---|---|
| W1 | `/functions/v1/money-webhook` (current Plan B) | Razorpay + RazorpayX | payment.captured / order.paid (hold + fund), payment.authorized (invites), account.* (payee), transfer.failed / refund.failed (team alert), payout.* | bad signature -> 401 + Sentry security event; repeat event id -> `duplicate`, no change |
| W2 | `/functions/v1/razorpay-webhook` (older payment links) | Razorpay | payment_link.paid / failed | bad signature -> 401; settling twice changes nothing |
| W3 | `/functions/v1/whatsapp-webhook` | Meta WhatsApp | sign-in taps and replies, subscribe check | bad signature -> 401; unknown tap -> "expired" reply |
| W4 | Inngest serve endpoint | Inngest | signed by the Inngest signing key | unsigned -> refused by the SDK |

## 6. Messages the app sends to people

- Email: **none.** No code in the app, the functions or the admin sends email (no SMTP, no mail API). `generateLink` in `phone-auth` only makes a one-time token used inside the sign-in call; it is never mailed. Email sequences (task 4.10) are parked until month 2. The public `@taskdrop.in` addresses only receive (Cloudflare routing).
- WhatsApp sign-in message (code or tap): `phone-auth` and `lib/whatsapp.ts`, from the TaskDrop WhatsApp number, not an email.
- Push: section 2. In-app bell: every notification row.
- Admin team alerts: rows in Admin Alerts (and Sentry for failures); not mailed.

## 7. Staging results, 10 Dec 2026 (lane 4, Phase 4 items 1 to 7)

Run against staging (`wjxvingpfbfvkfqhrguj`, `https://taskdrop.in`) with the two test accounts. Phone not used.

| # | Check | Result | Proof |
|---|---|---|---|
| 1 | Realtime | Green for offers, chat, status, notifications; amber for "Just posted", presence, map | Two private channels as customer and worker: an offer reached the other side as a notification ping in 0.5 to 1.3 s, hiring and cancelling as pings to the worker, chat as a ping carrying the message row in 0.3 to 1.1 s. A headless browser on `taskdrop.in` showed a new chat message in 485 ms with no refresh. Joining another person's `user:<id>` channel or `admin:live` is refused (`CHANNEL_ERROR`). The publication holds only `realtime.messages`, no data table. "Just posted", the map and presence ("Active now") are not pushed: they are re-read when a screen comes back into view (never older than 30 s), and presence is written every 60 s. That is the design (section 1, T1 and T2), not a fault, but it is not "within a few seconds without a refresh" for a screen that stays open |
| 2 | Staying connected | Green | Network off for 12 s with two messages sent meanwhile: both shown 272 ms after the network came back, each exactly once. Stored token made to look nearly expired: one renewal, next chat message shown in 358 ms. Idle 60 s: one call (`touchPresence`), as `docs/API_CALLS.md` says. After reconnect: 8 calls in 30 s, then quiet. Not done: a 10 minute sleep of the tab and a phone lock |
| 3 | Push | Amber (database proof only) | 26 `notification.created` events since 26 Nov, all handed to Inngest (HTTP 200), only for people with a push token and only for kinds `push_allowed` passes (bell-only and non-important kinds never). Push tickets are deleted after a day, so none show. Phone checks not covered |
| 4 | Timers | Green | 19 jobs, none failed over 48 h except one "job startup timeout" for `sms-pumping-watch` at 06:38 (the database too busy to start it; the same happened on 5 Dec). `dispute-late-alert` ran once because migration 382 created it at 06:19 UTC on 10 Dec, so its first hourly run was 06:20; it is not stuck. Forced once each: `auto-complete-due`, `settle-finished-campaigns`, `dispute-late-alert`, all ok. Failure path forced with `selftest-fail`: run recorded as failed, Admin Alerts row `job_failed`, outbox `job.failed` accepted by Inngest, `job-failure-report` finished ok. The last hop (Sentry) could not be read: the Sentry token in the secrets file has no read right |
| 5 | Inngest | Green (usage not read) | The Inngest API shows functions syncing and finishing ok (money-moves, team-alert, outbox-sweeper, push-receipts, job-failure-report, media-purge, account-files, task-alerts-push, safety-alarm), none failed in the last hour. The month's use needs the owner's Inngest dashboard |
| 6 | Webhooks | Green | `money-webhook`: forged, missing and wrong-key signatures and a tampered body give 401; a signed paid event for an unknown order is `unknown`; the same event id again is `duplicate`; a signed `transfer.failed` raises a team alert; `refund.processed` is ignored (refunds are started by TaskDrop itself). Real Razorpay test `payment.captured` and `order.paid` events were applied on 9 Dec (`money_webhook_events`). `razorpay-webhook` and `whatsapp-webhook`: forged is 401, wrong verify token 403 |
| 7 | Emails | Green (none to check) | The app sends no email at all (section 6) |
