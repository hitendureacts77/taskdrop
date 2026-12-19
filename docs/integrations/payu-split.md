# PayU Split Settlements (hold and release for TaskDrop)

Researched 19 Dec 2026 from docs.payu.in and the text of RBI's Payment Aggregator Directions 2025. Nothing here has
been tested or agreed with PayU. "ASK" means PayU must confirm it in writing before any code. Not legal advice.

## 1. Why this one

| What TaskDrop needs | What PayU documents |
|---|---|
| Hold until the poster approves | After a split, a worker's share is not settled until we call `release_settlement` ([API](https://docs.payu.in/reference/release_settlement_api)) |
| Pay the worker automatically | PayU settles to the worker's own bank account after the release |
| Our commission stays with us | `aggregatorCharges` is the platform's part; it settles to our account, less PayU's fee ([docs](https://docs.payu.in/docs/aggregator-or-marketplace-settlement-solution)) |
| Workers who are not businesses | Child merchant type 14 is **Individual**, with PAN ([API](https://docs.payu.in/reference/create-child-merchant-api)) |
| TaskDrop as a sole proprietorship | Listed in PayU's [document checklist](https://docs.payu.in/docs/documents-checklist-for-account-activation) |
| Turnover rule | None found on the pages read. Not proof that there is none: ASK |

## 2. The RBI rule, read again

The plan said the ₹40 lakh limit binds every payment company whatever the set-up. That was too wide.
Table 1 of the [Directions](https://taxguru.in/rbi/rbi-regulation-payment-aggregators-directions-2025.html) has separate rows for money leaving the payment company's escrow account:

- **(i) Payment to a merchant the payment company has onboarded.** No turnover condition.
- **(iv) Payment to a third party on a merchant's direction.** Here the directing merchant needs ₹40 lakh domestic or
  ₹5 lakh export turnover. This is the rule Razorpay applies to Route.

Paragraph 13(b) even gives a lighter KYC path for merchants at or under ₹40 lakh, so small merchants are expected.
**Our reading:** if each worker is PayU's own onboarded merchant, row (i) applies. PayU's "child merchant" looks like that,
but only PayU can say how it classifies them. If it says row (iv), PayU is closed to TaskDrop too.

## 3. How the money would move (₹1,000 offer)

1. The worker sets up Get paid once: PAN, bank account, and an OTP e-signature on PayU's "Schedule C". PayU says it
   checks documents within two working days.
2. The poster pays ₹1,030. The payment is split: ₹900 worker, ₹130 TaskDrop (PayU's fee comes out of the ₹130).
3. PayU holds the ₹900.
4. Approved, or 3 days pass: we call `release_settlement`. PayU pays the worker. Nobody sends anything by hand.
5. Cancelled before release: `cancel_refund_transaction`, full or part, with the split in `var8` ([API](https://docs.payu.in/reference/refund_transaction_api)).
6. Dispute: we do not call release until staff decide.

**Milestones.** PayU allows one successful split per payment, and a release names the payment and the worker, not a part
of the amount ([FAQ](https://docs.payu.in/docs/faqs-for-split-settlements)). So each milestone must be **its own payment and
its own hold**: pay for step 1, approve, released; then pay for step 2. This also keeps each hold short.
Today the app's steps are only a checklist and the money is released once, so this has to be built.

## 4. Limits already visible

- A worker needs a **bank account**; the pages read do not show UPI-only workers.
- After release the money has gone to the worker. A later refund comes out of TaskDrop's pocket.
- The sample answers disagree on whether `status` 0 or 1 means success, so code must check `msg` and read the state back.
- A payment cannot be un-split, so split only after the worker is fixed.

## 5. Questions for PayU (ready to send)

```
Subject: Split Settlements for a new marketplace (not Payouts)

TaskDrop (taskdrop.in) is a new task marketplace in India, registered as a sole proprietorship, with no turnover yet.
A customer pays for one task, a worker does it, and the worker should be paid only after the customer approves.
Typical payment: Rs 150 to Rs 1,000. We want to use Split Settlements with each worker as a child merchant
(business entity: Individual) and call release_settlement on approval.

Please confirm in writing:
1. Can a new sole proprietorship with no turnover activate Split Settlements? Is there any turnover or age minimum?
2. Is each child merchant PayU's own onboarded merchant under RBI's Payment Aggregator Directions 2025
   (Table 1, permitted debit i), or a third party (permitted debit iv, the Rs 40 lakh rule)?
3. Can the child merchant be an individual with only PAN, ID and a savings account, with no GST, shop proof or website?
4. What is the longest time a child's share can stay unreleased? What happens after that?
5. Before release, can we refund the customer in full, or in part and release the rest to the worker?
6. Can onboarding and the Schedule C e-sign be done by API inside our app? How long does activation take?
7. All fees: set-up, yearly, per payment, per split, per child merchant, per refund. Any security deposit or reserve?
8. Can we get test access (UAT) with the aggregator flag on?
```

## 6. What we would build after a yes

The money code already has one interface per payment company, so this is an addition, not a rewrite.

1. [opus] `supabase/functions/_shared/money/payuSplit.ts`: a `MoneyProvider` (see `types.ts`), modelled on
   `razorpayRoute.ts`. Register it in `index.ts`.
2. [opus] A migration adding `payu_split` to the `provider` checks on `payout_accounts`, `task_holds` and the invite
   funds table, and to the admin setting (see migration 341 for the pattern).
3. [opus] PayU signature check in `money-webhook`, which today assumes Razorpay's.
4. [sonnet] Get paid screen: bank account instead of UPI, the Schedule C step, "waiting for PayU".
5. [opus] Pay per milestone: one hold per step. Needs its own design and your approval first.
6. [sonnet] Tests in `money.test.ts`, then the whole walk on staging with PayU's test keys: pay, hold, release, cancel,
   part refund, dispute, repeated webhook.

Switching is the existing `money_provider` setting; money already in flight finishes with the company it was paid through.
