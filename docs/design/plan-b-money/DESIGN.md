# Plan B money flow: both ways to hold the money (tasks 2.21 and 2.21b)

One document for both Plan B money flows (owner, 9 Dec 2026: "include the Razorpay payment plan and the TaskDrop
bank account payment plan inside the same doc").

- **Part A, Plan B (current):** the customer pays by Razorpay, the money sits in **TaskDrop's own bank account**,
  and TaskDrop sends the worker's share after approval. Built 9 Dec 2026, migration 341, task 2.21b.
- **Part B, Razorpay Plan B (kept):** Razorpay Route holds the money and releases it to the worker. Built 18-21 Nov
  2026, migration 195, task 2.21. Waits for Razorpay to allow holding for TaskDrop.

Both use the same prices and sums (`packages/rules` `planBSplit`), the same holds table, the same app screens and
the same safety rules (Part B sections 2, 2a, 3 and 6 apply to both). Only **who holds the money** and **how the worker is
paid** differ.

**[Open the six payment diagrams in your browser](flows.html)** · [Documents](../../ULTIMATE_PLAN.html#documents)

## Who holds the money?

Both paths start at Razorpay Checkout. Follow each branch to see who holds the funds during the task and who sends the worker's share.

```mermaid
flowchart TD
    pay["Customer pays for one task at Razorpay Checkout"]
    pay -->|"Part A · TaskDrop bank account"| bank["Razorpay settles the payment into TaskDrop's bank account"]
    pay -->|"Part B · Razorpay Route"| route["Razorpay Route holds the worker's share for their linked account"]
    bank -->|"Task approved"| due["TaskDrop queues the worker's payout"]
    due --> sent["TaskDrop sends the payout by UPI or bank transfer"]
    route -->|"Task approved"| release["TaskDrop asks Razorpay to release the transfer"]
    release --> worker["Razorpay settles the worker's share to their linked account"]
    classDef held fill:#ddf4ee,stroke:#177965,color:#103b32,stroke-width:2px;
    classDef outcome fill:#e8efff,stroke:#355dc4,color:#172e70;
    class bank,route held;
    class sent,worker outcome;
```

TaskDrop keeps its commission and service fee in both paths. With Part A, a payout marked **due** still has to be sent. Part B depends on Razorpay enabling Route for TaskDrop.

### Hiring one worker

The poster accepts an offer and the task locks.

```mermaid
flowchart TD
    start["Offer accepted"]
    start -->|"Missing payout details"| n00["Worker adds UPI or bank details"] --> n01["Checkout becomes available"]
    start -->|"Details ready"| n01
    n01 --> n20["Customer pays. Wait for confirmation."]
    n20 -->|"Payment confirmed"| n10["Task is funded"] --> n11["Worker finishes and marks it done"] --> n12["Poster has three days to approve or report a problem"]
```

## The two plans side by side

| | Plan B (current) | Razorpay Plan B (kept) |
|---|---|---|
| `money_provider` | `taskdrop_account` (default) | `razorpay_route` |
| Customer pays | Razorpay checkout, ordinary order | Razorpay checkout, order with an on-hold transfer |
| Who holds the money | TaskDrop's bank account (where Razorpay settles) | Razorpay Route, marked for the worker |
| On approval | A payout row "due"; TaskDrop sends the share (by hand now, RazorpayX later) | Razorpay releases the on-hold transfer to the worker |
| Commission and fee | Stay in TaskDrop's account | Stay with TaskDrop at Razorpay, settled to its bank |
| Refund | Ordinary Razorpay refund from the Razorpay balance | Razorpay refund plus transfer reversal |
| Worker setup ("Get paid") | UPI or bank, kept privately by TaskDrop | A Razorpay linked account (PAN, UPI or bank) |
| What it needs | A bank account for TaskDrop money only | Route opened for TaskDrop (₹40 lakh turnover rule) |
| Status | Built 9 Dec, waits for CA + lawyer before real money | Built, waits for Razorpay |
| Test stand-in | `simulated` (staging only) | same |

**Switching.** Change `money_provider` in admin Settings. Each hold keeps the provider it was paid with
(`task_holds.provider`), so money already in flight finishes on its own plan. Workers set up "Get paid" again for
the new plan the first time they are hired under it.

---

# Part A. Plan B (current): TaskDrop's bank account holds the money

## A1. Why and how

Owner, 9 Dec 2026: Razorpay will not hold the money for us yet (Route needs ₹40 lakh turnover, Escrow ₹5 crore).
So for now:

1. The poster pays by Razorpay checkout. The payment settles into **TaskDrop's own bank account** (the account
   on TaskDrop's Razorpay merchant account; today the owner's own account).
2. When the poster approves, TaskDrop sends the worker's share from that bank account (UPI or bank transfer).
3. The commission and service fee simply stay in the account.
4. Refunds go back to the poster's card or UPI through Razorpay's normal refund call.

It must be easy to switch later, without changing workers' or posters' screens:
- when **RazorpayX** opens for us, the worker payout is sent by the RazorpayX Payouts API instead of by hand;
- when Razorpay allows holding (Route / Escrow), the whole provider switches back to "Razorpay Plan B".

## A2. How the worker is paid: the payout rail

Under current Plan B a second setting picks how the worker is paid:

| `money_payout_rail` | What happens on approval | Needs |
|---|---|---|
| `manual_bank` (default) | A payout row "due" appears in admin **Payouts**. Staff pay from the bank app and type the UTR. | nothing |
| `razorpayx` | Inngest job sends it with RazorpayX `POST /v1/payouts` (idempotency key = the payout row's id); webhook marks it sent. | RazorpayX current account, secret `RAZORPAYX_ACCOUNT_NUMBER` |

Each hold keeps the provider it was paid with (`task_holds.provider`) and each payout row keeps its rail, so a
switch never breaks money already in flight. Switching rails needs no worker action: payout details are kept
(see below) and a RazorpayX contact + fund account is made on the first RazorpayX payout.

**One payout is one transfer (migration 426).** A RazorpayX payout is `failed` only when RazorpayX says so, or refused
it and has nothing under our reference. Every other answer leaves it `sending`: after 10 minutes the job looks it up by
reference, then repeats the same request. Its destination is fixed from the first attempt (`private.payout_sends`,
removed when there is an answer), staff cannot mark it failed meanwhile, and one still `sending` after 3 hours is asked
about. Money the bank sends back (`payout.reversed`, also after `processed`) makes it `failed` again with
`returned_at` set and a `payout_returned` ledger line; staff then pay it by hand.

**Closing an account (migration 425).** An account with a payout due, sending or failed cannot be deleted. When it is
deleted, its UPI ID or bank account is removed at once; `worker_payouts` keeps the amount, dates, status and reference.

### From due to sent

TaskDrop bank only. Approval or a cancellation fee creates a payout marked due. The worker has yet to be paid.

```mermaid
flowchart TD
    start["Payout due"]
    start -->|"Manual bank · default"| n00["Staff send UPI or bank transfer"] --> n01["Record the bank reference (UTR)"] --> n02["Mark sent and notify worker"]
    start -->|"RazorpayX · when enabled"| n10["Claim due payout and mark sending"] --> n11["Wait for the provider’s confirmation"] --> n12["Processed → sent. Failed → alert staff."]
```

## A3. Database contract (migration 341, `20261210100000_341_taskdrop_account_hold.sql`)

- `'taskdrop_account'` allowed in `payout_accounts.provider`, `task_holds.provider`, `task_funds.provider`.
- Setting `money_payout_rail` ('manual_bank' default). Any `money_provider = 'razorpay_route'` row becomes
  `'taskdrop_account'` (Route never ran with real money).
- Ledger kinds add `'paid_out'` (money actually left TaskDrop's account to the worker).
- `private.payout_destinations` (service role only, never exposed): `user_id pk, method ('upi'|'bank'),
  upi, account_number, ifsc, holder_name, razorpayx_contact_id, razorpayx_fund_account_id, updated_at`.
- `public.worker_payouts`: `id uuid, hold_id, task_id, worker_id, amount_minor > 0, kind ('release'|'fine'),
  rail ('manual_bank'|'razorpayx'), status ('due'|'sending'|'sent'|'failed'|'cancelled'), payout_key unique,
  provider_payout_id, utr, note, attempts, moving_until, sent_by, sent_at, created_at, updated_at`.
  Worker reads own rows through `public.my_payouts()`.

### A3a. RPCs (service role)

| RPC | Args | Returns |
|---|---|---|
| `plan_b_save_destination` | `p_user uuid, p_method text, p_upi text, p_account_number text, p_ifsc text, p_name text` | void |
| `plan_b_payouts_to_send` | `p_limit int default 20` | `setof uuid` (due rows with rail razorpayx; none while `money_paused`) |
| `plan_b_claim_payout` | `p_payout_id uuid` | jsonb `{payout_id, key, amount_minor, worker_id, method, upi, account_number, ifsc, holder_name, razorpayx_contact_id, razorpayx_fund_account_id, attempts}` or null. Claim lasts 10 min, status -> 'sending'. Refused (null) while `money_paused`. |
| `plan_b_save_payout_ids` (426, replaces `plan_b_save_razorpayx_ids`) | `p_payout_id uuid, p_contact_id text, p_fund_account_id text` | void |
| `plan_b_payout_returned` (426) | `p_payout_id uuid, p_ref text, p_note text` | text status. The bank sent the money back; repeats and late messages change nothing. |
| `plan_b_payouts_to_check` (426) | `p_limit int default 20` | `id, provider_payout_id` of payouts `sending` for 3 hours |
| `plan_b_record_payout` | `p_payout_id uuid, p_ok boolean, p_ref text, p_utr text, p_note text, p_final boolean` | text status. `p_ok and p_final` -> 'sent' (+ ledger `paid_out`, worker told). `p_ok and not p_final` -> stays 'sending' with ref (RazorpayX "processing"; the webhook finishes it). `not p_ok` -> 'failed' (staff told). |
| `plan_b_payout_by_ref` | `p_ref text` | uuid (for the webhook) |

### A3b. `plan_b_record_move` change

For a hold whose `provider = 'taskdrop_account'`, a successful **release** also inserts one `worker_payouts`
row (`kind` 'release' or 'fine', rail = `money_payout_rail` now, key = `payout:` + release_key) and the
worker's notice says "Approved. TaskDrop is sending ₹X to your UPI or bank, usually within one working day"
instead of "was sent". The adapter's `release()` returns `{ ok: true, ref: "payout:" + key }`; nothing leaves
the account at that moment. Refunds are unchanged (a real Razorpay refund).

### A3c. Admin RPCs (`private.assert_money_staff()`, every call audited)

| RPC | Args | Returns |
|---|---|---|
| `admin_worker_payout_queue` | `p_status text default 'due'` | rows: `id, task_id, task_title, worker_id, worker_name, amount_minor, kind, rail, status, method, upi, account_number, ifsc, holder_name, utr, note, created_at, sent_at`. Full UPI/account only for `due`/`failed` rows, masked otherwise. |
| `admin_mark_payout_sent` | `p_payout_id uuid, p_utr text, p_note text default null` | `worker_payouts` row. Only from due/failed and only manual_bank (or a failed razorpayx). UTR 6-40 letters/digits. |
| `admin_mark_payout_failed` | `p_payout_id uuid, p_note text` | row. Only from due/sending. |
| `admin_worker_payout_totals` | none | jsonb `{due_minor, due_count, sent_today_minor, failed_count}` |

## A4. Server adapter (`supabase/functions/_shared/money/taskdropAccount.ts`)

`taskdropAccountProvider(cfg: RazorpayConfig, f?: Fetch): MoneyProvider` with `name = "taskdrop_account"`:
- `setupPayee`: no outside call. `accountId = "td_" + userId without dashes (first 16)`, status `active`,
  hint as today, and a new optional field `PayeeResult.destination` that the money function saves with
  `plan_b_save_destination`. Route never returns `destination`.
- `payeeStatus`: always active.
- `startPayment` / `checkoutPage` / `readPayment`: a normal Razorpay order (no `transfers`), notes
  `hold_order`, same hosted checkout as Route.
- Invite rounds: `startFunding`, `readAuthorization` as Route; `captureToHold` captures and refunds the
  difference, no transfer; ref = `pay:` + paymentId.
- `release`: returns `{ ok: true, ref: "payout:" + move.key }` (no call).
- `refund`: Razorpay refund on the payment for `move.amountMinor`, keyed (look for an earlier refund with the
  key first), same as Route minus transfer reversals.
- `verifyWebhook`: as Route, plus RazorpayX `payout.processed` / `payout.reversed` / `payout.failed` events
  mapped to a new `WebhookEvent.kind` `"payout.update"` with `payoutRef`, `payoutState`, `utr`.

`supabase/functions/_shared/money/razorpayxPayouts.ts`: `sendPayout(cfg & { accountNumber }, claim, f)` makes the
contact and fund account when the ids are missing (returns them to save), then `POST /v1/payouts` with header
`X-Payout-Idempotency: <payout id>` (4 to 36 characters), mode `UPI` / `IMPS`, purpose `payout`, `queue_if_low_balance: true`.

### When money needs attention

Check the original transaction and reference before any manual payment.

```mermaid
flowchart TD
    start["Which event occurred?"]
    start -->|"Payout failed"| n00["Staff check for an existing transfer"] --> n01["If unpaid, send manually and record the UTR"]
    start -->|"Refund requested"| n10{"Razorpay balance sufficient?"}
    n10 -->|"Yes"| original["Refund to original payment method"]
    n10 -->|"No"| n11["Staff review failed hold for manual refund"]
    start -->|"Emergency pause"| n20["Stop new payments and releases"] --> n21["Refunds continue"]
    start -->|"Nightly reconciliation"| n30["Compare ledger with settlement report"] --> n31["Flag any mismatch for review"]
```

## A5. Risks to keep in front of the owner

- Holding customers' money for someone else in a personal account is the thing RBI's payment aggregator rules
  are about. Use a **separate account used for nothing else**, and real money still waits for the CA + lawyer
  yes (plan S.3). Sold as "TaskDrop Guarantee" (TaskDrop is the seller), GST is on the full price once registered.
- Razorpay takes refunds from the Razorpay balance, not the bank. After settlement the balance can be too low,
  so a refund can fail; it then shows in admin as a failed hold to send by hand.
- Payout details (UPI / bank) are now stored by TaskDrop, in a private table only the server reads. The
  privacy page must say so.

---

# Part B. Razorpay Plan B: Razorpay Route holds the money

Part B keeps its section numbers (1 to 9) from 18 Nov 2026, because code comments point at them (for example
"DESIGN.md §5").

Written 18 Nov 2026, when you said "lock the Plan B feature for payments and implement the Plan B design".
Plan B is now **locked**: TaskDrop never holds a balance. Each task is paid for on its own, the payment
company holds the money, and the app's wallet becomes a read-only record of each task's money.
(That is the 18 Nov wording for Razorpay Plan B. Under Part A, TaskDrop's own account holds each task's money until
approval; people still have no wallet balance.)

The payment company is **Razorpay Route** (decision 3, decided 19 Nov 2026: "we will be using Razorpay for
Plan B"; Cashfree is out). The provider details, with every point still to confirm in writing, are in
[`docs/integrations/razorpay-route.md`](../../integrations/razorpay-route.md). One risk stays open: Route's
documented rule asks for more than ₹40 lakh domestic turnover, so S.4 asks Razorpay in writing whether a new
TaskDrop can have it.

## 1. What changes, in one table

| Today (Plan A, wallet) | Plan B (locked) |
|---|---|
| The poster tops up a wallet, then pays for tasks from it | The poster pays for **this one task** at the payment company when they hire |
| Money sits in TaskDrop's own account | Money sits **on hold at the payment company**, marked for the chosen worker |
| On approval the worker's wallet gets the earnings, which clear for 7 days, then the worker asks to withdraw | On approval the server tells the payment company to **release** the worker's share to the worker's bank or UPI |
| A cancelled task's money goes back into the wallet | A cancelled task's money goes back to the **card or UPI it came from** |
| The wallet screen shows a balance | The wallet screen shows a **record**: paid, on hold, released, refunded. No balance |
| Withdraw screen, Add money sheet | Gone under Plan B. Workers add their bank or UPI once ("Get paid" setup) |

## 2. How money moves (the rows every money test covers)

### Approval, cancellation and dispute

The worker marks the task done, and the poster has three days to approve it or report a problem. The outcome below determines whether the worker is paid, the poster is refunded, or both.

```mermaid
flowchart TD
    funded["Customer payment confirmed"] --> event{"What happens to the task?"}
    event -->|"Poster approves, or review window ends"| release["Release the worker's share"]
    event -->|"Poster cancels before work starts, worker is late, or worker leaves"| refund["Refund the full charge to the original card or UPI"]
    event -->|"Poster cancels after work starts and the worker is on time"| split["Pay the worker 5% of the offer and refund the rest of the charge"]
    event -->|"Poster reports a dispute"| hold["Keep funds on hold while staff review"]
    hold -->|"Staff decide for the worker"| release
    hold -->|"Staff decide for the poster"| refund
    classDef paid fill:#e8efff,stroke:#355dc4,color:#172e70;
    classDef returned fill:#ddf4ee,stroke:#177965,color:#103b32;
    classDef review fill:#fff2d8,stroke:#99701d,color:#533800;
    class release paid;
    class refund,split returned;
    class hold review;
```

**Example using the rates below.** On a ₹1,000 offer, the customer pays ₹1,030. For an approved task, the worker's share is ₹900 and TaskDrop's share is ₹130. If the poster cancels after work starts and the worker is on time, the worker receives ₹50 and the customer gets ₹980 back. A full refund returns ₹1,030.

Amounts, all in paise, worked out in one place (`packages/rules` `planBSplit`, and the same sums in
`private.plan_b_amounts` in the database):

- `offer` = the price the poster accepted.
- `charged` = `round(offer × 1.03)`: what the poster pays (the 3% service fee is inside it).
- `commission` = `round(offer × 0.10)`, the admin-set rate.
- `worker_share` = `offer − commission`, never more than `charged`.
- TaskDrop keeps `charged − worker_share` (fee + commission).

| # | Moment | What the server does | Who holds the money |
|---|---|---|---|
| 1 | Poster hires (offer accepted) | The task is LOCKED and a **hold** row is opened, "waiting for payment". If the worker has not added UPI or bank yet, they are asked to now, and the poster's Pay waits until they have (migration 282) | Nobody yet |
| 2 | Poster pays | Razorpay takes `charged` on an Order whose transfer marks `worker_share` for the worker's linked account, **on hold**. The hold becomes "held", the task is funded, work can start | Razorpay |
| 3 | Worker marks done | Nothing moves. 3 days to approve or report | The payment company |
| 4 | Poster approves, or 3 days pass | The hold becomes "release asked". The money worker releases `worker_share` to the worker. TaskDrop's part settles to TaskDrop | Worker and TaskDrop |
| 5 | Poster cancels before work starts | Full refund of `charged` to the original card or UPI | Back to the poster |
| 6 | Poster cancels after work starts | `fine` = `round(offer × 0.05)` is released to the worker; `charged − fine` is refunded. No fine when the worker is late (agreed date passed; later if the customer paid late or moved the date after the offer: `tasks.free_cancel_at`, migration 335): full refund | Split |
| 7 | Worker walks away | Full refund of `charged`; the task opens again; a new hire pays again | Back to the poster |
| 8 | Dispute | The hold stays on hold. Staff decide: worker wins = row 4, poster wins = row 5 | The payment company |

## 2a. Pay once, invite several, first to accept gets it (owner, 2 Dec 2026; migration 292)

The poster ticks up to 5 offers (setting `plan_b_max_invites`), pays once, and the first invited worker to tap
Accept is hired. Nobody is chosen when the poster pays, and Route can only hold money for a named linked
account, so the payment is taken in two steps and TaskDrop's own account never holds it:

```mermaid
flowchart TD
    invite["Poster invites up to five workers"] --> authorize["Razorpay authorises the highest checkout amount"]
    authorize --> waiting{"Does an eligible worker accept first?"}
    waiting -->|"Yes"| capture{"Did capture succeed?"}
    capture -->|"No"| reopen["Undo hire, reopen task and alert staff"]
    capture -->|"Yes, but task already cancelled"| back["Refund the full charge"]
    capture -->|"Yes · Route"| transfer["Razorpay holds the winner's share for their linked account"]
    capture -->|"Yes · TaskDrop bank"| account["Record the hold for TaskDrop settlement"]
    account --> funded
    transfer --> funded["Task is funded. Refund the difference if the winner's price is lower."]
    waiting -->|"No: invites end or are cancelled"| expire["Razorpay releases the authorisation. No payment is collected."]
    classDef auth fill:#fff2d8,stroke:#99701d,color:#533800;
    classDef held fill:#ddf4ee,stroke:#177965,color:#103b32;
    class authorize auth;
    class transfer,funded held;
```

| # | Moment | What happens | Who holds the money |
|---|---|---|---|
| I1 | Poster invites | A **round** (`task_funds`) and one `task_invites` row per offer, at the price the poster saw. The amount is the dearest offer's `charged`. Before payment, a new pick replaces the round. Workers see nothing yet | Nobody |
| I2 | Poster pays | A Razorpay Order with `payment.capture = manual`: the payment is only **authorised** (blocked for the poster). `payment.authorized` (webhook or the app's sync) opens the invites; Razorpay's own give-back clock is the accept window (24 h, `plan_b_invite_hours`) + 2 h | Blocked at Razorpay, not collected |
| I3 | First worker accepts | Under the task's row lock: the worker must have an active payee account; the hire is made as `lock_bid` makes it; the others become "lost" and are told. The money function then **captures** the payment, makes a held transfer of `worker_share` to the winner (`POST /payments/:id/transfers`, on_hold) and refunds `amount − charged` if a cheaper offer won. From here it is row 2 onwards | Razorpay, held for the winner |
| I4 | Poster cancels one invite / all, the last invitee says no, 24 h pass, or the task is cancelled | The round ends with nothing collected; Razorpay gives the authorisation back by itself (no fee is lost) | Back to the poster |
| I5 | Capture refused (for example the authorisation lapsed) | The hire is undone and the task opens again; staff are told | Back to the poster |
| I6 | Task cancelled after an accept, before the capture | The capture still runs and `plan_b_mark_paid` sends it all straight back | Back to the poster |

Safety: the winner's hold gets the round's order id only when the capture is recorded, so Razorpay's own
"captured" message can never mark it paid before the held transfer exists. A single hire is refused while a
round is live. The capture is keyed (`capture:<round>`, `:extra` for the difference), claimed for 10 minutes and
retried hourly by `money-moves`. The ledger writes the difference as paid and refunded, so the nightly match
adds up; an invite paid late at night and accepted after midnight can still show a one-day difference there.
Open with Razorpay (S.4 question 5): manual capture on our account, early release of an authorisation.

## 3. Three safety rules

1. **Nothing pays twice.** Every provider message is recorded once (the webhook keeps the event id).
   Every release and refund has its own key (`release:<hold id>`, `refund:<hold id>`), sent to the payment
   company as its idempotency key and stored on the hold, so a repeat call or a double tap cannot move
   money a second time. A hold moves through its states only forward, under a row lock.
2. **A daily match.** Each night the server adds up its own ledger for the day and compares it with the
   payment company's settlement report. Any difference is written to `money_match_runs` and raises the
   `money_mismatch` alarm (task 2.11).
3. **An emergency stop for money.** One switch in the admin app (Admin role, authenticator code, written
   to the audit log) pauses **new payments and releases** at once: every server path reads it on every
   call, so it takes effect in under a minute, with no app release. **Refunds keep working.**

## 4. Database (migration 195, adds only)

| New thing | What it is | Who can read it |
|---|---|---|
| setting `money_flow` | `wallet` (today) or `plan_b`. **The undo switch.** | server |
| setting `money_provider` | `razorpay_route` or `simulated` (staging only) | server |
| setting `money_paused` | the emergency stop | server; admin app shows it |
| table `payout_accounts` | the worker's account at the payment company: provider, provider account id, status (`pending`, `active`, `rejected`). **No bank or UPI numbers are stored**: they go straight to the payment company | the worker (own row), money staff |
| table `task_holds` | one row per paid task: provider ids, the amounts above, the state, the release and refund keys | the poster and worker of that task, money staff |
| table `money_ledger` | append-only record of every money event (charge, hold, release, commission, fee, refund, fine). Rows can never be changed or deleted. Closes **H34** | each person sees their own rows; money staff see all |
| table `money_match_runs` | one row per nightly match | money staff |

Hold states (forward only):

```
awaiting_payment ─► held ─► release_asked ─► released
        │             ├──► refund_asked ─► refunded
        │             └──► split_asked  ─► split        (cancel after start)
        └──► expired  (not paid within 24 h, or the poster dropped the unpaid hire: the task opens again)
any "…_asked" ─► failed (provider refused; staff can retry)
```

A dispute has no state of its own: the hold simply stays `held` until staff decide (row 8).

Changed functions, **only when `money_flow = 'plan_b'`** (under `wallet` they behave exactly as today):

- `lock_bid` and the auto-hire trigger: no wallet charge. Open the hold. Since migration 282 `lock_bid`
  (a worker the poster picks) also hires a worker without an active payout account, who is told to add
  UPI or bank; `plan_b_checkout_terms` refuses the poster's payment until the account is active, and the
  poster is told when it is. Auto-hire still skips such a worker: nobody chose them, and an unpaid hire
  would block the task for up to 24 h. The poster can drop any unpaid hire (`plan_b_drop_unpaid_hire`, 282;
  since 332 also when the worker can be paid) and pick another offer at once. A payment that lands after the
  drop finds the hold expired and `plan_b_mark_paid` sends all of it back. The hold ends as expired, the task reopens, the worker keeps their offer and is told.
- `confirm_release`, `auto_complete_due`, `admin_resolve_dispute` (worker wins): no wallet credit. The
  hold moves to `release_asked` and an outbox event `money_move` is written.
- `cancel_task` and `admin_resolve_dispute` (poster wins): no wallet refund or fine credit. The hold moves
  to `refund_asked` or `split_asked`.
- `credit_topup`, `pay_task_from_wallet`, `hunt_accept_find`'s wallet charge: refused ("Top-ups are
  closed. Pay for each task when you hire."). Withdrawing an old leftover balance still works, so no one's
  money is stuck (staging only; production starts with no balances).

New functions (service role only, except the reads):

- `plan_b_checkout_terms(task)`: the amounts and ids the `money` function needs to start a payment.
- `plan_b_mark_paid(hold, provider ids, amount)`: amount must match `charged` exactly, else the hold is
  kept for a person (as H76 does today). Sets the task funded, writes ledger rows.
- `plan_b_claim_move(hold)` / `plan_b_record_move(hold, ok, provider ref)`: the two halves around every
  outside call, so a crash between them is found and retried, never repeated blindly.
- `my_money_ledger()`, `my_payout_account()`: the reads for the app.
- `admin_set_money_paused(on, reason)`: the emergency stop (admin + authenticator + audit row).
- `record_money_match(day, provider total, detail)`: the nightly match.

**Undo.** The quick undo is `money_flow = 'wallet'`: every changed function goes back to today's path
at once. The full undo, `docs/design/plan-b-money/undo_195.sql`, drops only the new tables, settings and
functions; the changed function bodies can stay because under `wallet` they are today's code.

## 5. Server (Edge Functions and Inngest)

- `supabase/functions/_shared/money/`: one **provider interface** with two adapters: `razorpayRoute.ts`
  and `simulated.ts`. The simulated adapter refuses to run unless the database's `environment` setting
  says `staging`, so the whole flow can be tested before Razorpay turns Route on for a test account.
- Razorpay calls: the worker becomes a **linked account** (`POST /v2/accounts`, individual); each hire is
  an **Order** with `transfers[{account, amount: worker_share, on_hold: true}]`, paid on Razorpay's hosted
  checkout (not a Payment Link, which cannot carry the held transfer); release is
  `PATCH /v1/transfers/:id {on_hold:false}`; a refund is `POST /v1/payments/:id/refund` (a split first
  reverses the refunded part of the transfer). Razorpay documents no idempotency header there, so each
  refund carries our key in `receipt` and `notes`, and we look for it before sending again.

  ```ts
  interface MoneyProvider {
    setupPayee(input): Promise<{ accountId; status }>        // worker's bank/UPI + PAN go straight to the provider
    payeeStatus(accountId): Promise<status>
    startPayment(hold): Promise<{ orderId; checkoutUrl }>     // charged, with worker_share marked on hold
    readPayment(orderId): Promise<{ paid; paymentId; transferId; amount }>
    release(hold, key): Promise<{ ref }>                      // worker_share (or the fine) to the worker
    refund(hold, amount, key): Promise<{ ref }>               // back to the original card or UPI
    settlementTotal(day): Promise<{ total; rows }>            // for the daily match
    verifyWebhook(rawBody, headers): Promise<Event | null>
  }
  ```

- `supabase/functions/money` (signed-in callers): `checkout`, `sync`, `payout-setup`, `payout-status`,
  `settle` (runs this task's waiting release or refund straight away, so the poster sees it happen).
  Same guards as the `razorpay` function today: key guard, account standing, rate limit, safe return URL.
- `supabase/functions/money-webhook` (public, signature checked first): payment paid, transfer
  settled or failed, refund processed, payee account activated.
- Inngest: `money-moves` runs hourly and on each `money_move` event, and retries every waiting
  release or refund; `money-match` runs nightly at 02:30 IST.
- Every path calls the emergency-stop check first. Refunds skip it.

## 6. App screens

| Screen | Plan B change |
|---|---|
| Wallet tab | Becomes **Money**: "On hold", "Released", "Refunded" totals and a list of each task's money from `my_money_ledger`. No balance, no Add money, no Withdraw. Workers see a "Get paid" card until their account is active |
| Pay for this task (EscrowScreen) | "Pay ₹X" opens the payment company's checkout (in-app sheet on Android, new tab on web, as Add money does today), then waits for "held". Shows the offer, the 3% fee and "Held by <payment company> until you approve" |
| Hire buttons (Compare, Task manage, Hunt) | After hiring, go straight to Pay for this task. No more "not enough in your wallet" sheet. A worker not set up to be paid shows "Can be hired once they add their bank" |
| Get paid setup (new sheet, from Money and from the first offer) | Name as on PAN, PAN, then UPI or bank. Sent straight to the payment company; the app keeps only the status |
| Auto-hire on Post | No wallet check. The offer is accepted automatically and the poster is asked to pay |
| Header menu | "Wallet · Balance ₹x" becomes "Money" |

All copy keeps the two palettes: paying and holding in jade, earning and released money in royal blue.

## 7. Admin app

- **Money stop** switch on the Money page (Admin role only, authenticator code, reason required, audit
  row). Shows when it was last switched and by whom.
- Holds list: each hold's state, with "Retry" for a `failed` move (money staff).
- Nightly match results with the difference highlighted.

## 8. What is built now and what waits

Built now, on staging, behind `money_flow`: everything above, with the **simulated** provider and the
Razorpay adapter written from the official documents. Staging stays on `wallet` until you switch it.

Waits for you:

1. **Razorpay turns Route on** (S.4: the ₹40 lakh turnover question, in writing); then the Route test keys
   and webhook secret go into `.env.all-secrets` and the function secret store, and Claude runs the full
   test with test money.
2. **The lawyer's written yes** (S.3) before `plan_b` runs with real money.
3. Production starts on `plan_b` from day one (task 5.x): no balances ever exist there.

## 9. Decisions made in this design (say if you want any changed)

1. **A worker must set up payments before the poster can pay** (changed 2 Dec 2026, owner; migration 282).
   They can send offers and be hired without it. The hold is made for a named worker's Razorpay account
   at the moment of payment, so the money is never in TaskDrop's own account; the poster's Pay waits for
   the worker's UPI or bank, and an unpaid hire still ends after 24 h; the poster can also drop it sooner and
   pick another offer. S.4 asks Razorpay whether money can
   be held for a worker before their bank is added, which would let the poster pay at once.
2. **A worker who walks away means a full refund**, and the next hire pays again. Moving held money from
   one worker to another would mean TaskDrop holding it in between.
3. **No 7-day clearing under Plan B.** The 3-day approval window is the protection; after it the payment
   company pays out on its own schedule.
4. **Promotions stay as they are**: they are TaskDrop's own sale, not money held for someone else.
5. **No promo credits now.** The old `credits_minor` column stays at 0.
6. **An unpaid hire expires after 24 hours** and the task opens for offers again.
