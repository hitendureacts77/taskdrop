# Plan B: money held in TaskDrop's own account (9 Dec 2026)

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

## Names

| Name in the plan / admin | `money_provider` value | Who holds the money | Status |
|---|---|---|---|
| **Plan B** (current) | `taskdrop_account` | TaskDrop's bank account | built 9 Dec, default |
| **Razorpay Plan B** (old) | `razorpay_route` | Razorpay Route (on hold transfers) | built 18-21 Nov, kept, waits for Razorpay |
| Test | `simulated` | nobody (staging only) | kept |

Under current Plan B a second setting picks how the worker is paid:

| `money_payout_rail` | What happens on approval | Needs |
|---|---|---|
| `manual_bank` (default) | A payout row "due" appears in admin **Payouts**. Staff pay from the bank app and type the UTR. | nothing |
| `razorpayx` | Inngest job sends it with RazorpayX `POST /v1/payouts` (idempotency key = payout key); webhook marks it sent. | RazorpayX current account, secret `RAZORPAYX_ACCOUNT_NUMBER` |

Each hold keeps the provider it was paid with (`task_holds.provider`) and each payout row keeps its rail, so a
switch never breaks money already in flight. Switching rails needs no worker action: payout details are kept
(see below) and a RazorpayX contact + fund account is made on the first RazorpayX payout.

## Database contract (migration 341, `20261210100000_341_taskdrop_account_hold.sql`)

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

### RPCs (service role)

| RPC | Args | Returns |
|---|---|---|
| `plan_b_save_destination` | `p_user uuid, p_method text, p_upi text, p_account_number text, p_ifsc text, p_name text` | void |
| `plan_b_payouts_to_send` | `p_limit int default 20` | `setof uuid` (due rows with rail razorpayx; none while `money_paused`) |
| `plan_b_claim_payout` | `p_payout_id uuid` | jsonb `{payout_id, key, amount_minor, worker_id, method, upi, account_number, ifsc, holder_name, razorpayx_contact_id, razorpayx_fund_account_id}` or null. Claim lasts 10 min, status -> 'sending'. Refused (null) while `money_paused`. |
| `plan_b_save_razorpayx_ids` | `p_user uuid, p_contact_id text, p_fund_account_id text` | void |
| `plan_b_record_payout` | `p_payout_id uuid, p_ok boolean, p_ref text, p_utr text, p_note text, p_final boolean` | text status. `p_ok and p_final` -> 'sent' (+ ledger `paid_out`, worker told). `p_ok and not p_final` -> stays 'sending' with ref (RazorpayX "processing"; the webhook finishes it). `not p_ok` -> 'failed' (staff told). |
| `plan_b_payout_by_ref` | `p_ref text` | uuid (for the webhook) |

### `plan_b_record_move` change

For a hold whose `provider = 'taskdrop_account'`, a successful **release** also inserts one `worker_payouts`
row (`kind` 'release' or 'fine', rail = `money_payout_rail` now, key = `payout:` + release_key) and the
worker's notice says "Approved. TaskDrop is sending ₹X to your UPI or bank, usually within one working day"
instead of "was sent". The adapter's `release()` returns `{ ok: true, ref: "payout:" + key }`; nothing leaves
the account at that moment. Refunds are unchanged (a real Razorpay refund).

### Admin RPCs (`private.assert_money_staff()`, every call audited)

| RPC | Args | Returns |
|---|---|---|
| `admin_worker_payout_queue` | `p_status text default 'due'` | rows: `id, task_id, task_title, worker_id, worker_name, amount_minor, kind, rail, status, method, upi, account_number, ifsc, holder_name, utr, note, created_at, sent_at`. Full UPI/account only for `due`/`failed` rows, masked otherwise. |
| `admin_mark_payout_sent` | `p_payout_id uuid, p_utr text, p_note text default null` | `worker_payouts` row. Only from due/failed and only manual_bank (or a failed razorpayx). UTR 6-40 letters/digits. |
| `admin_mark_payout_failed` | `p_payout_id uuid, p_note text` | row. Only from due/sending. |
| `admin_worker_payout_totals` | none | jsonb `{due_minor, due_count, sent_today_minor, failed_count}` |

## Adapter contract (`supabase/functions/_shared/money/taskdropAccount.ts`)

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
`X-Payout-Idempotency: <key>`, mode `UPI` / `IMPS`, purpose `payout`, `queue_if_low_balance: true`.

## Risks to keep in front of the owner

- Holding customers' money for someone else in a personal account is the thing RBI's payment aggregator rules
  are about. Use a **separate account used for nothing else**, and real money still waits for the CA + lawyer
  yes (plan S.3). Sold as "TaskDrop Guarantee" (TaskDrop is the seller), GST is on the full price once registered.
- Razorpay takes refunds from the Razorpay balance, not the bank. After settlement the balance can be too low,
  so a refund can fail; it then shows in admin as a failed hold to send by hand.
- Payout details (UPI / bank) are now stored by TaskDrop, in a private table only the server reads. The
  privacy page must say so.
