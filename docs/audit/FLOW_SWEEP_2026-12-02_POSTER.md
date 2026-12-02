# Flow sweep, poster side and money (2 Dec 2026)

The owner asked on 2 Dec: "manually go through each and every flow, try every possible flow, find where the logic
fails, correct it and push." This is the **poster** side after a task is posted, with the money (Plan B: pay per
task, the payment company holds the money until approval). Staging runs `money_flow = plan_b` with the
**simulated** provider, so "Razorpay checkout" below is the staging test-payment sheet and the same server paths.

How it was checked:

- **Every money function read at its latest migration** (195, 216, 227, 255, 256, 282) by three parallel code
  audits, then each finding re-checked by hand before fixing.
- **The staging database checked whole**: all 937 holds against the money rules, the ledger and the task states.
- **A new amounts check**, `scripts/money-amounts-check.mjs`: for the latest holds in each state it compares what
  the screens show (`planBSplit` from `packages/rules`, at the live rates) with the database (hold amounts, task
  price, ledger rows). Run on 2 Dec: 30 holds checked (6 per state), every amount matches.
- **SQL tests** run against staging for the changed functions, and the Plan B e2e walk extended (`e2e/planB.spec.ts`
  g, h).

Result counts: **44 paths tried · 24 OK · 19 had bugs, 21 bugs fixed in PR #763 · 8 bugs left (with reasons) ·
2 items for other sessions.** Rows 42-44 came from the worker-side sweep's notes.

## Paths tried

| # | Path | Result |
|---|---|---|
| 1 | New offer arrives: poster notice, tap opens the Offers tab | OK |
| 2 | Worker changes an offer's price before the hire | **Bug → fixed**: nobody was told; the poster now gets "X changed their offer to ₹Y (was ₹Z)" (migration 290, `bids_price_changed`) |
| 3 | Poster hires at a price that changed meanwhile | OK: `lock_bid` checks the price and date the poster saw (227) |
| 4 | Compare offers, decline, counter-offer back and forth | OK as built: a "counter" is the worker editing the offer (now notified, row 2). There is no decline button and no poster counter; see "Left" |
| 5 | Two offers accepted at once / poster on two devices | OK: `lock_bid` locks the task row and needs OPEN; one live hold per task (unique index) |
| 6 | Choose offer → pay → held | OK (e2e b+c) |
| 7 | Pay twice / double tap Pay | OK: one order per hire, the hold moves forward only under a row lock, a repeat says "already" (SQL test) |
| 8 | Payment of the wrong amount | OK for money (kept for staff, never funded). **Bug → fixed**: every 4-second check raised the staff alert again (about 30 alerts in 2 minutes); now once (`money/index.ts`) |
| 9 | Close the payment sheet without paying | **Bug → fixed**: the Pay button stayed on "Waiting for your payment…" for 2 minutes; it is tappable again at once (same order, cannot charge twice) |
| 10 | Hire dropped or expired on another device while the Pay screen is open | **Bug → fixed**: "Pay ₹X" stayed live and failed with a raw error; the screen now says "This hire has ended. Nothing was charged." |
| 11 | Payment lands after the hire ended (sent straight back) | Money OK (refunded). **Bug → fixed**: the screen kept "Waiting…", then said it "will show on the task page"; it now says "Your money is coming back" |
| 12 | Open the Pay screen again after paying | **Bug → fixed**: it offered Pay again (the server answered "held"); it now says "This task is paid" |
| 13 | Reload mid-payment | OK: the server keeps one order per hire and the hold, so the Pay screen picks up where it was |
| 14 | Payment received: notices | **Bug → fixed**: the worker got two notices at the same moment ("funded" and "task_funded"), one saying "your payment" to the worker; now one, worded for the worker. The poster now gets a "Payment held" receipt (they may have closed the checkout before it confirmed) |
| 15 | Worker not set up to be paid: Pay waits, poster drops the hire | Money OK (282). **Bug → fixed**: the poster was told "<worker> left your task" when they dropped it themselves |
| 16 | Unpaid hire expires after 24 h | **Bug → fixed**: the poster got "left your task" and "waited too long" (two reasons); the worker was never told. Now the poster gets one notice and the worker gets "That hire has ended" |
| 17 | Worker walks away from a paid hire: full refund, task reopens | OK (SQL test, e2e); the poster is still told who left |
| 18 | Worker walks away from an unpaid hire | OK (e2e h): the poster is told, nothing can be paid for it afterwards |
| 19 | Auto-hire (first offer at or under the price) | OK: locks the task, skips a worker who cannot be paid yet, opens the hold |
| 20 | Exact address and phone only after hire | OK: they unlock at TASK_STARTED, which needs the money held |
| 21 | Work submitted → approve & release → worker paid, poster's records | OK: hold → release_asked → released; ledger released + fee + commission = charged (SQL test, e2e) |
| 22 | Release notice wording to the worker | **Bug → fixed**: "your earnings will show in your wallet soon" under Plan B (no wallet); now "being sent to your bank or UPI" |
| 23 | 3-day auto-complete | Money OK; a dispute or a request for changes stops it. **Bug → fixed**: the poster was never told the work was approved for them; now "Approved for you after 3 days" |
| 24 | "Approve within 24 hours" reminder | **Bug → fixed**: sent once per task, so after changes and a new delivery the poster got no warning before the automatic approval; now once per delivery |
| 25 | Report a problem → money stays held; staff decide either way or split | OK (SQL tests): worker wins = release, poster wins = full refund, split adds up to the charge |
| 26 | Cancel before hire | OK: no money involved |
| 27 | Cancel after hire, before payment | OK: the hold ends, nothing charged |
| 28 | Cancel after payment, before start | OK: full refund of price + fee (SQL test, e2e d) |
| 29 | Cancel after start (5% fine) | Money OK (fine to the worker, rest back; e2e e). **Bug → fixed**: the refund notice said "₹98 is going back" with no reason; it now says ₹5 went to the worker for the time spent. The Orders list said "Your refund has started" and also called the old escrow refund, which under Plan B found nothing; now it names the fine and skips the old call |
| 30 | Wallet "Refunded to you", Transactions tabs All / Earnings / Spending / Refunds | Refund under Refunds only, charge under Spending only: OK. **Bug → fixed**: "All" mixed the person's worker rows into Hire mode ("Sent to your bank", "Held for you"); "All" now follows the mode. **Bug → fixed**: tapping a worker row opened the poster's task page; it opens the job |
| 31 | Wallet held amounts per task, "How fees work" numbers | OK: read the live settings through `useFees` (3%, 10%, 5%), same as `packages/rules` |
| 32 | Every amount shown vs the database | OK: whole-database check and `scripts/money-amounts-check.mjs` (30 holds, all match) |
| 33 | Set a new date | OK: only on OPEN tasks (216) |
| 34 | Top up an open task (slider, fee line) | OK: only on OPEN requests; the fee is added at hire, never on the top-up; an existing hold is never touched |
| 35 | Repeat when done | OK: posts a copy with no money attached |
| 36 | Also-notify, flash drop, emergency | OK: flash drop goes through auto-hire, which opens a hold |
| 37 | Hunt under Plan B | See "Left": posting is allowed, accepting a find is refused |
| 38 | Edit and delete in each state | OK: edit only while OPEN (table rules); delete is `cancel_task` with the rows above |
| 39 | Guest posting then sign-in | OK by code and unit tests (`guestHandoff`): only the guest's own sign-in keeps the half-made post |
| 40 | Tapping a phone push | **Bug → fixed**: every push opened the Notifications list, never the task, and a push that opened a closed app was not routed; it now opens the same screen as the in-app list, after sign-in is restored |
| 41 | Money pushes on a locked screen | **Bug → fixed**: the Plan B money notices (refund, release, payment held, hire expired) showed names and amounts on the lock screen, against owner decision H42; now a plain line, in both push roads |
| 42 | Ask for changes with a note | **Bug → fixed**: `request_revision` took the note and dropped it, and the app sent none, so the worker was told "open it to see what to fix" with nothing there. The poster now writes what to change; it reaches the worker in the task's chat (migration 291) |
| 43 | Report a problem while the work has just started | **Bug → fixed**: the poster saw "Report a problem", and the server refused it ("cancel it instead", 148); the link now shows for the poster only once the work is late or sent |
| 44 | Poster's My Tasks row after asking for changes | **Bug → fixed**: it read "MARKED DONE · REVIEW THE PROOF"; it now reads "CHANGES ASKED · Waiting for the worker to send it again" |

## Fixed in PR #763

Migrations `290_poster_sweep_notices` (notices only; no money moves differently) and `291_revision_note_to_chat`, its SQL test
`supabase/tests/poster_notices.test.sql`, and app/function changes: `EscrowScreen.tsx` + `lib/payStep.ts`
(`payOutcome`), `OrdersScreen.tsx`, `MoneyScreen.tsx` rows + `lib/moneyText.ts` (`ledgerSide`), `PushBridge.tsx` +
`lib/push.ts` + new `lib/openNotification.ts` (shared with `NotificationsScreen.tsx`), `inngest/jobs.ts`
(`PLAIN_PUSH`), `money/index.ts` (one alert per wrong amount). Rows 2, 8, 9, 10, 11, 12, 14, 15, 16, 22, 23, 24, 29,
30, 40, 41, 42, 43, 44 above (`ActiveScreen.tsx`, `lib/taskRows.ts` for 42-44).

## Bugs left, and why

1. **Split into steps (milestones) is never paid step by step.** `payoutMode: 'milestones'` is stored, but no
   server path releases per step, under Plan B or the wallet; the whole worker share is released once at approval
   (so no money is lost). `SafeOnTaskDrop.tsx` still promises "Big jobs, paid in milestones", and step percentages
   are not checked to add up to 100. **Owner decision**: build step releases, or change the wording.
2. **A dropped, expired or walked-away hire leaves the task carrying that worker's finish date** (`bid_due_on_accept`
   moves `tasks.due_at` to the offer's date and nothing restores it). Needs a new column for the date before the
   hire; left to keep this PR to notices and screens.
3. **No poster "decline offer" and no poster counter-offer.** Not built; offers not chosen are never told either.
   A product decision, not a bug fix.
4. **Asking for changes has no timer.** `request_revision` clears `auto_complete_at`, so a poster can keep the money
   held indefinitely; the worker's only way out is a dispute. Owner decision on a limit.
5. **City Hunt under Plan B**: posting a hunt is allowed but accepting a find is refused, so finders can work with
   no way to be paid. Needs the Plan B hunt payment designed.
6. **A Plan B cancel-after-start shows no fine row** on the poster's Money list (paid ₹103, refunded ₹98, nothing
   for ₹5). The refund notice and the Orders message now say it; a ledger row needs the daily match updated too.
7. **Wallet fallback with no guard** (suspected, not reachable today): `confirm_release`, `auto_complete_due` and
   `admin_resolve_dispute` fall back to a wallet credit when a funded task has no live hold. Should raise under Plan B.
8. **Lock order** (suspected): `plan_b_expire_unpaid` locks the hold before the task while `plan_b_mark_paid`
   locks the task first; a rare deadlock is possible and the next run retries. Low impact.

Not a bug, noted: a staff dispute split refunds the whole 3% fee and keeps half the commission (by design in 255);
six REVISION_REQUESTED tasks on staging keep an old `auto_complete_at` (harmless: auto-complete only takes WORK_DONE).

## For other sessions

- **sweep-worker**: tapping "You're hired: add your UPI to start" (and `picked`, `hire_dropped`) as a worker shows a
  toast instead of the Get paid card, because an unpaid LOCKED assignment has no row action (`taskRows.ts:184`).
  Steps: hire a worker with no payout account, tap the notice as the worker. Also a `refunded` assignment on a
  reopened task reads "NOT SELECTED · Another worker started first" (`taskRows.ts:174`), wrong after an expiry.
- **main session (MoneyScreen hero)**: rows and tabs below the hero were changed here (row 30); the hero card was
  not touched.
