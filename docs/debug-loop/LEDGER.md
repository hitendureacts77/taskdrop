# The debug loop: bug ledger (plan task 2.19)

Every bug the debug loop has seen, in one place. Round reports: ROUND-4.md, ROUND-5.md. The plan is in `docs/DEBUGGING_PLAN.html`. Each round starts by reading this file and the last `ROUND-N.md`, and ends by updating both. New bugs take the next number (after round 4: **B141**, the Android explorer's findings). Security holes keep their H numbers in the Security section of `docs/ULTIMATE_PLAN.md`; an entry here links to them.

**Statuses:** New → Confirmed → Fixing → Fixed, not rechecked → Verified → Closed. Side doors: Reopened, Accepted, After launch, Cannot reproduce, Duplicate of B..
**Levels:** Critical, High (always fixed this round), Medium, Low (your "fix", "accept" or "after launch").
**Each new entry also says:** Repo (app or admin), Class (UI, Backend or Both), Current vs Expected, Proof (screenshot, clean console log, security rules for Backend), Rung reached on the dig-deeper ladder (1 quick try … 6 retro), Tries, and Fix path (A one whole fix, B one file rewritten; plan section 8). Read `BUG_PROMPT.md` before fixing.

## Rounds

| Round | Date | Pinned commits (app / admin) | Charter | New | Fixed + verified | Reopened | Open: C / H / M / L | Flaky tests | Settled? |
|---|---|---|---|---|---|---|---|---|---|
| 0 | 12 Nov 2026 | 122965a / n/a | setup: baseline `npm run check` green (102 + 103 tests) | | | | 0 / 1 / 5 / 8 | | No |
| 1 | 12 Nov 2026 | 122965a / n/a | A+B+C sweep of the 11 open bugs (code-only; staging recheck pending) | 0 | 0 (10 fixed, not rechecked) | 0 | 0 / 0 / 0 / 4 after merge | not run twice yet | No |
| 2 | 12 Nov 2026 | 09b8338 / n/a | code hunt: money and task life, access and data exposure, app logic | 22 (B43-B64: 2 High, 11 Medium, 9 Low) | 0 (fixes written, not rechecked) | 0 | B55 M, B63 L open for the owner | not run twice yet | No |
| 3 | 12 Nov 2026 | 07cdb1b / n/a | code hunt: alerts, jobs and webhooks; worker flow and search; screens round 2 had not read | 19 (B67-B85: 2 High, 9 Medium, 8 Low, B85 for the owner) | 0 (fixes written, not rechecked) | 0 | B85 needs the owner; B54/B55/B56 open from round 2 | not run twice yet | No |
| 4 | 13 Nov 2026 | e579a29 / db0161b (admin) | live web walk, backend collect + staging recheck of B30-B86, admin code review + partial live admin walk, sweep (checks, e2e); Android explorer to be added | 54 so far (B87-B140: 4 High, 23 Medium, 27 Low); Android from B141 | 0 yet (fixes in progress); 18 of the B30-B86 bugs rechecked and Verified on staging (some structure only) | 0 | counts after the fixes: to be filled in | none seen (e2e only partly run) | No |
| 5 | 14 Nov 2026 | 445995f / 253f18a (admin, after PR 51) | started, not finished: sweep x2 (green), backend collect, recheck of B87-B94, admin fixes reviewed and merged, guest walk on the website (1920, 390, 768 px); admin roles, golden path, forms, security part 2 and Android not run (see ROUND-5.md) | 11 (B142-B152: 1 High fixed, 1 Medium cannot reproduce, 9 Low) + 10 from the signed-in web walk (B153-B162: 4 Medium, 6 Low) | 6 verified (B87, B88, B90, B91, B92, B94); 14 fixed, not rechecked (admin PR 51) | 0 | no open High known (B95 applied 14 Nov, awaiting recheck); the rest in ROUND-5.md | e2e pending, no flaky seen in the sweep | No |
| 6 | 15 Nov 2026 | a76b9d8 / d8762b7 (admin) | fix round + charter J (money forms, 375 px) + charter K part 2 (backend advisors, logs); admin recheck of round 4 fixes (round 5 add-on) | 7 (B163-B169: 1 Medium, 6 Low; B162 closed) | 6 Verified live (B113, B119, B130, B156 web, B167, B168); 30 fixed in admin PR 52-54 and app PR 350-356, the rest not rechecked | B113 and B167 (both fixed again) | 0 / 0 / see ROUND-6 / see ROUND-6 | none (both sweeps green) | No |
| 8 | 16 to 17 Nov 2026 | 177573f / admin main | find only, nothing fixed: 7 code audits (S1 to S7) + 4 live signed-in walks (L1 website Hire, L2 website Earn, L3 Android phone, L4 admin); payments left out | 367 so far, not yet de-duplicated and without B numbers (0 Critical, 7 High, 90 Medium, 223 Low, 47 Info; L1, L2, L3 still running) | 0 | 0 | see ROUND-8.md | none | No |
| 9 | 29 Nov 2026 | 6ebb1954 / 35d5b5c (admin) | Pin, Collect, Sweep only, nothing fixed: Supabase staging logs (24 h) and advisors, sweep x2 (user check, test:contract; admin typecheck, lint, test, build); Sentry, test:db and e2e skipped | 5 (B180-B184) | 0 | 0 | 0 / 0 / 1 / 4 (new) | none | No |
| 10 | 5 Dec 2026 | 17656935 / n/a | task 1.32 row D: every task flow, both sides, on staging (Plan B, simulated provider); `e2e/flows132.spec.ts`, report `reports/flows-1-32.md` | 2 real bugs (blocked offer showed the generic refusal text; overdue tasks sent no notice to poster or worker) | 2 fixed in PR 911 (merged); overdue notice recheck on staging pending | 0 | 0 open known | none seen | No |
| 11 | 10 Dec 2026 | 515ebca4 (app, base) / 1995b8d (admin) | launch day lane 2: staging complete. Checks, CI browser + two-person tests, Android bundle scan, admin tests (e2e/v2), headless two-person walk of 31 screens (390 + 1440, light + dark, customer + worker + guest), admin role proof at the database | 2 (L2-1 Medium, L2-2 Medium) + 5 Low | L2-1 fixed (migration 376 applied on staging, deploy script fixed, planB b+c green) | 0 | 0 C / 0 H / 1 M (L2-2, needs Supabase Pro) / 5 L | map, Money tab, top-up specs flake when staging is saturated | No |
| 12 | 16 Dec 2026 | 61715d84 (app, after PR 1053) / n/a (admin PR 154) | debugging and security round, staging only: Sentry budget (1049), sign-in code hashes (1050), dropped connections and Low holes (1051), secret scan false alarms and the guest 401 flood (1052), website script rule (1053), admin lock-out (admin 154); phone log read | 0 new numbers (L2-5, H45, H48, H64, H65, H69, H70, B30, B32 recorded as closed) | 6 merged on staging; H48 not yet tried with a real phone sign-in | 0 | open and waiting for you: B18, B21, H55, H68 and the suspended-customer posts; in PR 1055, 1056, 1045, admin 152 | none seen | No |

## Round 1 results (12 Nov 2026, PR 336)

Status after the fixes, all "Fixed, not rechecked" until they are live on staging and checked there (S4). Fix path A for every one.

| Bug | Result |
|---|---|
| B34 High | Fixed, not rechecked. Distance reads narrow to a lat/lng box in SQL before the cap (`reads.ts` `nearBox`, guest functions in migration 162). Tests: 25 newer far tasks + 1 near |
| B35 | Fixed, not rechecked. Home uses the saved area (25 km) plus up to 10 remote listings |
| B33 | Fixed, not rechecked. `taskPageView(mode, kind)` in `lib/taskView.ts` |
| B36 | Fixed, not rechecked. Tab is "Closed" |
| B37 | Fixed, not rechecked. Triggers in migration 163 recompute totals on delete or change |
| B38 | Fixed, not rechecked. Migration 164 backfills older pins (idempotent) |
| B30, B32 | Fixed, not rechecked. Migration 166 and `listActiveWorkers` |
| B40 | Fixed, not rechecked. People list sorted nearest first |
| B41 | Fixed, not rechecked. Pending withdrawals show with "Waiting: payouts are paused for now". Caveat: found from the wallet title text ("Withdrawal request"), no status field |
| B21 | Needs the owner: nothing closes past-due OPEN tasks or releases unpaid locks (the `overdue-tasks` job only marks started jobs OVERDUE, and is off until the Inngest cutover). Owner decides the end status, the refund rule and the unpaid-lock timeout. Home now says "Date passed · not shown" instead of "Waiting for offers" |
| B18 | Recommended: accept (owner's answer needed) |
| B39 | Cause found: the 8 accounts all pre-date the age gate (13-27 Sep, gate is migration 082); a trigger blocks new sign-ups without a passed check, and the app's AgeGate asks on next open. Recommended: accept, or after launch |
| B42 | Waits for the owner's yes (reseed) |

Not a bug (checked 12 Nov): the Explore "Turn on location" sheet showed "Location is switched off on this device" on open because the phone's location really was off (`settings get secure location_mode` = 0). The sheet reads the live status, so the message is right.

## Round 2 results (12 Nov 2026, same PR 336)

Three hunters (money and task life, access and data exposure, app logic) read the code, and I checked their claims against the code and staging. 22 new bugs: B43-B52 (app, fixed in commit 2864173), B53-B64 (backend). Every fix is "Fixed, not rechecked" until PR 336 is merged and it is checked on staging.

| Bug | Level | What | Status |
|---|---|---|---|
| B43 | Medium | Home: a 400 ms timer ended "loading" before the data arrived, so slow networks showed "No services listed yet", and a mode switch drew old rows with the new card | Fixed, not rechecked |
| B44 | Medium | Failed loads looked empty on Home, Find work, Messages and Active job; now an error with retry | Fixed, not rechecked |
| B45 | Medium | Chat chose the other person's role from the Hire/Earn mode, not from the task | Fixed, not rechecked |
| B46 | Low | Chat: the first fetch could wipe a message that had just arrived; contact block stayed after work started | Fixed, not rechecked |
| B47 | Medium | Posting and hiring showed the held amount in whole rupees (Rs 50 task: Rs 52, server holds Rs 51.50) | Fixed, not rechecked |
| B48 | Low | Closing a task said "Could not close that task" when only the refresh failed | Fixed, not rechecked |
| B49 | Low | Messages: search showed "No messages yet", list did not refresh on return | Fixed, not rechecked |
| B50 | Low | Releasing payment added the worker's net to the poster's balance shown in the app | Fixed, not rechecked |
| B51 | Low | Unhandled rejections in the offer sheet and offer checks | Fixed, not rechecked |
| B52 | Low | "1 reviews", "Last seen 2 days ago" at 36 h, "Success 0%" with no stats, "Show 60 tasks" when capped, saved filters overwritten | Fixed, not rechecked |
| B53 | High | A worker can raise an offer's price just before the poster taps Hire and the wallet is charged the new price (`lock_bid` reads the price at call time) | Fixed, not rechecked: migration 167 (expected price) |
| B54 | High | Card-paid job whose worker walked off: the leftover card payment is never returned if the next hire is cheaper | Confirmed, needs the owner. A fix was written (migration 168, card money to the wallet at walk-off) but it contradicts test H53 in `hunt2_money.test.sql`, which keeps the card payment on the job on purpose, so it was taken out of this PR. Owner decides where the leftover goes: wallet at walk-off, or refunded at completion |
| B55 | Medium | Clearing settles a recomputed net, not the amount put into clearing (capped jobs, commission changes) | Confirmed, needs the owner (money design, waits for the lawyer's answer) |
| B56 | Medium | Staging is missing part of migration 066 (payments.wallet_credited_*; older `fund_task_from_payment`) | Confirmed, owner (same decision as B54) |
| B57 | Medium | Old `fund_task(task, payment)` still callable by any signed-in user | Fixed, not rechecked: migration 169 |
| B58 | Medium | Wallet says "full refund" with the full amount after a cancel with a fine; worker's fine never shows | Fixed, not rechecked: `reads.ts` |
| B59 | Medium-High | A user can make another user's private file readable by pointing their own avatar, message or proof at its storage path | Fixed, not rechecked: `writes.ts` + migration 171 |
| B60 | Medium | The hired worker reads the exact pin before work starts (and after a refund) | Fixed, not rechecked: migration 172/173 |
| B61 | Medium | Blocks and suspensions do not stop hiring (lock_bid, auto-hire, contact phone) | Fixed, not rechecked: migration 167 |
| B62 | Low-Medium | Trigger `trg_keep_destination_with_open_payout` is disabled on staging (drift) | Fixed, not rechecked: migration 169/170 |
| B63 | Low | Losing bidders see locked price / payment id; OPEN rows expose `preferred_worker_id` | Confirmed, after launch (needs column-grant change across the app) |
| B64 | Low | Signed-in `worker_proof_photos` skips the deleted/hidden/owner filters the guest version has | Fixed, not rechecked: migration 173 |

Found by the round-2 security review of these fixes (older code, not fixed yet):

| Bug | Level | What | Status |
|---|---|---|---|
| B65 | Medium | `cancel_task` pays the worker the 5% fine into their wallet even when the job was paid by card; for a card job the refund trigger returns early, so the fine is not taken out of the poster's refund (TaskDrop pays it) | Not a bug (checked 12 Nov): the card refund is worked out by `escrow_refund_due` as paid minus the logged fine, so TaskDrop does not pay the fine itself; proved on staging in a rolled-back transaction. A test now locks that in |
| B66 | Low | `private.blocked_between` can be executed by `anon` (tells anyone whether two accounts blocked each other) | Fixed, not rechecked: migration 174 revokes it from anon |

## Round 3 results (12 Nov 2026, same PR 336)

Hunters: alerts, jobs and webhooks (Opus); the worker flow and search (Opus); the screens round 2 had not read (Sonnet). B65 turned out not to be a bug and B66 is fixed (see above). New bugs from B67; every fix is "Fixed, not rechecked" until PR 336 is merged and it is checked on staging.

| Bug | Level | What | Status |
|---|---|---|---|
| B67 | Medium | A worker who walks off still gets credit (jobs done, earnings, streaks, regulars, top helpers) when someone else finishes the job: the counters ignore the assignment status | Fixed, not rechecked: migration 175 |
| B68 | Low | The helper map reads only the newest 500 service listings nationwide, so a nearby older listing can be missing (B34 pattern) | Fixed, not rechecked: `reads.ts` |
| B69 | Low | The username check says "Available" for reserved names (e.g. admin), then Save fails | Fixed, not rechecked: `reads.ts` |
| B70 | Medium | Find work reads the newest 200 open requests nationwide, then filters by distance on the phone (B34 pattern on this screen) | Fixed, not rechecked: `ExploreScreen.tsx` |
| B71 | High | Compare picks and highlights offers by the worker's name; with two same-named workers, the poster can hire and pay the wrong offer | Fixed, not rechecked: `CompareScreen.tsx` |
| B72 | High | A pasted +91 phone number is cut to a different 10-digit number, so the sign-in code goes to another person | Fixed, not rechecked: `lib/phone.ts` |
| B73 | Medium | Phone sign-in shows raw errors ("JSON Parse error") on a bad server reply | Fixed, not rechecked: `AuthProvider.tsx` |
| B74 | Medium | Sign-out never removes the device's push token, so the old account keeps getting alerts on a shared phone | Fixed, not rechecked: `AuthProvider.tsx`, `push.ts`, new api op `forgetPushToken` |
| B75 | Medium | The Light/Dark choice is not saved across app restarts | Fixed, not rechecked: `ThemeProvider.tsx` |
| B76 | Medium | Review form pre-ticks 5 stars and praise tags, so a 1-star review is posted with praise | Fixed, not rechecked: `ReviewScreen.tsx` |
| B77 | Medium | Dark-mode Earn text (`purpleDeep`) fails 4.5:1 contrast | Fixed, not rechecked: `theme.ts` |
| B78 | Low-Medium | Coral error text on white is 3.15:1 (needs `signalDeep`) at 14 sites | Fixed, not rechecked |
| B79 | Low | Username check can show a stale answer; masking turns the word "snap" into dots; Compare shows "1 hrs" and "0.0" ratings | Fixed, not rechecked |
| B80 | Medium-High | A paid promotion switches on only if the payer comes back to the same screen (webhook does not activate it) | Fixed, not rechecked: migration 177 + razorpay functions |
| B81 | Medium | Chat and status notifications go to a worker who already walked off | Fixed, not rechecked: migration 176 |
| B82 | Medium | Re-hiring a worker after others walked off prices the card link and settles clearing against the wrong worker | Fixed, not rechecked: migration 167 |
| B83 | Medium | A newly hired worker can read the previous worker's whole chat | Fixed, not rechecked: migration 176 |
| B84 | Low-Medium | A paid top-up whose credit failed once is never credited | Fixed, not rechecked: webhook + razorpay function |
| B85 | Low-Medium | An escrow refund is recorded as done when requested; a later `refund.failed` from Razorpay is never seen | Confirmed, needs the owner (Razorpay webhook subscription and a new status column) |

Questions for the owner (no bug claimed): after a revision the worker can mark the job done again without new proof (design?); reviews can be edited forever; a poster can ask for unlimited revisions with no timer; "five stars" streak counts hidden reviews; the withdraw screens promise "within 1 working day" while payouts are paused.

Not bugs: migrations 162-166 not on staging yet (they apply when PR 336 merges).

## Round 4 results (13 Nov 2026)

Details: `docs/debug-loop/ROUND-4.md`. Raw reports: `round-4/web.md`, `round-4/backend-collect.md`, `round-4/admin-live.md`, `round-4/admin.md`, `round-4/sweep.md`. 54 new entries so far: B87-B94 web, B95-B104 backend, B105-B119 admin (live walk), B120-B138 admin (code review), B139-B140 sweep gaps. Every entry below under "Round 4 findings" is "Confirmed" unless it says "New" (needs a live check first), and fix path A unless it says otherwise.

### Round 4 summary

- **Counts (B87-B140, 54 entries):** 4 High (B88, B95, B105, B106), 23 Medium, 27 Low. Entries that need the owner or a migration are marked "Owner:" or "Needs migration (owner's yes)".
- **Covered:** the web app as a guest and as a new sign-up (area, phone box, age gate, post flow, composer, sign-in code); the staging database and Edge Functions against the repo (migrations 162-177, deploy dates, advisors, 24 h of logs, table invariants); a staging recheck of the B30-B86 fixes; the whole admin code (role matrix, routes, 60+ server actions); the live admin walk up to "Audit log"; both repos' check, contract, audit and admin build runs.
- **NOT covered:** the live admin walk stopped when the browser's Google session switched to a non-admin account; the pages not walked are listed in `round-4/admin-live.md` (My security, Disputes, Reports queue, Alerts, Help requests, Copyright, Feedback board, Promotions, Customer hub, CRM pages, Business reports, Team performance, Devices, non-People exports). No per-role logins (Viewer, Finance, Support, Sales), so R4-X5, X10, X14 and the role matrix are code-only. The admin was seen at 767 px only, never 390 px or desktop width; the web explorer never reached a 1440 px window either. `npm run test:db` could not run (B140), so the money and access SQL tests are unverified this round. Only part of the e2e suite ran (B139). The Platform controls form was not saved (blocked by the session's permission check).
- Android explorer findings: to be added (B141 onward).
- **Stop test:** not met. New High found (S1 fails), nothing fixed yet (S2), 54 new (S3), most fixes unchecked on staging (S4), e2e partly run (S5, S6).

### Rechecks of B30-B86 on staging (read-only, 13 Nov)

| Bug | Round 4 status | Evidence |
|---|---|---|
| B30 | Verified | `top_earners_live` returns 0 deleted accounts in all three lists |
| B32 | Verified | `platform_highlights_live().openTasks` = 165 = an independent recount |
| B34 | Verified | `guest_open_posts_near` and `guest_helpers_near` take the box arguments; a Hyderabad box gives 10 rows each; anon and authenticated cannot run them |
| B37 | Verified | the two recompute triggers are enabled; the ledger check query returns 0 |
| B38 | Verified | 0 unrounded pins, 0 pinned tasks without a `task_private` row (457 pinned); side finding B96 |
| B53 | Verified | `lock_bid(uuid, payout_mode, bigint)` checks the expected price; the old 2-argument overload wraps it on purpose |
| B54, B55, B56, B85 | Still open (owner) | no database fix this round; `payments` has no `wallet_credited_*` columns |
| B57 | Verified | `fund_task(uuid, uuid)`: anon no, authenticated no |
| B59 | Verified (structure) | the 6 own-path triggers are enabled; not exercised with a write |
| B60 | Verified | policy `task_private_parties_read` uses `private.user_working_task`; `can_read_task_media` exists |
| B61 | Verified (source) | the blocked checks are in `auto_accept_bid`, `task_contact_phone`, `lock_bid`; `crm_suspend_user` touches bids |
| B62 | Verified | `trg_keep_destination_with_open_payout` is enabled |
| B64 | Verified | `worker_proof_photos(uuid)` filters deleted rows, authenticated only |
| B66 | Verified | `private.blocked_between`: anon no, authenticated yes |
| B67 | Verified (source) | stats functions rewritten over assignments; not compared against a walked-off sample |
| B80 | Verified (structure) | `payments.promotion_id` and `activate_promotion_from_payment(uuid)` exist, service role only; 0 promotions on staging, not exercised |
| B81, B83 | Verified (structure) | `task_live_worker`, new `on_message_inserted` / `on_task_changed`, policy `messages_select_participant` uses `can_read_task_message` |
| B82 | Verified (structure) | `auto_accept_bid` and `lock_bid` carry the migration 167 re-hire code; not exercised |
| B84 | Not checkable in SQL | webhook and razorpay function code only; the functions were deployed after HEAD |
| B21 | Grown | 87 OPEN tasks past due (58 on 10 Nov), 8 LOCKED over 2 days (2 on 10 Nov) |
| B35 (web) | Open, by design for guests | a guest still sees a Berlin listing under "Services near you"; the guest branch keeps "newest listings" |
| B72 (web) | Paste fixed, typing not | typing a +91 number one key at a time still changes the number: see B88 |

Other B-numbers from B30-B86 were not rechecked this round.

## Round 11 (10 Dec 2026, launch day lane 2)

**Pinned:** app `515ebca4` (CI `56081294` at the end), admin `1995b8d`. Staging only. Test logins `test_poster` and `test_worker` (headless Chromium, two separate browser contexts, never the shared browser pane).

**Walked (clean apart from the Low items below):** 31 screens (every address in `APP_PATHS`, the seven public pages and an unknown address) for customer and worker at 390 and 1440 wide, light and dark, plus 14 for a guest at 390 and 1440 (light). No screen showed an error word, blank page, sideways scroll or a signed-out bounce; no failed network call except the two Low items. Interactive extras at both widths: Filters sheet, notification settings, reload keeps the screen, offline then back (no raw error text, draft kept). The full task life (post, offers, pick, pay in test mode, chat, start, proof, approve, review, report, cancel at each stage, refunds, time-based moves) ran in the CI browser suite (`flows131`, `flows132`, `planB`, `money`) with two real accounts.

**Not covered here:** my Android phone (not plugged in), the Hunt, Big Day, auto-hire and invite posts (no browser test exists for them; only the API and unit tests), the walkthrough videos playing, bigger text, keyboard open, delete account (covered by `accounts.spec.ts` only), real Razorpay checkout.

### L2-1 · Migration 376 was never applied on staging, so a worker's "Get paid" and the poster's Pay button disagreed
- Level: Medium · Status: **Fixed** (applied on staging 10 Dec; deploy script fixed in this PR) · Repo: app · Class: Backend (deploy)
- Current: `scripts/deploy-migrations.mjs` applied only files newer than the newest history row, so 376 (merged after 381 and 382 were already applied) was skipped. `planB b+c` was red from 9 Dec because the poster saw "Waiting for … to add their UPI". Expected: a migration merged out of order is still applied. Test: `scripts/deploy-migrations.test.mjs`. Production applies every file on a fresh database, so it was never affected
- Proof: `planB b+c` passed in the e2e run on `c9af5e63` after the fix

### L2-2 · Staging database saturates when several test lanes run together
- Level: Medium · Status: **Local overlap mitigated 16 Dec 2026** (capacity unchanged) · Repo: app · Class: Backend (capacity)
- Current: with the browser suite, my walks and the admin tests running at once, the log shows "canceling statement due to statement timeout" and "cron job startup timeout"; one run of the browser suite had 20+ reds (map, Money tab, keepTask), the next, with less around it, passed 154. Admin pages timed out at 60 s. Expected: no timeouts. Cause is capacity, not code: the same ledger read takes 2 ms warm and 0.5 s cold
- Use the local staging slot for app tests and scripts/staging-run.mjs for admin and manual walks. This checks active CI at startup only. The staging snapshot showed 21 of 60 client connections, no lock waits and 975 scheduled jobs without failures in 24 hours. Concurrent capacity remains unproven.

### L2-3 · Low · Every page load shows two console lines in automated Chrome
- "requestStorageAccess: Permission denied" and a 403 from the Firebase App Check exchange (reCAPTCHA does not trust headless Chrome). The server is in monitor mode and nothing breaks. Check once in your own Chrome that real people get no 403. Accept.

### L2-4 · Low · A blocked reporting call to `csp.withgoogle.com` on /ideas and /refunds (Google sign-in script). Noise. Accept.

### L2-5 · Low · `admin_account_deletion_check` and `admin_live_counters` answer any staff role, Sales and Viewer included (they check "is admin" only). Read only: delete blockers and counters. Fix after launch or accept.

### L2-6 · Low · Admin test setup: the `e2e/v2` README does not say the run needs `API_GATEWAY_SECRET` in the environment (without it every page reads "Could not check your access"), and two runs at once cancel each other's minted sign-ins ("Email link is invalid"). Admin repo, docs only.

### L2-7 · Low · The two-person test failed once on `bbcaea8d` ("B's own state changed: tasks") while the browser suite had left tasks around and staging was timing out. Re-run at the newest commit is in the report.

### Admin staff roles, proved at the database (staging, rolled back)
For each of the five test staff (admin, finance, support, sales, viewer) every one of the 95 `admin_*` functions was called with that person's sign-in claims. Result: support, sales and viewer are refused `admin_cancel_task_with_refund`, `admin_resolve_dispute`, `admin_resolve_dispute_split`, `admin_mark_payout_sent`, `admin_mark_payout_failed`, `admin_plan_b_retry_move`, `admin_pause_promotion`, and the unmasked payout list; sales is also refused every money total and list; only a full admin passes `admin_set_money_paused`, `admin_set_staff`, `admin_set_app_control` (finance may switch top-ups and withdrawals only), `admin_delete_account`; viewer is refused every write. The old money-function gap is closed.

## Stop test (from the plan)

S1 two rounds with no new Critical or High · S2 none open · S3 last round found 2 or fewer new, and fewer than the round before · S4 every fix rechecked on staging · S5 no flaky test in the last two rounds · S6 golden path passes on web, Android and admin · S7 every open Medium and Low has your answer. Floor 3 rounds, ceiling 8, then a hot-spot review.

## Open

Carried over from the hunt (2.14) on 10 Nov 2026, before round 0. Each waits for your "fix" or "accept".

### B18 · Rare double push or double alert after a slow moment
- Level: Low · Status: Confirmed · Area: talk and alerts (charter F)
- Seen first: hunt round 2, 4 Nov · Recommended: accept

### B21 · Nothing ever expires
- Level: Low · Status: Confirmed · Area: money and a task's life (charter C)
- Open tasks stay open after their due time, and a locked task that is never paid stays locked (on staging, 21 open tasks past due and 2 unpaid locks over 2 days, 4 Nov)
- Seen first: hunt round 2, 4 Nov
- 10 Nov: grown to 58 open tasks past due (2 unpaid locks still); Home "Your published tasks" shows them as "WAITING FOR OFFERS" with an "overdue" tag
- 13 Nov round 4: grown again to 87 open tasks past due and 8 unpaid locks over 2 days (backend-collect.md section 2). Still needs the owner: end status, refund rule, lock timeout. Fix path: Owner (decision first)

### B30 · The "New talent" list shows deleted accounts
- Level: Low · Status: Confirmed · Area: the poster (charter A)
- 3 of 30 cards on staging, shown to guests and signed-in people
- Seen first: hunt round 2, 4 Nov

### B32 · The home counter "open tasks" counts posts nobody can see
- Level: Low · Status: Confirmed · Area: the poster (charter A)
- 59 shown, 38 live (4 Nov)
- Seen first: hunt round 2, 4 Nov

Found on 10 Nov 2026 in a sweep after loading the fake city (`supabase/seed/fake_world.sql`), before round 0. Full write-up with fixes and checks: `docs/debug-loop/BUGS-2026-11-10.html`.

### B33 · In Hire mode, someone's request opens as if it were their service
- Level: Medium · Status: Confirmed · Area: task page (charter A/B)
- "THEIR RATE", "Jobs completed: 3 requests posted", "Send <name> a task" on a request; Earn mode is right. `TaskDetailScreen.tsx` uses the Hire/Earn mode (line 132), not the task's kind
- Seen first: 10 Nov sweep

### B34 · A distance search keeps the newest 20 first, then filters by distance
- Level: High · Status: Fixed in round 1 (PR 336) for search, map and helpers; the last "newest first, then distance" read (`recommendedTasks`) fixed in PR 350 (15 Nov, round 6), not rechecked · Area: search and maps (charter B)
- `api/reads.ts` `searchTasks` limits in SQL, then filters by km, so nearby tasks drop out once there is volume; same pattern in `tasksNear` (200), `workersNear` (300), `recommendedTasks` (60)
- Seen first: 10 Nov sweep

### B35 · Home "Services near you" is the newest 20 worldwide
- Level: Medium · Status: Confirmed · Area: the poster (charter A)
- A Berlin listing shows to a Hyderabad user; `HomeScreen.tsx` sends no `near` outside a search. Fix after B34
- Seen first: 10 Nov sweep

### B36 · My Work "Done 3" while Completed is 0
- Level: Low · Status: Confirmed · Area: the worker (charter D)
- The Done tab counts offers that were not picked
- Seen first: 10 Nov sweep

### B37 · Rating totals are not recalculated when a review is removed
- Level: Medium · Status: Confirmed · Area: trust and reviews
- Profile says "★ 5.0 · 1 review", list is empty (0 review rows). Set only by `submit_review` (008). 1 profile out of step on 10 Nov
- Check: `select count(*) from profiles p where worker_rating_count <> (select count(*) from reviews r where r.subject_id = p.id and r.about_role = 'worker')` → 0
- Seen first: 10 Nov sweep

### B38 · 13 older tasks still publish their exact pin
- Level: Medium · Status: Confirmed · Area: privacy
- 4-decimal public lat/lng and no `task_private` row (13 Sep – 31 Oct; 5 still open or locked); written with triggers off so the 074 rounding never ran. Backfill needs the owner's OK
- Seen first: 10 Nov sweep

### B39 · 8 live accounts onboarded without a passed age check
- Level: Low · Status: Confirmed · Area: legal (18+)
- 27 onboarded profiles with no passed `age_checks`; 8 not deleted, newest 26 Oct
- Seen first: 10 Nov sweep

### B40 · People map list order disagrees with the "nearest person" card
- Level: Low · Status: Confirmed · Area: maps
- Card sorts by km (`NearMap.tsx` 734), list keeps active-first. Owner to choose
- Seen first: 10 Nov sweep

### B41 · A withdrawal "requested" since 5 Oct, hidden from the Withdrawals list, no explanation
- Level: Low · Status: Confirmed · Area: money (copy)
- Payouts are paused on purpose; the screen should say so and list the pending request
- Seen first: 10 Nov sweep

### B42 · Seed account 9990000003 is named with a security-test string
- Level: Low · Status: Confirmed · Area: test data
- Renders as plain text (no injection); `npm run seed:reset` fixes it (asks first)
- Seen first: 10 Nov sweep

## Round 4 findings (13 Nov 2026)

Found in round 4. Sources: `round-4/web.md` (B87-B94), `round-4/backend-collect.md` section 4 (B95-B104), `round-4/admin-live.md` (B105-B119), `round-4/admin.md` (B120-B138), `round-4/sweep.md` (B139-B140). "R4-..." is the id used in that report. Fix path A unless stated. Android findings follow from B141 (not added yet).

### Web explorer (taskdrop.in, staging)

### B87 · A guest's chosen area on Hire Home is forgotten after a reload
- Level: Medium · Status: Verified on staging (14 Nov, round 5; web at 1920 px) · Area: the poster, guest mode (charter A) · Repo: app · Class: UI · Fix path: A
- Current: guest picks an area, header shows it, a reload brings back "Set your location"; the saved guest area is never read by Home, while maps use it, so Home and Explore disagree. Expected: Home reads and writes the same guest area as `useMyArea`. The post flow's "Where" step also does not pre-fill it
- File: `apps/mobile/src/components/HomeSections.tsx` `choosePlace` (about line 163, `if (!userId) return;`, no storage write) and `loadTop`. Proof: header zoom after reload; local storage key `taskdrop.guest.area.v1` holds an older value; no console errors
- Seen first: 13 Nov round 4 (R4-W1)

### B88 · Typing "+91" plus a number key by key still gives a different valid number (B72 not fully fixed)
- Level: High · Status: Verified on staging (14 Nov, round 5; web at 1920 px) · Area: sign-in (charter A) · Repo: app · Class: UI · Fix path: A
- Current: typing +91 and ten digits one key at a time leaves the box on a different 10-digit number with a green tick, so the code goes to another person. Pasting the whole string is fixed. Expected: a typed country code is stripped too, or an eleventh digit is refused with a "drop the +91" hint
- File: `apps/mobile/src/lib/phone.ts` `normalizeMobileInput`: typed one key at a time the value is already capped at 10 digits, so the 12-digit "91..." rule never runs. Proof: zoom of the field with the tick. Reopens the typing half of B72
- Seen first: 13 Nov round 4 (R4-W2)

### B89 · The age gate can be passed by trying again with an older birth date
- Level: Low · Status: Confirmed · Area: legal 18+ (charter A) · Repo: app · Class: Both · Fix path: Owner: decision first, then A
- Current: a 17-year-old is turned away, then the same number with an older date gets a code and an account; nothing remembers the refusal. Expected (suggestion): remember it on the device and for the number for some days, or at least for the session
- Seen first: 13 Nov round 4 (R4-W3)

### B90 · The post flow accepts a price of nearly 10,00,00,00,000 rupees
- Level: Medium · Status: Verified on staging (14 Nov, round 5; web at 1920 px) · Area: the poster, money (charter A/C) · Repo: app · Class: Both · Fix path: A
- Current: minus sign and decimals are dropped, but the budget becomes about Rs 9,99,99,99,999 with "Any amount works", Continue enabled, a fee of about Rs 3 crore on Review and an auto-hire line with the same amount. `createTaskSchema.benchmarkMinor` has no upper bound. Expected: a sane maximum on the client and on the server, with a hint above it
- File: `packages/schemas/src/index.ts`. Related: the admin walk saw a Rs 9,99,99,999 job posted from the Android app the same day (seen in `round-4/admin-live.md`)
- Seen first: 13 Nov round 4 (R4-W4)

### B91 · An "At a place" task can be posted with no place set
- Level: Medium · Status: Verified on staging (14 Nov, round 5; web at 1920 px) · Area: the poster (charter A) · Repo: app · Class: UI · Fix path: A
- Current: at the Place step, "At a place" with "Set where the job is" left empty continues; Review says "Location not set" and "Post my request" works. Expected: an in-person task needs at least an area (default to the saved area), otherwise it never shows on a distance search or map
- Seen first: 13 Nov round 4 (R4-W5)

### B92 · The composer counter shows 1687/1500 and Next stays enabled
- Level: Low · Status: Verified on staging (14 Nov, round 5; web at 1920 px) · Area: the poster (charter A) · Repo: app · Class: UI · Fix path: A
- Current: text over 1500 characters (reached by script; a voice transcript or idea chip could do it) shows the counter in the normal colour, Next enabled, and the AI writes from the full text. Expected: counter red and Next disabled over the limit, or the text cut at 1500
- Seen first: 13 Nov round 4 (R4-W6)

### B93 · A wrong sign-in code gives no message
- Level: Medium · Status: Withdrawn (the page does show "That code is not right"; the silence came from the test tool) · Area: sign-in (charter A) · Repo: app · Class: UI · Fix path: A
- Current: after a wrong 6-digit code the page freezes a few seconds, then the boxes are empty again with no "That code is wrong" and no tries-left count. Expected: a plain error under the boxes, focus back on the first box
- Seen first: 13 Nov round 4 (R4-W7)

### B94 · The sign-in hero says "Get help nearby. Or earn nearby."
- Level: Low · Status: Verified on staging (14 Nov, round 5; web at 1920 px) · Area: copy (charter A) · Repo: app · Class: UI · Fix path: A
- Current: the headline suggests local-only, against the rule that tasks are local AND remote (the card does show a remote example). Expected: wording that covers both
- Seen first: 13 Nov round 4 (R4-W8)

### Backend collect and staging recheck

### B95 · Migration 152 (abuse caps H43/H44/H47) is not applied on staging
- Level: High · Status: Fixed 14 Nov 2026 (round 5): migration 152 applied to staging with the owner's yes as `152_abuse_caps`; `supabase/tests/abuse_caps.test.sql` passed on staging inside a rolled-back transaction (no leftovers); not yet rechecked through the app (charter K item 5) · Area: abuse limits, security (H43/H44/H47) · Repo: app (`supabase/migrations/20261105150000_152_abuse_caps.sql`) · Class: Backend · Fix path: Needs migration (owner's yes): apply the existing file, do not rewrite it
- Current: staging has no `is_new_account`, `limit_daily_posts` or `limit_daily_feedback`, no `post_cap_day`, `ad_click_viewer_promo_day` or `media_uploads_day` settings, and `record_ad_click` has the old body. So the ad-click, ad-impression, media upload, daily post and feedback caps are not live. Expected: applied (it sorts between 151 and 153 and was skipped)
- Seen first: 13 Nov round 4 (backend-collect N1)

### B96 · 12 `task_private` rows belong to tasks that no longer exist
- Level: Low · Status: Confirmed · Area: privacy, data · Repo: app · Class: Backend · Fix path: Owner: a data cleanup (deleting rows) needs the owner's yes
- Current: 12 orphan rows keep the exact pin and address of deleted tasks, all from 4 Oct 15:28 UTC. The foreign key is ON DELETE CASCADE but DEFERRABLE INITIALLY DEFERRED (migration 074). Expected: no orphans; find out why the cascade missed them
- Seen first: 13 Nov round 4 (backend-collect N2, found while verifying B38)

### B97 · Inngest jobs fail with "JWT issued at future" one to five times an hour
- Level: Medium · Status: Confirmed, still about 35 a day on 14 Nov (round 5) · Area: background jobs (charter F) · Repo: app · Class: Backend · Fix path: A
- Current: about 40 errors in 24 h across 8 steps (outbox pending, settle cleared earnings, outbox watchdog, media expire, auto-complete, a settings read), one message. Retries hide it, but each failed step is a delayed push or sweep. Expected: tolerate the clock skew (small `iat` margin or a re-issue) instead of relying on retry
- File: `supabase/functions/inngest/jobs.ts` `call()` and the `db` client in `index.ts`
- Seen first: 13 Nov round 4 (backend-collect N3)

### B98 · `submitProof` takes a 5000-character summary and 30 files, the table allows 2000 and 10
- Level: Low · Status: Fixed in PR 340 (13 Nov); not rechecked (needs a signed-in worker mid-task) · Area: worker flow (charter D) · Repo: app · Class: Backend · Fix path: A
- Current: a direct API call over the limits returns a raw constraint error (log: `task_proofs_summary_check` violated 12 Nov). The app itself caps at 2000 and 10. Expected: the same limits in the API's input check, with a plain message
- File: `supabase/functions/api/writes.ts` lines 438-460
- Seen first: 13 Nov round 4 (backend-collect N4)

### B99 · `app-download` answers 503, so the download page and QR cannot find the newest Android build
- Level: Medium · Status: Confirmed · Area: app delivery · Repo: app · Class: Both · Fix path: Owner: the owner adds the `EXPO_BUILDS_TOKEN` function secret (never printed or put in code); no code change needed
- Current: 2 x 503 "token is not set" on 12 Nov 20:18 UTC, from phones (function v17). Expected: the page finds the newest build
- File: `supabase/functions/app-download/index.ts`
- Seen first: 13 Nov round 4 (backend-collect N5)

### B100 · `places-search` answers 401 to signed-out callers
- Level: Medium · Status: Confirmed on the web (14 Nov, round 5): the browser then asks a third-party map service with the typed text and the GPS point (see B145); Android guest not checked · Area: guest mode, location · Repo: app · Class: UI/Backend · Fix path: A
- Current: 20 x 401 in 24 h (15 within 2 minutes from a browser, 5 from the Android app) with no user role on the request; verify_jwt is on and guest mode has no session, so location search for guests may fail. Expected: guests can search for a place, or the app hides it with a plain message
- File: `apps/mobile/src/lib/location.ts` lines 267-340, `supabase/config.toml` for places-search
- Seen first: 13 Nov round 4 (backend-collect N6)

### B101 · The nightly reconcile reports 14-19 "high" mismatches every night, all on fake-city seed tasks
- Level: Low · Status: Confirmed · Area: test data, money checks · Repo: app · Class: Backend (test data) · Fix path: Owner: fixing the seed means a reseed, which asks first
- Current: 50 findings in 4 nights, all `finished_without_commission` on seed tasks (fa4e0002-*), no real task. The noise can hide a real mismatch. Expected: seed tasks carry commission lines, or are skipped by the check
- File: `supabase/seed/fake_world.sql`
- Seen first: 13 Nov round 4 (backend-collect N7)

### B102 · One payout "processing" for 38 days and 6 "requested" for over 7 days
- Level: Low · Status: Confirmed · Area: money (B41 area) · Repo: app · Class: Backend · Fix path: Owner: payouts are paused on purpose; the owner decides what happens to the old ones
- Seen first: 13 Nov round 4 (backend-collect N8, counts only)

### B103 · 23 DISPUTED tasks are older than 3 days and nothing shows who resolves them
- Level: Low · Status: Confirmed · Area: money, admin queue (seed data) · Repo: app · Class: Backend (seed) · Fix path: A for the admin queue wording, Owner for the seed
- Seen first: 13 Nov round 4 (backend-collect N9, count only; admin shows 23 disputes in "needs you")

### B104 · `payments.promotion_id` has no index on its foreign key
- Level: Low · Status: Confirmed · Area: performance · Repo: app · Class: Backend · Fix path: Needs migration (owner's yes), only if the owner asks
- Evidence: performance advisor `unindexed_foreign_keys` (`payments_promotion_id_fkey`, new in migration 177)
- Seen first: 13 Nov round 4 (backend-collect N10)

### Admin panel, live walk (admin.taskdrop.in, staging, 767 px wide)

### B105 · The admin jobs list paging skips 280 of 748 jobs and repeats others
- Level: High · Status: Verified (14 Nov, round 5, live staging admin) · Area: admin, jobs list · Repo: admin · Class: Backend · Fix path: A
- Current: 25 pages show 748 rows but only 468 distinct jobs; page 2 repeats 19 of page 1's 30. 280 jobs cannot be reached by paging. The People list is fine (198 seen, 198 unique). Expected: each job exactly once
- Cause: ordered by "last change" only; the fake seed wrote hundreds of jobs with one timestamp, so `range()` over a non-unique key is unstable. Add `id` as a tie-breaker. File: the jobs query behind `app/tasks/page.tsx`
- Seen first: 13 Nov round 4 (R4-L1)

### B106 · The Pay screen's QR and copy button use a different UPI id than the one the withdrawal went to
- Level: High · Status: Verified (14 Nov, round 5, live staging admin) · Area: admin payouts (charter C/E) · Repo: admin · Class: Both · Fix path: A
- Current: on one seed worker's Rs 600 payout, step 1 (QR, "UPI", Copy) shows one id while the Details box says "Sent to" another; no warning that they differ. With real money, a worker who changes UPI after asking (or whoever took the account over) is paid to the new id. Also: "Paid: By RazorpayX" on a manual, unpaid withdrawal. Expected: pay the destination saved on the withdrawal (or say clearly the id changed and ask which to use); "Not paid yet" / "By hand"
- Seen first: 13 Nov round 4 (R4-L2)

### B107 · People page and CSV: Phone is empty and the phone number sits unmasked inside "Email"
- Level: Medium · Status: Confirmed · Area: admin people, privacy (H33) · Repo: admin · Class: Both · Fix path: A
- Current: for all 170 phone sign-ups the Phone field is "-" and Email shows the internal sign-in address built from the phone number. In the CSV the Phone column is empty for all 198 rows and the Email column carries the full number for 170 (120 of them fake). 19 deleted accounts are in the "Everyone" export. Expected: Phone shows the phone (masked in list and CSV unless revealed), Email a real email or "-"; deleted accounts left out unless the Deleted filter is chosen
- Seen first: 13 Nov round 4 (R4-L3)

### B108 · Audit gaps: person Audit tab empty, "opened a person page" has no target, tag changes not logged
- Level: Medium · Status: Confirmed · Area: admin audit (H77-H80 area) · Repo: admin · Class: Backend · Fix path: A; may need migration (owner's yes) if the log rows come from a database trigger
- Current: the person's Audit tab says "Nothing recorded" although the global log has suspension rows for that person; the 6 "Opened a person page with phone and email showing" rows have no before/after and never say whose contact was seen; adding and removing a tag wrote no audit line; suspension rows do not name the person. Expected: every staff action names its target and shows on that person's Audit tab; tag changes are logged (SECURITY_ROLES lists tags)
- Seen first: 13 Nov round 4 (R4-L4)

### B109 · Payouts: "Settled" says 10 paid for Rs 12,650 in 30 days, the Paid tab says 0
- Level: Medium · Status: Verified (14 Nov, round 5, live staging admin) · Area: admin payouts · Repo: admin · Class: Both · Fix path: A
- Current: "Last 30 days, paid in total Rs 12,650.00 (10)" beside tabs "All 25 · Paid 0 · Came back 0 · Cancelled 25"; the Paid tab says nothing in the last 30 days; the dashboard repeats Rs 12,650 / 10. Expected: the summary and the tab counts use the same window
- Seen first: 13 Nov round 4 (R4-L5)

### B110 · "Ready to withdraw" includes earnings still clearing
- Level: Medium · Status: Verified (14 Nov, round 5, live staging admin) · Area: admin payouts, money position · Repo: admin · Class: UI · Fix path: A
- Current: "Ready to withdraw Rs 1,58,146.00 (earnings people can still ask for)", which is ready Rs 1,43,301 + clearing Rs 9,945 + on the way Rs 4,900. Clearing money cannot be asked for and money on the way was already asked for. Expected: Rs 1,43,301, or relabel the sum
- Seen first: 13 Nov round 4 (R4-L6)

### B111 · A cancelled job's timeline says "Approved, money released"
- Level: Medium · Status: Verified (14 Nov, round 5, live staging admin) · Area: admin job page · Repo: admin · Class: UI · Fix path: A
- Current: a cancelled, never hired job shows "Approved, money released" at the cancel time, while "Where the money is now" says nobody is hired. Expected: a "Cancelled" step and "Approved" left at "Not yet"
- Seen first: 13 Nov round 4 (R4-L7)

### B112 · Turning on "Authenticator code for money actions" does not warn that no admin has one
- Level: Medium · Status: New (not confirmed by pressing the switch) · Area: admin switches · Repo: admin · Class: UI · Fix path: A
- Current: Team says "Authenticator set up 0 of 6"; the confirm only says every admin must enter a code before moving money, so one click could block every money action for all 6 staff. Expected: refuse or warn loudly when no admin (or not the current admin) has one. Note: the authenticator is future scope (owner, 24 Oct), so this is only the safety guard
- Seen first: 13 Nov round 4 (R4-L8)

### B113 · The money check hides the oldest stuck withdrawals by default
- Level: Medium · Status: Verified (15 Nov, round 6): reopened on 14 Nov because the "any date" read asked for 2020 to today and `admin_reconcile` refuses more than 400 days, so the page fell back to 30 days; fixed in admin PR 52 (asks for the last 400 days); live, the money check now lists all 6 late withdrawals · Area: admin money check · Repo: admin · Class: UI · Fix path: A
- Current: default "Last 30 days" shows "Withdrawal waiting too long: 2" while 7 wait 13 to 40 days; the 4 oldest appear only under "Last 90 days" (which says 6). The window filters by the date asked, so the worst cases drop out first. Expected: open problems always listed; the window only for closed history
- Seen first: 13 Nov round 4 (R4-L9)

### B114 · Jobs search: the "held" total ignores the search, and `%` and `_` match everything
- Level: Low · Status: Verified (14 Nov, round 5, live staging admin) · Area: admin jobs · Repo: admin · Class: UI · Fix path: A
- Current: "0 jobs, Rs 33,681.00 held in escrow for them"; searching `%` or `___` returns all 748 jobs (LIKE wildcards not escaped). Special characters render safely. Expected: the held sum follows the search; wildcards searched literally
- Seen first: 13 Nov round 4 (R4-L10)

### B115 · CSV dates are UTC while the screen is India time
- Level: Low · Status: Verified (14 Nov, round 5, live staging admin) · Area: admin exports · Repo: admin · Class: Backend · Fix path: A
- Current: a person who joined 5 Nov at 03:47 IST is `2026-11-04` in the CSV (same for Last seen). Expected: India time like the screen, or say UTC in the header. (Good: a tag `=1+1` came out as `'=1+1`, formula cells are neutralised)
- Seen first: 13 Nov round 4 (R4-L11)

### B116 · The record-payment reference accepts a single space
- Level: Low · Status: Verified in the browser (14 Nov, round 5) · Area: admin payouts · Repo: admin · Class: UI · Fix path: A
- Current: the UTR box is `required` with no pattern; a space or "x" passes. Expected: trim and require a UTR-shaped value (12 digits for UPI), checked on the server too
- Seen first: 13 Nov round 4 (R4-L12)

### B117 · The audit log is flooded by a system line every 10 minutes
- Level: Low · Status: Confirmed · Area: admin audit · Repo: admin · Class: Backend · Fix path: A; may need migration (owner's yes) if the write comes from a trigger
- Current: 1,385 lines, almost all "The system, Settings, Changed public_snapshots_last_ok"; staff actions are buried and there is no "staff only" default. Expected: heartbeat values not written to the audit log, or hidden by default
- Seen first: 13 Nov round 4 (R4-L13)

### B118 · Status contradictions across the admin screens
- Level: Low · Status: Partly fixed in admin PR 51 (lock label, Poster pill, Devices wording); the Health vs Money check, Team authenticator text and seed dates remain · Area: admin copy and numbers · Repo: admin · Class: UI · Fix path: A (the seed items are Owner: reseed)
- Current: System health says "Everything is working" while the Money check shows 14 differences (B101); Team text says an authenticator is needed to move money and for role changes while the switch is Off and nobody has one; the oldest payout still shows "You're paying" (claim lock never expires, 40 days); seed people "last seen 13 days ago" yet "joined 5 Nov"; list says "Worker" where the person page says "Worker · Poster"; Devices says iPhone "100% on the latest version (1.0.0)" while the app is 1.1.0
- Seen first: 13 Nov round 4 (R4-L14)

### B119 · The "Not an admin account" page is a dead end
- Level: Low · Status: Verified (15 Nov, round 6, live): Sign out button and both sign-in methods explained · Area: admin sign-in · Repo: admin · Class: UI · Fix path: A (same fix as B131)
- Current: `/not-authorized` has no Sign out or "Use another account"; the person must open `/login` by hand, which shows only Google's account chooser, not the username + password option. Expected: a Sign out button and links to both sign-in methods
- Seen first: 13 Nov round 4 (R4-L15)

### Admin panel, code review (`Taskdrop administrator`, branch redesigned-2.0, HEAD db0161b; no live sign-in used)

### B120 · A failed staff-role read makes any staff member a full Admin in the panel
- Level: Medium · Status: Fixed in admin PR 53; checked live 15 Nov: the "could not check your access" page shows and the real admin still gets in; the failure itself cannot be caused on staging · Area: admin roles (H33, H79) · Repo: admin · Class: Backend · Fix path: A
- Current: `auth.ts:65-75` reads `user_roles` and `admin_staff` together and drops the `admin_staff` error; `asStaffRole(undefined)` returns `'admin'`, so every `staffGate()` passes and full contacts show and export. The database re-checks most writes, so the damage is mostly panel-side. Expected: a read error refuses; only a real "no row" means full admin
- File: `src/lib/auth.ts:65-75`, `src/lib/staff-roles.ts:103-105`
- Seen first: 13 Nov round 4 (R4-X1)

### B121 · The rate limiter lets every call through on error (H77)
- Level: Medium · Status: Fixed in admin PR 53 (15 Nov, round 6): fails closed for every bucket but `admin-live`, each failure reported to Sentry; not rechecked · Area: admin security (H77) · Repo: admin · Class: Backend · Fix path: A
- Current: on an RPC error or throw `rate-limit.ts:154-162` returns `true`, so the admin sign-in limit (10 a minute) and the authenticator limit vanish with only a console warning. Expected: fail closed for `admin-signin` and `admin-mfa` (probably exports too) with a Sentry event; keep open only for `admin-live`
- Seen first: 13 Nov round 4 (R4-X2)

### B122 · CRM audiences, segments, tag counts and the People export stop at 1,000 rows
- Level: Medium · Status: Confirmed (by code; the staging `max_rows` needs a live look) · Area: admin CRM · Repo: admin · Class: Both · Fix path: A
- Current: `matchingIds()` calls `crm_segment_users` with no paging, so the Messages confirm says "Yes, send to 1,000" while `crm_send_broadcast` sends up to 5,000; segment lists, totals, the segment export and tag counts stop silently; the audit row records the capped number. Staging has about 120 fake people so it does not show yet. Expected: page the RPC or count in the database; the confirm count equals what is sent
- File: `src/lib/crm.ts:273-282, 121, 156, 162, 398-405`
- Seen first: 13 Nov round 4 (R4-X3)

### B123 · No admin server action has a rate limit or double-submit guard
- Level: Medium · Status: Confirmed (by code) · Area: admin security (H77-H80) · Repo: admin · Class: Backend · Fix path: A
- Current: none of 60+ actions calls `withinRate`; `scripts/check-endpoints.mjs` only walks route files. `sendBroadcast` is the worst: any Support or Sales login, no authenticator code, up to 5,000 people per call, no duplicate check, so a replay sends another push each time. Money actions are idempotent in the database. Expected: a per-staff limit on broadcasts, warnings, suspensions and deletions, and a short duplicate check on broadcasts
- File: `src/lib/crm-actions.ts:265-320` and every action file
- Seen first: 13 Nov round 4 (R4-X4)

### B124 · Any staff role can mark all team alerts read for everyone
- Level: Low · Status: Partly fixed in admin PR 53 (15 Nov, round 6): Viewer refused on the server, honest "nothing changed" message; per-staff read state needs a migration (owner) · Area: admin alerts · Repo: admin · Class: Both · Fix path: A for refusing Viewer and reporting 0 rows; Needs migration (owner's yes) if the read state becomes per staff member
- Current: `alerts-actions.ts:12-22` has `requireAdmin()` but no `staffGate`; `read_at` is one value shared by everyone, so a Viewer clears the list for all; for Sales the update touches 0 rows yet says "All alerts marked as read." Expected: per-staff read state, or at least Viewer refused and 0 rows reported
- Seen first: 13 Nov round 4 (R4-X5)

### B125 · A big People export calls Supabase Auth once per person
- Level: Medium · Status: New (plausible; needs a large data set) · Area: admin exports · Repo: admin · Class: Backend · Fix path: A
- Current: `crm.ts:417-439` awaits `auth.admin.getUserById` for each row in turn, up to 20,000 ids, so a big export times out after the audit row already says "N people"; `memberRows` also ignores read errors, so a failed chunk gives a shorter file. Expected: batch the lookup, cap or stream the export, fail loudly on a read error
- Seen first: 13 Nov round 4 (R4-X6)

### B126 · A space typed as a setting saves 0
- Level: Medium · Status: Fixed in admin PR 51 (14 Nov, round 5), not rechecked on the staging admin · Area: admin settings, money timing · Repo: admin · Class: Backend · Fix path: A
- Current: `actions.ts:366` trims, then `Number('')` is 0 and passes `isFinite`; `clearing_period_days` and `new_account_tasks` (min 0) accept it, so earnings would clear at once, with "Saved". Expected: an empty value is refused ("Type a number")
- Seen first: 13 Nov round 4 (R4-X7)

### B127 · No security events reach Sentry from the admin (H78)
- Level: Medium · Status: Confirmed (by code) · Area: admin monitoring (H78) · Repo: admin · Class: Backend · Fix path: A
- Current: only `error.tsx` and `global-error.tsx` call Sentry; failed password sign-ins, wrong codes, forbidden `checkAdmin` results and `staffGate` refusals are not reported. Expected: `security_event` tagged events so the 2.10 alert covers the admin. See also the Sentry warning in `round-4/admin-live.md` (`beforeSendTransaction` ignored with `traceLifecycle: 'stream'`; check whether scrubbing lives there)
- Seen first: 13 Nov round 4 (R4-X8)

### B128 · A broken regex leaves "ERROR:" in two admin messages
- Level: Low · Status: Fixed in admin PR 53 (15 Nov, round 6), not rechecked · Area: admin copy · Repo: admin · Class: UI · Fix path: A
- Current: `session-actions.ts:55` and `admin-actions.ts:29` use `/^(error:s*)/i` (no backslash before `s`); every other file uses `\s*`. Expected: stripped like everywhere else
- Seen first: 13 Nov round 4 (R4-X9)

### B129 · Sales (money-blind) still receives the refunds-owed count in page data
- Level: Low · Status: Fixed in admin PR 53 (15 Nov, round 6), not rechecked · Area: admin roles (H33) · Repo: admin · Class: Backend · Fix path: A
- Current: `layout.tsx:35` calls `getNavCounts()`, which reads `refunds_outstanding` with the service key and passes the raw counts to client components; `live.ts` zeroes them only on the live refresh. Expected: zero money counts for Sales in the layout too, and no service-key read for a role that may not see them
- Seen first: 13 Nov round 4 (R4-X10)

### B130 · The login page shows any text passed in `?error=`
- Level: Low · Status: Verified (15 Nov, round 6, live): a crafted ?error= text no longer shows; known codes still do · Area: admin sign-in · Repo: admin · Class: UI · Fix path: A
- Current: `login/page.tsx:29,178-179` shows the parameter as is (React escapes it, so no script), so a link can put a sentence in red on the real admin sign-in page; the callback also forwards Google's `error_description`. Expected: map known codes to fixed sentences, ignore unknown text
- Seen first: 13 Nov round 4 (R4-X11)

### B131 · A non-admin Google sign-in keeps a live session on the admin domain
- Level: Low · Status: Fixed in admin PR 53 (15 Nov, round 6): the callback signs a non-admin out of the admin browser session; not rechecked · Area: admin sign-in · Repo: admin · Class: Both · Fix path: A (same fix as B119)
- Current: `auth/callback/route.ts:25-33` exchanges the code and redirects without an admin check (the password route signs non-admins out); `/not-authorized` has no sign-out; cookies live until the 12 h cap. Expected: sign out a non-admin in the callback, or offer "Sign out"
- Seen first: 13 Nov round 4 (R4-X12)

### B132 · Other silent row caps in the admin
- Level: Low · Status: New (plausible; depends on data size and `max_rows`) · Area: admin lists · Repo: admin · Class: Both · Fix path: A
- Current: feedback board counts (`feedback.ts:80`), leads (`leads.ts:56`) and device shares (`controls.ts:33`) stop at 1,000 with no notice; the People "Suspended" and tag filters pass every id in one `.in()` URL and fail past a few hundred; support and disputes lists stop at 200 while the sidebar counts all
- Seen first: 13 Nov round 4 (R4-X13)

### B133 · View-only roles see live buttons that the server then refuses
- Level: Low · Status: Partly fixed in admin PR 53 (15 Nov, round 6): switches and help requests read-only for view roles; copyright, feedback, reports queue still show buttons the server refuses · Area: admin roles · Repo: admin · Class: Both · Fix path: A
- Current: `settings/switches`, `support/[id]`, copyright, feedback and reports-queue pass their actions to every role that may see the page; the server refuses with "Your staff role (...) can't do this", so no hole, but a Viewer sees an active "Developer sign-in" switch. Expected: read-only rendering like `/settings` and the team page
- Seen first: 13 Nov round 4 (R4-X14)

### B134 · The team page shows every staff member's full email or phone to view-only roles
- Level: Low · Status: Confirmed (by code) · Area: admin privacy (H33) · Repo: admin · Class: Backend · Fix path: Owner: decide whether staff contacts count under H33, then A
- Current: `AdminConfigViews.tsx:195` shows them to Admin, Finance, Support and Viewer, read with the service key in `admin-config.ts:65-80`. Expected (if yes): mask with `emailFor/phoneFor(role, ...)`
- Seen first: 13 Nov round 4 (R4-X15)

### B135 · Negative money in exports is turned into text
- Level: Low · Status: Fixed in admin PR 51 (14 Nov, round 5), not rechecked on the staging admin · Area: admin exports · Repo: admin · Class: Backend · Fix path: A
- Current: `csv.ts:11` prefixes any cell starting with `-` (formula guard), so a plain `-12.00` becomes `'-12.00` and column sums skip every negative wallet or revenue day. Expected: keep the guard for text but let plain numbers through
- Seen first: 13 Nov round 4 (R4-X16)

### B136 · "Paid today" and "waiting since" use `updated_at`
- Level: Low · Status: Verified (14 Nov, round 5, live staging admin) · Area: admin payouts and disputes · Repo: admin · Class: UI · Fix path: A
- Current: `data/payouts.ts:50-63` counts "paid today" by `updated_at`; `data/disputes.ts:57,84` shows "waiting since" from the task's `updated_at`, which resets on any update. Expected: the real paid and dispute dates
- Seen first: 13 Nov round 4 (R4-X17)

### B137 · The money position hides every error as "migration 066 not applied"
- Level: Low · Status: Confirmed (by code) · Area: admin payouts · Repo: admin · Class: Backend · Fix path: A
- Current: `data/payouts.ts:131-135` returns `null` on any error and the page reads that as "apply migration 066" (the real missing piece is B56). A real outage or a permission change shows a false setup notice. Expected: show the real error
- Seen first: 13 Nov round 4 (R4-X18)

### B138 · Admin test gaps: the fail-open default is locked in by a test
- Level: Low · Status: Fixed in admin PR 53 (15 Nov, round 6): the fail-open test replaced, new tests for B120 and B121 · Area: admin tests (H79) · Repo: admin · Class: Backend · Fix path: A (after B120, B121, B126)
- Current: the last test in `staff-roles.test.ts` asserts `asStaffRole(undefined) === 'admin'`; no tests for `rate-limit.ts`, `checkAdmin`, `staff.ts`, `moneyMfaGate`, the `middleware.ts` timeouts, `updateSetting` number parsing, `crm.ts exportCsv` or `alerts-actions.ts`; `check-endpoints.test.mjs` only looks for the words `checkAdmin(` and `withinRate(`, so a route that ignores the result passes. Also: `npm run typecheck` fails on a stale generated file in `.next/types` (delete `.next`, not a source bug)
- Seen first: 13 Nov round 4 (R4-X19)

### Sweep gaps

### B139 · User e2e suite is red on `accounts.spec.ts` and `map.spec.ts`
- Level: Medium · Status: Confirmed (red twice, deterministic) · Area: tests (charter G) · Repo: app · Class: Both · Fix path: A after triage
- Current: `accounts.spec.ts` lines 30, 81, 94 time out in `askForCode` because "/" now opens the guest landing page (guest mode D15), not the phone form: a stale test, but the real sign-up is not proven either way, so check it by hand. `map.spec.ts` signed-in and guest tests (lines 36, 58, 75, 88, 127, 214) time out, probably stale after the filters sheet and from-home jobs (D23); the D21 zoom tests (165, 179, 192, 200) never see the zoom change: either headless Chromium has no WebGL, or a real zoom regression after the MapLibre 6.15 / whole-world change. Triage: open the traces in `test-results/`, and wheel-zoom on taskdrop.in by hand. The rest of the suite was never reached (run 1 was interrupted)
- Seen first: 13 Nov round 4 (sweep E2E-1 to E2E-3)

### B140 · `npm run test:db` could not run, so the money and access SQL tests are unverified this round
- Level: Medium · Status: Confirmed · Area: tests (charter G) · Repo: app · Class: Backend · Fix path: Owner: provides `DATABASE_URL` or installs `psql`
- Current: `psql` is not installed on this machine and `DATABASE_URL` is not in the shell (the script does not read `.env.all-secrets`). Expected: run it before any migration or money change counts as checked (AGENTS.md rule)
- Seen first: 13 Nov round 4 (sweep)

### B142 · A bank withdrawal is paid to whatever account is on file now, with no warning
- Level: High · Status: Fixed in admin PR 51; normal case checked live 14 Nov (staging has no changed-account withdrawal to test the guard) · Area: admin payouts (charter C/E) · Repo: admin · Class: Both · Fix path: A
- Current: a worker asks to withdraw to a bank account ending 1234, deletes that account (the withdrawal's destination becomes empty) and adds another; the Pay screen then shows the new account's number with no notice. Expected: say the account changed and pay the new one only after a deliberate choice
- Fix: compares the last 4 digits; if they differ it shows "Can't send yet" and offers "Pay the account on file now instead". File: `src/lib/payout-dest.ts` `payoutDestinations`
- Seen first: 14 Nov round 5 (Opus review of the admin branch)

### B143 · "Locked N days" counts from when the withdrawal was asked for, not from when it was locked
- Level: Low · Status: New · Area: admin payouts · Repo: admin · Class: Both · Fix path: A (needs a migration: the lock time, `updated_at`, from the queue function)
- Current: a withdrawal asked for 3 days ago and locked 5 minutes ago shows red "Locked 3 days: pay or give back". Expected: "You're paying". File: `src/lib/payout-dest.ts` `manualPayLabel`, used in `PayoutsView.tsx`
- Seen first: 14 Nov round 5 (Opus review)

### B144 · Paying the "account on file now" leaves no record of which account was paid
- Level: Low · Status: New · Area: admin payouts · Repo: admin · Class: Both · Fix path: A
- Current: after `?use=current` and recording the payment, "Sent to" still shows the account saved on the withdrawal. Expected: the note or the audit says which account was paid. File: `PayoutDetailView.tsx`, `actions.ts` `markPayout`
- Seen first: 14 Nov round 5 (Opus review)

### B145 · Guest place search sends the typed text and the real GPS point to a third-party map service
- Level: Low (Medium if B100 is not fixed by routing guests to the server) · Status: Confirmed (website, 1920 px) · Area: guest mode, location, privacy (charter I) · Repo: app · Class: Both · Fix path: A (same cause as B100)
- Current: as a guest on Explore, "Type my area" or "Use my location": the places-search function answers 401, then the browser calls the Nominatim search and reverse lookup itself, so a third party receives what was typed and the real position. Expected: a server route a guest may use (which hides the position and applies the limits), or an owner decision to accept it
- Proof: network log "POST places-search 401" then "GET nominatim.openstreetmap.org/search" and "/reverse"
- Seen first: 14 Nov round 5 (web helper)

### B146 · A guest can ask for up to 100 helpers at once, and the radius and limit are the caller's choice
- Level: Low · Status: New · Area: guest mode, abuse (charter I) · Repo: app · Class: Backend · Fix path: A
- Current: `workersNear` with radiusKm 20000 and limit 200 returned 101 helpers (name, bio, languages, ratings, last seen) to a signed-out caller; the code says the limit is at most 100. Public by design, but a guest can scrape every helper in one call. Expected: a fixed radius and a lower limit for guests, plus the guest rate limit
- Seen first: 14 Nov round 5 (web helper)

### B147 · A person's area and recent places stay in the browser after sign-out
- Level: Low · Status: New · Area: guest mode, privacy (charter I, move T5) · Repo: app · Class: UI · Fix path: A
- Current: after sign-out and "Continue as guest" the old person's area and a recent-places entry with four or more decimals of coordinates remain in local storage and show on Home. Name, drafts and wallet did not leak. Expected: sign-out clears the saved area and recent places, or keeps only the rounded area the guest picked
- Seen first: 14 Nov round 5 (web helper)

### B148 · A task link that does not exist opens Home with no message
- Level: Low · Status: New · Area: navigation (charter I) · Repo: app · Class: UI · Fix path: A
- Current: `?task=00000000-0000-0000-0000-000000000000` shows Home silently. Expected: a plain "That task is not available"
- Seen first: 14 Nov round 5 (web helper)

### B149 · For a guest, the legal pages swap the app shell for the signed-out hero shell
- Level: Low · Status: New · Area: legal pages, guest mode · Repo: app · Class: UI · Fix path: A or Accept
- Current: Terms, Privacy and Copyright opened from Help replace the app frame with the signed-out hero page; Back returns fine. Expected: the same frame as the rest of the app
- Seen first: 14 Nov round 5 (web helper)

### B150 · A tab signed itself into an existing account with nobody typing
- Level: Medium (cause unknown) · Status: Cannot reproduce (seen once, 14 Nov) · Area: sign-in (charter A) · Repo: app · Class: Both · Fix path: A once explained
- Current: about 25 minutes into a guest walk on https://www.taskdrop.in in Chrome (no action by the helper), the tab showed the sign-in box with a phone number nobody typed, called phone-auth "send" (mode signin, an existing "Returning member" account, test mode, no SMS), and signed that account in; the guest draft moved into it. Expected: a guest tab never signs in by itself. Possible causes: Chrome autofill plus the staging auto-filled code (`dev_otp_for_all`), another driver of the same Chrome group, or an app bug. To try next: reproduce with a clean profile and autofill off, and look for a saved phone in the app's local storage
- Seen first: 14 Nov round 5 (web helper)

### B151 · Not verified: an ended Hunt appears under "Matches your skills" with an "I'm looking" button
- Level: Low · Status: Fixed in PR 356 (15 Nov, round 6): only a live hunt shows "I'm looking"; a reviewing or ended one shows "See it" and opens the hunt (the server already refused a look on an ended hunt); not rechecked · Area: Earn Home · Repo: app · Class: UI · Fix path: A
- Current: a card marked "HUNT · REWARD ₹450 Ended" is listed with an active "I'm looking" button. Expected: ended Hunts are not offered. Needs a second look and a screenshot before a fix
- Seen first: 14 Nov round 5 (controller)

### B152 · Every page logs a console error: the site's content policy blocks Vercel's feedback script
- Level: Low · Status: New (staging only) · Area: all pages, console cleanliness · Repo: app · Class: UI · Fix path: Accept or A (do not load the preview toolbar on staging)
- Current: `Loading the script 'https://vercel.live/_next-live/feedback/feedback.js' violates ... script-src`, twice per load. Harmless, but it hides real errors in a clean-console check. Expected: no console error on a normal load
- Seen first: 14 Nov round 5 (controller)

### Signed-in web walk (14 Nov, round 5 add-on): B153 to B162

Signed in on a local web build of `a4fa24c` (http://127.0.0.1:8099, staging backend, staging test code shown on screen) as the fake account Harsha Naidu (+91 98880 00002, Kondapur, Hire and Earn). Walked Home (both modes), My Tasks (all tabs), a task with 5 offers, Compare offers, a completed task, Wallet, Messages, Notifications, Profile, My Work, Explore and one job page as a worker. Nothing was hired, paid or sent. Each claim below was checked against the code and, where it says so, the staging database (read only).

### B153 · Compare offers shows the wrong "Complete by" date
- Level: Medium · Status: Fixed in PR 351 (15 Nov, round 6): uses `due_at`; not rechecked · Area: poster, choosing an offer · Repo: app · Class: UI · Fix path: A
- Current: "Drop a birthday cake before 7 pm" shows "Target date 16 Nov, 7:04 AM · 37h left" on its task page but "COMPLETE BY 12 Nov, 9:24 AM" (already past) on Compare offers. `CompareScreen.tsx:157` works the date out as `created_at + time_limit_minutes` and never reads `due_at`; `TaskManageScreen.tsx:363` and `ActiveScreen.tsx:124` read `due_at` first. Expected: the same date everywhere: `due_at`, falling back to the time limit only when there is none
- Proof: database row `due_at = 2026-11-16 01:34 UTC`, `created_at = 2026-11-10 03:54 UTC`, `time_limit_minutes = 2880`
- Seen first: 14 Nov signed-in walk

### B154 · A hired job that is running late says "No one picked it"
- Level: Medium · Status: Fixed in PR 351 (15 Nov, round 6), not rechecked · Area: My Tasks · Repo: app · Class: UI · Fix path: A
- Current: "Set up a GST invoice template in Excel" is `OVERDUE` with a worker who started and ₹950 locked (Wallet: "₹978.50 held … goes to the helper when you approve"), but its card under In progress reads "THE DATE HAS PASSED · NO ONE PICKED IT". `MyTasksScreen.tsx:480` adds "no one picked it" whenever the open-offer count is 0, and a hired task has 0 open offers. Expected: "no one picked it" only for an `OPEN` task with no offers; a hired late job says it is late, calmly, as the comment at line 475 wants
- Seen first: 14 Nov signed-in walk

### B155 · A finished, paid task still says the money is "held"
- Level: Medium (money wording) · Status: Fixed in PR 351 (15 Nov, round 6): "paid" / "refunded" after the end; not rechecked · Area: task page (poster) · Repo: app · Class: UI · Fix path: A
- Current: "Paint one accent wall" (`AUTO_COMPLETED`, assignment `released`, Wallet "Paid to worker ₹5,047") shows "Your payment: ₹5,047 held". `TaskManageScreen.tsx:361` says "held" whenever `funded_at` is set. Expected: "₹5,047 paid" once the task is completed or auto-completed, "refunded" once cancelled with a refund
- Seen first: 14 Nov signed-in walk

### B156 · Earn Home offers in-person jobs from other cities and countries
- Level: Medium · Status: Verified on the website (15 Nov, round 6, guest in Madhapur): "Needed today" lists only Kondapur jobs, "Matches your skills" only remote; Android needs an app update · Area: Earn Home, "Matches your skills" and "Needed today" · Repo: app + backend · Class: Both · Fix path: A
- Current: for a worker in Kondapur, "Matches your skills" lists "Buy fresh vegetables from Rythu Bazar" in Kothrud, Pune, and "Needed today" lists maths tuition in Bangsar, Kuala Lumpur and a passport-office queue in Cyber City, Gurugram. `recommendedTasks` and `urgentTasks` (`supabase/functions/api/reads.ts:343` and `:383`, same in `guest.ts`) take no place and no radius; `HomeSections.tsx:633` and `:656` send none. Expected: pinned (in-person) jobs only within the worker's area and radius, remote jobs from anywhere, like "Jobs near Kondapur" already does with `tasksNear`. Likely also explains B151
- Seen first: 14 Nov signed-in walk

### B157 · "Work is waiting for your approval" stays after the task approved itself
- Level: Low · Status: New; not an app-only fix (needs the alert marked read when the task completes, backend) · Area: Notifications · Repo: app + backend · Class: Both · Fix path: A or Accept
- Current: the only unread alert says "Paint one accent wall … approve it or report a problem … approved for you within 24 hours", but that task auto-completed a day ago and was paid. Expected: the alert is marked read (or says "Approved automatically") once the task is completed. Note the fake seed may have written this alert directly
- Seen first: 14 Nov signed-in walk

### B158 · A completed task still shows the "CHOOSE FROM OFFERS" chip
- Level: Low · Status: Fixed in PR 351 (15 Nov, round 6), not rechecked · Area: task page (poster) · Repo: app · Class: UI · Fix path: A
- Current: the header chips of a COMPLETED task read "COMPLETED · CHOOSE FROM OFFERS". The second chip is the assignment mode, but it reads like a step still to do. Expected: hide the mode chip once a worker is hired
- Seen first: 14 Nov signed-in walk

### B159 · "Success" counts offers still waiting as lost
- Level: Low · Status: Fixed in PR 351 (15 Nov, round 6): won out of decided offers; not rechecked · Area: My Work stats · Repo: app · Class: UI · Fix path: A or Accept
- Current: 1 job won, 5 offers still pending: Success shows 17%. `MyTasksScreen.tsx:697` divides won by all offers placed. Expected: won ÷ decided offers (won + not picked), or a dash until one is decided
- Seen first: 14 Nov signed-in walk

### B160 · The "Needs providers" chip shows its list under the wrong tab
- Level: Low · Status: Fixed in PR 351 (15 Nov, round 6), not rechecked · Area: My Tasks filters · Repo: app · Class: UI · Fix path: A
- Current: with the Closed tab selected, tapping "Needs providers (1)" lists the OPEN cylinder task while the Closed tab stays highlighted. Expected: the chip switches to (or filters within) Open, and the highlighted tab matches what is shown
- Seen first: 14 Nov signed-in walk

### B161 · Fake seed data: offer accepted after the work started, "last seen" before the person's own offer
- Level: Low · Status: New · Area: fake city seed (`scripts/fake-world.mjs`) · Repo: app (seed only) · Class: Backend · Fix path: A (regenerate)
- Current: all 171 fake funded jobs have the assignment created after funding and start, so task timelines show "Offer accepted 3d ago" below "Work started 4d ago" (real jobs: 8 of 97, card-funded ones); fake workers show "Last seen 4 days ago" on an offer made 3 days ago. Expected: the generator writes dates in order (posted < offer < accepted = funded < started < done) and `last_seen` no older than the person's newest action. Not an app bug, but it makes the screens look broken in tests
- Seen first: 14 Nov signed-in walk

### B162 · Explore logs "Worker failed to load" twice from MapLibre
- Level: Low · Status: Closed, not a bug on the live site (15 Nov, round 6): Explore on www.taskdrop.in logs no worker error; it came from the plain local file server · Area: Explore map · Repo: app · Class: UI · Fix path: A
- Current: opening Explore on the local export logs `Error: Worker failed to load. Check that the worker URL is correct.` twice from `maplibre-gl-*.js`; the pins and bubbles still show. Expected: a clean console. Could be the plain local file server; check the same on https://www.taskdrop.in before fixing
- Seen first: 14 Nov signed-in walk



### Round 5 add-on: the live admin walk and the Android walk (14 Nov, night)

Signed in to `admin.taskdrop.in` with the owner's existing Google session (no password typed) and rechecked the 13 round-4 admin fixes: 9 Verified (see each entry), B113 reopened and fixed. Then the phone (CPH2585, app `com.taskdrop.app` 1.1.0, signed in as the owner's test account "Tasker 3313") over USB: Home in both modes, Earn Home, My Tasks, a task, Wallet, Profile. Device log clean (no crash, no ANR). B156 also shows on Android. The admin role matrix could not run: only the one admin account is on the allowlist.

### B163 · A cancelled job's admin money box still says the worker "gets" money and TaskDrop "will earn"
- Level: Low · Status: Fixed in admin PR 52 (14 Nov), not rechecked · Area: admin job page, money · Repo: admin · Class: UI · Fix path: A
- Current: on a CANCELLED job that had been funded, the money box shows "<worker> gets ₹…" and "TaskDrop will earn ₹…" although the money went back to the poster. Expected: neither line on a cancelled job
- File: `src/components/views/TaskView.tsx`
- Seen first: 14 Nov live admin walk

### B164 · On Android Earn Home, the floating "+" button covers a job card's Apply button
- Level: Low · Status: Confirmed; owner question (round 6): a floating button covers whatever scrolls under it, so the fix is a look change (more space at the end of the list, or hide the button while scrolling) · Area: Earn Home (Android) · Repo: app · Class: UI · Fix path: A
- Current: with a job card scrolled to the bottom of the screen, the round "+" (Offer a service) sits on top of its "Apply" button; a tap there opens Offer a service. Expected: the list ends with room under the last card, or the button moves out of the way
- Seen first: 14 Nov Android walk (1080 x 2376)

### B165 · On Android My Tasks, a card's status line is cut to "THE DATE HAS PASSED · … · Home …"
- Level: Low · Status: New (the wording changes with B154's fix in PR 351; recheck the length after an app update) · Area: My Tasks (Android) · Repo: app · Class: UI · Fix path: A
- Current: the one-line status joins three facts and is cut in the middle, so the useful part is lost. Expected: the most important fact first and nothing important cut
- Seen first: 14 Nov Android walk

### B166 · Wallet says "Payouts requested to your personal bank" for a UPI withdrawal
- Level: Low · Status: Fixed in PR 353 (15 Nov, round 6): says "Withdrawals on their way to you"; not rechecked · Area: Wallet (app and web) · Repo: app · Class: UI · Fix path: A
- Current: `WalletScreen.tsx` (around lines 419 and 462) always says "personal bank", even when the money goes to a UPI id. Expected: "to your UPI id" or "to your bank account" to match the destination
- Seen first: 14 Nov Android walk

### Round 6 (15 Nov 2026)

### B167 · Rupee fields turned "250.50" into ₹25,050
- Level: Medium · Status: Verified (15 Nov, round 6, live on taskdrop.in after PR 354): typed key by key, 250.50 shows "250." and "Workers see ₹250 · ₹257.50 is held". PR 352 alone had failed this recheck (rung 3, 2 tries; retro: test one key at a time) · Area: money forms (charter J) · Repo: app · Class: UI · Rung: 2 · Tries: 1 · Fix path: A
- Current: every rupee box removed every non-digit, so a typed decimal point vanished and the amount became 100 times bigger. Seen at 375 px in Post a task, Budget step: typing 250.50 showed "Workers see ₹25,050 · with the 3% fee, ₹25,801.50 is held"; "-5.5e3" became ₹553. The same code was in Add funds, the offer price, a service price, Withdraw, the map price filter, the weekly goal and the km box (2.5 km became 25). Expected: whole rupees only; anything after the point dropped (₹250)
- Fix: one helper `apps/mobile/src/lib/rupeeInput.ts` `wholeDigits()` in all 8 boxes, with unit tests. The amount was always shown before sending, but a careless tap would have posted or added 100 times the money
- Seen first: 15 Nov round 6 (signed-in web walk at 375 px, fake account +91 98880 00003)

### B168 · The admin "Not an admin account" page tells the real admin they are not an admin
- Level: Low · Status: Verified (15 Nov, round 6, live): the real admin opening /not-authorized lands on the panel · Area: admin sign-in · Repo: admin · Class: UI · Fix path: A
- Current: opening `/not-authorized` by address (or the back button) while signed in as the real admin said "Signed in as <owner>, but that account is not an admin account". Expected: a real admin is sent to the panel
- Seen first: 15 Nov round 6, recheck of B119 on admin.taskdrop.in

### B169 · A two-person test task "[2p-test] tlo78d" has stayed open on staging since 6 Nov and shows on everyone's Home
- Level: Low · Status: Confirmed · Area: test data (e2e clean-up) · Repo: app · Class: Both · Fix path: Owner: removing the row is a data clean-up (your yes); then make the two-person test cancel its task even when it fails half-way
- Current: shown to a guest under "Matches your skills" and "Remote & online" on taskdrop.in. Staging also keeps 23 DISPUTED and 127 CANCELLED e2e tasks (B103 area). Expected: test runs leave nothing open
- Seen first: 15 Nov round 6

### Round 7 (16 Nov 2026)

Round 7's findings are kept in their own files under `docs/debug-loop/round-7/` with ids W1 (guest, B170 to B179), W2 and W3 (signed in, website), A1 (admin, live) and P1 (Android phone). Summary, fixes and what waits for the owner: `ROUND-7.md`. Bugs that were already in this ledger keep their B numbers: B76 (fixed in PR 380), B97 (PR 376), B100, B145 to B149 (PR 378), B152 (open), B153, B156, B165 (PR 380), B157 (open, needs a migration), B164 and B173 (open, owner look decision).

**16 Nov night: one list of every open bug.** `ROUND-7.md` now has "Every open bug in one list" (the owner asked for all bugs to be written down first and fixed together at the end, then one update to the phone). New on the phone that evening: P1-26 (sign-in number box under the keyboard, PR 395) and P1-27 (Test-mode code under the keyboard because `RevealWhen` never scrolled on Android, PR 396). Both are merged and wait for the update to be rechecked on the phone.

- **High:** P1-17 Add money failed on staging: Razorpay's test account is at its limit of 30 payment links (429). Not an app bug; the message now says nothing was charged (PR 384; the `razorpay` function needs a deploy). P1-9 signed out while posting: a session-storage race on phones fixed in PR 381 (did not reproduce on a second try).
- **Medium, fixed:** W3-1 and W3-2 money wording (PR 386), W3-4 Withdraw filled with the whole balance (PR 386), W3-8 Back to a stale swipe screen (PR 387), P1-15 and P1-19 stale after Close task (PR 384), W2-3 the fine on Close task (PR 380), A1-1 to A1-4 admin (admin PRs 55 to 57).
- **Medium, open:** W3-3 earnings clearing not shown, W3-5 no way to withdraw an offer, W3-6 the 5% fine named only after it happens, W3-10 sign-out is global, P1-3 the "+" covers Apply, P1-11 web links do not open the app.
- **Low:** about 55 more; see the walk files. Level, steps and status are in each entry.

**Round 8 (16 to 17 Nov): every bug written down, nothing fixed yet.** The owner asked for every functionality except payments to be checked and every bug noted. Findings live in `docs/debug-loop/round-8/` (S1 to S7 code, L1 to L4 live) and the counted list is `ROUND-8.md` (367 so far: 7 High, 90 Medium, 223 Low, 47 Info). They get B numbers from B180 after duplicates are removed; until then the helper ids (S2-2, L3-12 ...) are the ids. Fixing happens all at once, then one phone update. **29 Nov:** round 9 used B180 to B184 (none of round 8 had been numbered yet), so round 8's real new bugs get numbers from **B185**.

### Round 9 (29 Nov 2026): Pin, Collect, Sweep only, nothing fixed

Report: `ROUND-9.md`. Pinned user `6ebb1954`, admin `35d5b5c`. Sentry not reachable this round; Supabase staging logs (24 hours) and both advisors read.

### B180 · The staging database stalled twice on 29 Nov; an Android sign-in failed after 49.7 seconds
- Level: Medium · Status: **Fixed 29 Nov (migration 265, staging)** · Area: backend, sign-in · Repo: app · Class: Backend · Rung: 3 (cause proven, measured)
- Current: 29 Nov 05:45-05:49 and 07:14-07:15 UTC: 16 Postgres statement timeouts, 4 auth 504 "context deadline exceeded", light `pg_stat_statements` reads taking 11-18 s, and an Android phone sign-in (`okhttp`) got `phone-auth` 500 after 49.7 s ("store code failed ... statement timeout"); Inngest then reported the pg_cron `job-watchdog` failed. Expected: sign-in works, or fails fast with a clear retry
- Cause: both stalls came while the admin v2 harness clicked through the panel as five staff (edge requests rose from about 50 to 1,000-1,700 a minute; 6,070 `GET /auth/v1/user` from the admin middleware in 10 minutes). The panel's badge counts hit `tasks`, `payouts` and `admin_alerts`, whose RLS policies called `private.is_admin()` bare, so it ran once per row (each run reads `user_roles`, two settings and `auth.sessions`). Top query by total time in `pg_stat_statements`: the `HEAD /tasks?status=eq.…` count, 8,659 calls, 562 ms mean, 4,871 s total, on about 1,550 rows. The small free-plan CPU saturated, so even one-row inserts (`auth_codes`) and trivial SQL functions "during startup" timed out. No lock chain (one 2.8 s `api_rate` row wait) and no slow cron job (the cron jobs were victims, not the cause).
- Fix: migration 265 wraps every bare `private.is_admin()` / `private.is_money_blind()` in a public policy (73 policies) as `(select ...)`, so it runs once per query. Measured as an admin on staging: counting all tasks went from 270 ms to 22 ms, same rows. Test `supabase/tests/rls_admin_check_once.test.sql` blocks new bare calls.
- Admin middleware: **Fixed 29 Nov (admin PR 100)**. The middleware now checks the token locally with `getClaims()` (staging signs with ES256, so no `/auth/v1/user` call per request; keys cached 10 minutes) and its matcher skips static files. Revocation is unchanged: `checkAdmin()` still asks the auth service in front of every page and `/api` route. On staging after the next admin deploy; production admin only on a release run. It is still the free plan: a heavy parallel e2e run can saturate it again, so run the harness with one or two staff at a time on staging.
- Seen first: 29 Nov round 9 (Supabase logs)

### B181 · `places-search` asks the auth service about every guest call first
- Level: Low · Status: **Fixed (PR 657)**, not rechecked (live after the staging deploy) · Fix path: A · Area: area search (guests) · Repo: app · Class: Backend
- Current: `supabase/functions/places-search/index.ts` calls `auth.getUser()` before it checks for the guest key; 308 refused `GET /auth/v1/user` (403 "missing sub claim") in 24 hours, one wasted round trip per guest search. Expected: recognise the guest key first, as `api` does
- Seen first: 29 Nov round 9 (auth and edge logs)

### B182 · Two new database functions have no fixed `search_path`
- Level: Low · Status: **Fixed (PR 657)**: migration 264 applied on staging, advisor warning gone · Fix path: A · Area: database hygiene · Repo: app · Class: Backend · Needs: a migration (owner's yes)
- Current: advisor WARN `function_search_path_mutable` on `private.money_ledger_append_only` (195) and `private.chat_grace` (215); neither is `SECURITY DEFINER`. Expected: a fixed `search_path` like every other function
- Seen first: 29 Nov round 9 (security advisor)

### B183 · Smart search depends on Supabase's built-in `gte-small` model, which Supabase says may be removed
- Level: Low · Status: **Assessed 29 Nov, waiting for your call** (no change made) · Area: search, own skills · Repo: app · Class: Backend
- Current: 92 `api` warnings a day, "Built-in ONNX inference is being considered for deprecation"; `api/search.ts` would quietly drop the meaning match if it goes. Expected: an outside embeddings plan, or the risk accepted in the plan
- Recommendation: keep gte-small for now (it is a log warning only; the Supabase docs page "Running AI Models" still lists `gte-small` with no removal date). If it goes, run the same `Supabase/gte-small` weights through Transformers.js inside the Edge Function: same 384 numbers, so no re-embedding and no new bill, about half a day (two call sites: `api/search.ts`, `_shared/meaning.ts`); cost is a slower cold start and more function memory. An outside API (for example OpenAI `text-embedding-3-small` at 384 dimensions, about $0.02 per million tokens, pennies a month at our size) needs a new key, a re-embed of every post and catalog term and a re-tune of the 0.90 threshold (migration 263): about 1-2 days. Details in ROUND-9.md.
- Seen first: 29 Nov round 9 (function logs)

### B184 · The production-release test fails on a Windows checkout
- Level: Low · Status: **Fixed (PR 657)**: `npm run check` green on Windows · Fix path: A · Area: tests (release safety) · Repo: app · Class: test code
- Current: `scripts/prod-safety.test.mjs:264` uses `(?:.*\n)*?`, which cannot cross `\r\n` lines, so `npm run check` is red on Windows (`core.autocrlf=true`); Linux CI passes. Expected: normalise `\r\n` before matching, so it passes on both
- Seen first: 29 Nov round 9 sweep

### Android explorer findings: to be added (B141 onward)

## Closed

(none yet)
