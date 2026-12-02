# Flow sweep, 2 Dec 2026: the worker (Earn mode) side

Owner asked (2 Dec): "manually go through each and every flow, try every possible flow, find where the logic fails, correct it and push." This file covers the **worker** side. Poster money, account/discovery, the post wizard, reviews and the service page have their own sweeps and fix sessions.

**How it was tested.**

- **Live on staging (Plan B, simulated payments):** two fake accounts, 9888000101 as worker and 9888000102 as poster, plus 103 and 104 as other workers. They called the app's own `api` door and the `money` function, the same calls the app makes. The tasks are titled `[sweep-w] …`.
- **The database's REST door:** called directly, to check whether the server, not the app, enforces the rules.
- **Code reading:** four read-only audits covering offers, the job after hire, worker money and listings, and Find work with My Work.
- **Fix checks:** unit tests for every logic fix; the new SQL rule was run inside a rolled-back transaction on the staging database. The web build of this branch was signed in as the fake worker on 127.0.0.1, to check My Work (Active and Closed tabs) and the finished job screen.

**Result key.**

- **OK**: behaves correctly.
- **Fixed**: a bug, fixed in this PR (number in the changelog).
- **Left**: a bug or gap not fixed here, with the reason.
- **Other**: belongs to another session's files. Steps are in [For other sessions](#for-other-sessions).

## 1. Mode switch, Find work, search

| Path | Result |
|---|---|
| Hire → Earn → Hire: tabs read My Work / Find work on phone tabs, native tabs and the desktop side menu | OK |
| Mode survives a reload (`taskdrop.mode`); a worker profile that isn't finished is sent back to Hire | OK |
| On reload a Hire-mode person briefly gets Earn labels until storage answers (`ModeProvider initial="worker"`) | Left (low): a cosmetic flash; fixing it means holding the first frame, a look change |
| `useSwitchMode`: a failed profile read still switches to Earn for a moment, until `SessionWatch` flips back | Left (low) |
| Find work lists only OPEN requests, never your own, never services, never a hunt past its window; blocked and hidden posts excluded by RLS | OK |
| Exact place never in a list: `loc_lat`/`loc_lng` rounded to 2 decimals (migration 074), no address column | OK |
| Distance (km, R = 6371 on client and server); remote jobs kept when a distance filter is set | OK |
| Custom price ceiling: a ₹1,000 job was hidden under a typed max of ₹1,000 (a one-tap range edge rule applied to every max) | **Fixed** (`lib/mapFilters.ts`, test) |
| Search with a place: remote matches come only from the top 200 ranked rows nationwide | Left (low): needs a second ranked read; no user report yet |
| Special characters in search, empty states, duplicates across reads, stale rows after changing place or km | OK |

## 2. Offers

| Path | Result |
|---|---|
| Offer on your own task | OK: refused by server ("your own request") |
| Offer on a hired, closed or cancelled task (another person) | OK: refused |
| Offer on a worker's service listing | OK: refused ("only requests take offers") |
| Double tap Send: three offers at once over the api | OK: one stored, two DUPLICATE |
| Double tap in the sheet: a second tap before the next render showed "already sent" over the success | **Fixed** (`BidSheet` ref guard) |
| Note under 10 characters, time 0, price 0, decimal or text price, over ₹1,00,000 | OK (api) |
| **Direct database write (REST door): a ₹1 or 1-paisa offer, a phone number in the note, a 5,000-character note, and an edit down to 1 paisa were all stored** | **Fixed** (migration 288: price ₹20 to ₹1,00,000 and note ≤ 2,000 characters now enforced in the table, checked live on staging in a rolled-back transaction, SQL test added). Contact hiding in the note is still api-only: Left, see below |
| Edit the offer before hire | OK |
| Edit after you were hired | OK: refused ("already accepted") |
| Edit after someone else was hired | OK: refused ("no longer taking offers") |
| Edit an offer whose finish date has passed (price-only change) | **Fixed**: the sheet refused "Pick a finish time from now on"; an unchanged saved date is no longer re-checked (the server checks only a changed date). Unit test |
| Auto-hire task, offer at or under the price | OK: hired at once; above the price it is a counter-offer |
| Edit an over-price offer down to the price on an auto-hire task | Left (low): editing never auto-hires (after-insert trigger only); the poster still picks |
| Withdraw an offer | Left (gap): there is no withdraw anywhere (`bids_keep_sent` blocks deletes by design, migration 161). Owner decision |
| "Work for you" list (`MyQuotesScreen`) fetches 40 and drops quoted ones, so it can look short | Left (low) |
| "You get" figure: client `round(p × 0.9)` vs server `p − round(p × 0.1)` | OK at whole rupees, which the sheet always sends |

## 3. Being picked, paying, starting

| Path | Result |
|---|---|
| Picked: notice "X picked you · you can start once they have paid" | OK |
| Paid: the worker got **two** notices at once (`task_funded` and `funded`) | Other: fixed by sweep-poster, migration 290 |
| Start before hire, before payment, twice at once | OK: refused / refused ("not paid yet") / one wins |
| Swipe to start, server refuses: the job was still marked "started" on the device (keyed by title), so tapping it again opened the job screen of a task that never started | **Fixed** (`SwipeScreen`: marked only after the server agrees; same-tick double start blocked) |
| Address and phone before hire, after hire, after start | OK: phone refused until start ("Contact details unlock when the work starts"); address only to the hired worker |
| "Get paid" payee: hire works before a payee is set (migration 282); auto-hire skips an unpayable worker | OK |

## 4. Doing the work, proof, changes, approval

| Path | Result |
|---|---|
| Proof before start; done without proof | OK: both refused |
| Mark done twice | OK: second refused |
| Double tap "Mark work done" sent the proof twice; a failed "done" then re-sent the proof on retry | **Fixed** (`ActiveScreen` ref guard; proof not re-sent on retry) |
| Poster asks for changes → worker resubmits → done again | OK |
| After changes are asked, a direct `markWorkDone` passes with the earlier proof | Left (medium-low): direct API only; the app always sends new proof first. Needs a "proof after the last revision" rule |
| The poster's change note is not stored (`request_revision` ignores `p_note`; the app sends none) | Other: poster side (sweep-poster) |
| Proof after approval, cancel or dispute after completion | OK: refused (message is the generic "You do not have permission", Left low) |
| Links or phone numbers in the proof summary are refused | OK by design (Phase 3 rule, tested in `api.test.ts`) |
| Video ≤ 60 s, files ≤ 50 MB, ≤ 10 files, summary 10–2,000 characters | OK (client, bucket and table limits agree) |
| Approve → worker's hold `released`, ₹60 offer → ₹54 to the worker (10%), ledger `on_hold` then `released`, notice "₹54 … was sent to your bank or UPI" | OK |
| Approval notice said "your earnings will show in your wallet" under Plan B | Other: fixed by sweep-poster, migration 290 |
| Auto-complete after 3 days (`auto_complete_due`, WORK_DONE only, skipped while disputed) | OK (code) |

## 5. Cancels, backing out, disputes

| Path | Result |
|---|---|
| Worker backs out: hired-unpaid, paid-not-started, started | OK on server: task reopens, poster refunded in full |
| Backing out from the Orders list happened on one tap, even mid-job | **Fixed** (confirm dialog "Step back from this job?") |
| A hired worker has no "step back" on the main My Work card or the job screen | Left (gap): adding one is a design change; owner decision |
| Poster cancels before start → worker notice "Task cancelled"; after start → worker gets the 5% fine (₹5 of ₹100, ledger `fine_paid`, notice "You get ₹5 for your time") | OK |
| **My Work showed a job the customer cancelled as "Not selected · Another worker started first"** | **Fixed** (`lib/taskRows.ts`: "Cancelled", test) |
| My Work showed a job you stepped back from (it went back to offers) as "Another worker started first" | **Fixed** ("No longer hired · This job went back to offers") |
| **My Work showed a disputed job as "Active · timer running" with "Finish and send proof"** | **Fixed** ("In review · TaskDrop team", no button) |
| My Work said "Customer confirms next" when the customer had asked for changes | **Fixed** ("The customer asked for changes. Fix it and send it again.") |
| An offer on a request the customer cancelled read "The customer chose another worker" | **Fixed** ("Closed · The customer closed this request") |
| A job that went back to offers showed ₹103 for a ₹100 offer (the hold amount, with the customer's 3% fee) | **Fixed** (`workerRows` prices it at the worker's own offer; test). Seen in the web build |
| Worker reports a problem while working; twice; then cancel/proof during the dispute | OK: second refused; cancel and proof refused |
| Worker dispute before start (direct API): "You were not part of this task" | Left (low): the app shows no Report before start; the message only misleads a direct call |
| "My complaints" can list a dispute on a job the worker was taken off; shows `updated_at` as opened | Other: `api/reads.ts` is being edited by fix-reviews-cards |

## 6. Reviews

| Path | Result |
|---|---|
| Worker reviews before approval | OK: refused |
| **A worker had no way to rate the customer**: the finished job screen had no button and the row opens the job screen | **Fixed** ("Rate the customer" on the worker's finished job screen → the existing review screen, showing the worker's offer, not the customer's total). Clicked through in the web build |
| Second review by the same worker overwrites the first (upsert) | Other: fix-reviews-cards (review once, migration 284) |

## 7. Worker money (Wallet, streaks, goal)

| Path | Result |
|---|---|
| Held for you, sent to bank or UPI, poster rows kept out of worker totals | OK (`my_money_ledger` per user) |
| Weekly earnings bars ignored a late-cancel fine paid to the worker, while "earned this month" counted it | **Fixed** (`lib/weeklyEarnings.ts` counts `released` and `fine_paid`, test) |
| "Earned this month" sums only the newest 100 ledger rows | Other: `MoneyScreen.tsx` (main session) |
| Month and week boundaries use the phone's clock; `my_streaks` uses IST | Left (low): one shared IST helper needed across Wallet, Money and Streaks |
| Streaks "this week earned" is recomputed from the current commission, not the real released amount | Left (medium-low): SQL `my_streaks` change; differs only after a commission change or a split |
| Saving a weekly goal said "Could not save your goal" when only the reload failed | **Fixed** (`StreaksScreen`) |
| Re-saving an active payee re-notifies every waiting poster (282) | Left (low) |

## 8. Worker service listings ("I will …")

| Path | Result |
|---|---|
| Create, edit, take down; owner and status checked by RLS and `remove_listing` | OK |
| A price of ₹20–₹49 was refused ("at least ₹50") although the rule is ₹20; no client maximum | **Fixed** (`lib/listingPrice.ts` from `PRICE_LIMITS`, test) |
| **Editing a listing that was taken down (or failed to load) silently published a brand-new listing**; a failed read spun forever | **Fixed** (goes back with a message; an edit route never creates) |
| Pause / resume a listing | Left (gap): no such feature exists; only take-down |
| A listing's text can reach the poster's new task through "Create similar" (`aiPost` `similar` from a service) | Other: fix-post-wizard |

## Left: needs an owner decision

1. **Withdraw an offer.** There is none. A worker who can no longer do it must wait to be hired, then step back.
2. **"Step back" on the main My Work card and the job screen.** Today only the Orders list has it.
3. **Contact hiding for direct database writes.** Phone numbers and links in offer notes, chat and proof are refused only in the `api` function. A direct REST write skips it. A full fix moves those writes behind SQL functions with the same masking, which is a bigger change.

## For other sessions

- **fix-reviews-cards** (`lib/myTasksBoard.ts`, `components/myTasks/*`):
  - The new worker row states from `lib/taskRows.ts` are `CANCELLED`, `NO LONGER HIRED`, `IN REVIEW · TASKDROP TEAM` and `CLOSED`. They fall to the default pill (capitalised, tone `closed`). Give `IN REVIEW · TASKDROP TEAM` a `problem` pill and `workerStage` 4 if you want them richer.
  - `submit_review` upserts, so a second review edits the first. You are already on this (284).
  - `listMyDisputes` (`api/reads.ts:698`) includes `refunded` assignments and an unordered limit. `DisputesScreen` shows `task.updated_at` as the opened date.
- **sweep-poster:**
  - `request_revision` drops `p_note`, and `ActiveScreen.askChanges` sends none, so the worker never sees what to change.
  - The poster sees "Report a problem" during `TASK_STARTED`, but `open_dispute` refuses it ("cancel it instead").
  - The poster's `REVISION_REQUESTED` row reads "MARKED DONE · REVIEW THE PROOF" (`taskRows.ts` `posterRow`).
  - The double "paid" notice and the "wallet" wording are already in your 290.
- **main session** (`MoneyScreen.tsx`): "earned this month" sums only the newest 100 ledger rows (about 3 rows per job), so a busy worker undercounts. Month and week boundaries use the phone's clock, not IST.
- **fix-post-wizard:** `AiPostScreen` takes `params.similar` from any task, including a worker's own service listing ("Create similar" in `TaskManageScreen`, `OrdersScreen`, `HomeNeeds`, `MyTasksScreen`, `NotifyHelperSheet`). A listing's "I will …" title, price and description then prefill a poster's request. Ignore `similar` when `similar.kind === 'service'`. Also check that `postWizardStore` compares the owner on load.

## Changelog

- 2 Dec 2026: first sweep. Fixes in PR (see below).
