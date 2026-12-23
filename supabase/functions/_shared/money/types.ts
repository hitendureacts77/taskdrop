/**
 * Plan B money (task 2.21, migration 195): one interface for Razorpay Route (decision 3, decided 19 Nov 2026),
 * which holds each task's money, with a simulated stand-in for staging. Postgres decides every amount and every state; an adapter only carries out one outside call and
 * says what happened. Design: docs/design/plan-b-money/DESIGN.md §5.
 *
 * Plain TypeScript with no Deno or npm imports, so the node test runner can load it.
 */

/**
 * taskdrop_account (current Plan B, 9 Dec 2026): the payment settles into TaskDrop's own account and the worker's
 * share is sent from there (by hand, or later by RazorpayX). razorpay_route: Razorpay holds it (waits for Razorpay).
 * Design: docs/design/plan-b-money/DESIGN.md (Part A).
 */
export type ProviderName = "taskdrop_account" | "razorpay_route" | "simulated";
export type Environment = "staging" | "production";
export type PayeeStatus = "pending" | "active" | "rejected" | "suspended";

/** What a worker types once in "Get paid". Sent straight to the provider; never stored or logged by us. */
export type PayeeInput = {
  userId: string;
  name: string;
  /** Only Razorpay Route needs it. TaskDrop's own account never asks for it (23 Dec 2026). */
  pan?: string;
  method: "upi" | "bank";
  upi?: string;
  accountNumber?: string;
  ifsc?: string;
  email?: string | null;
  phone?: string | null;
};

export type PayeeResult = {
  accountId: string;
  status: PayeeStatus;
  /** Masked, for the app: "UPI ••••@okhdfc" or "Bank ••1234". */
  hint: string;
  note?: string | null;
  /**
   * taskdrop_account only: the details TaskDrop itself pays out to, which the money function saves with
   * plan_b_save_destination (a private table only the server reads). Route never returns it. Never logged.
   */
  destination?: PayoutDestination | null;
};

export type PayoutDestination = {
  method: "upi" | "bank";
  upi?: string | null;
  accountNumber?: string | null;
  ifsc?: string | null;
  /** The name on the PAN card, used as the account holder name. */
  name: string;
};

/** What plan_b_checkout_terms returned, plus who is paying. */
export type StartInput = {
  holdId: string;
  taskId: string;
  title: string;
  chargedMinor: number;
  workerShareMinor: number;
  payeeAccountId: string;
  posterId: string;
  posterPhone?: string | null;
  posterEmail?: string | null;
  returnUrl?: string | null;
};

/**
 * How the poster pays. `ref` is what we keep in task_holds.checkout_url, so the same order can be shown
 * again without asking the provider for a new one.
 */
export type StartResult = { orderId: string; ref: string };

/**
 * 292: an invite round. The poster pays once for several invited offers; Razorpay only authorises it
 * (capture = manual) until one worker accepts. acceptMinutes is Razorpay's own give-back clock.
 */
export type FundStartInput = {
  fundId: string;
  taskId: string;
  title: string;
  amountMinor: number;
  acceptMinutes: number;
  posterId: string;
  returnUrl?: string | null;
};

/** 292: what plan_b_claim_capture returned: collect the round's payment and hold the winner's share. */
export type CaptureInput = {
  fundId: string;
  holdId: string;
  key: string;
  paymentId: string | null;
  /** What the poster paid (the dearest invite). */
  amountMinor: number;
  /** What the winner's hold is for; amountMinor - chargedMinor is refunded at once. */
  chargedMinor: number;
  workerShareMinor: number;
  payeeAccountId: string | null;
};

/**
 * ok: collected and held (ref = the held transfer). note: something to tell staff even so. extraRefunded false:
 * Razorpay refused to refund what a cheaper winner left over, so it is NOT booked as refunded and staff send it.
 * collected: the payment was taken but not held for the worker, so it must all be refunded.
 */
export type CaptureResult =
  | { ok: true; ref: string; note?: string | null; extraRefunded?: boolean }
  | { ok: false; note: string; collected?: boolean };

export type AuthState = { authorized: boolean; paymentId?: string | null; amountMinor?: number | null };

/** A page the app opens to pay: a plain address, or a small HTML page that hands over to the provider. */
export type CheckoutPage = { url?: string; html?: string };

export type PaymentState = {
  paid: boolean;
  paymentId?: string | null;
  transferId?: string | null;
  amountMinor?: number | null;
};

/** One claimed move, from plan_b_claim_move. */
export type MoveInput = {
  holdId: string;
  part: "release" | "refund";
  /** 'release_asked' | 'refund_asked' | 'split_asked' */
  status: string;
  amountMinor: number;
  chargedMinor: number;
  workerShareMinor: number;
  /** What the worker keeps in the end (claim key release_minor, migration 255); null from an older database. */
  releaseMinor?: number | null;
  key: string;
  orderId: string | null;
  paymentId: string | null;
  transferId: string | null;
  payeeAccountId: string | null;
};

/**
 * ok: the provider accepted it (ref is its id). ok false + definite: it refused, mark the hold failed for
 * staff. A network failure is thrown instead: the outcome is unknown, so the claim is left to expire and
 * the move is retried with the same key.
 */
export type MoveResult = { ok: true; ref: string } | { ok: false; note: string };

export type WebhookEvent = {
  /** The provider's own id for this message, so a repeat is dropped. */
  id: string;
  kind: "payment.paid" | "payment.authorized" | "payee.status" | "move.failed" | "payout.update" | "other";
  raw: string;
  orderId?: string | null;
  paymentId?: string | null;
  transferId?: string | null;
  amountMinor?: number | null;
  accountId?: string | null;
  payeeStatus?: PayeeStatus | null;
  note?: string | null;
  /** payout.update (RazorpayX): the payout's own id (pout_...). */
  payoutRef?: string | null;
  /** payout.update: our payout key (notes.key), so a payout whose id we have not saved yet is still found. */
  payoutKey?: string | null;
  payoutState?: PayoutState | null;
  /** payout.update: the bank's reference for a processed payout. */
  utr?: string | null;
};

/** The RazorpayX payout states the webhook acts on: processed is done, the rest mean the worker was not paid. */
export type PayoutState = "processed" | "reversed" | "failed" | "rejected";

export type SettlementTotal = { totalMinor: number; rows: number } | null;

export interface MoneyProvider {
  readonly name: ProviderName;
  setupPayee(input: PayeeInput): Promise<PayeeResult>;
  payeeStatus(accountId: string): Promise<{ status: PayeeStatus; note?: string | null }>;
  startPayment(input: StartInput): Promise<StartResult>;
  /** tag: which notes key marks the payment for the nightly match ("hold_order", or "fund_order" for an invite round). */
  checkoutPage(ref: string, ctx: { orderId: string; chargedMinor: number; title: string; returnUrl?: string | null; tag?: "hold_order" | "fund_order" }): CheckoutPage;
  /** 292: the order for an invite round, authorised now and collected when someone accepts. */
  startFunding(input: FundStartInput): Promise<StartResult>;
  /** 292: has the poster's payment for this round been authorised? */
  readAuthorization(orderId: string): Promise<AuthState>;
  /** 292: collect the round's payment, hold the winner's share, refund what a cheaper winner leaves over. */
  captureToHold(c: CaptureInput): Promise<CaptureResult>;
  readPayment(orderId: string): Promise<PaymentState>;
  release(move: MoveInput): Promise<MoveResult>;
  refund(move: MoveInput): Promise<MoveResult>;
  /** The provider's total of payments taken that day (IST), or null when it has no report we can read. */
  settlementTotal(day: string): Promise<SettlementTotal>;
  /** Null when the signature does not check out. */
  verifyWebhook(raw: string, headers: Headers): Promise<WebhookEvent | null>;
}

/** A provider call that failed in a way that leaves the outcome unknown (network, 5xx, timeout). */
export class UnknownOutcome extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnknownOutcome";
  }
}

/**
 * The payment company refused an order because the amount is above the most its account takes in one payment
 * (Razorpay answers 400 "Amount exceeds maximum amount allowed", task 1.31 E). Nothing was charged; trying again
 * will not help, so the person is told plainly instead of seeing "try again".
 */
export class AmountTooBig extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AmountTooBig";
  }
}

/** What the person reads when the payment company refuses an amount as too big for one payment. */
export const AMOUNT_TOO_BIG_MESSAGE =
  "This amount is more than one online payment can carry right now. Nothing was charged. Please write to taskdropsupport@gmail.com and we will help you pay.";
export const AMOUNT_TOO_BIG_CODE = "AMOUNT_TOO_BIG";

/**
 * M1 (launch day): while money is paused (settings.money_paused), starting a payment or saving payout details is
 * refused before any payment company is called. Neutral words: they fit both "not open yet" and an emergency pause.
 */
export const MONEY_PAUSED_MESSAGE = "Payments are switched off on TaskDrop right now. Nothing was charged or saved.";
export const MONEY_PAUSED_CODE = "MONEY_PAUSED";
const PAUSED_ACTIONS = new Set(["payout-setup", "checkout", "fund-checkout"]);

/** True when this action must be refused because money is paused. Only `paused === true` refuses. */
export function refusedWhilePaused(action: unknown, paused: unknown): boolean {
  return paused === true && typeof action === "string" && PAUSED_ACTIONS.has(action);
}

/** True when a payment company answer says the amount is above its per-payment maximum. */
export function isAmountTooBigAnswer(status: number, body: unknown): boolean {
  if (status !== 400 || !body || typeof body !== "object") return false;
  const err = (body as { error?: { description?: unknown } }).error;
  const text = typeof err?.description === "string" ? err.description : "";
  return /exceeds (the )?maximum amount/i.test(text);
}

export type Fetch = typeof fetch;
