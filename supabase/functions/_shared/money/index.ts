import { razorpayRouteProvider, type RazorpayConfig } from "./razorpayRoute.ts";
import { simulatedProvider } from "./simulated.ts";
import { taskdropAccountProvider } from "./taskdropAccount.ts";
import { payoutClaimFrom, type PayoutSent, type RazorpayXConfig, readSentPayout, sendPayout } from "./razorpayxPayouts.ts";
import { devModeAllowed } from "../devMode.ts";
import {
  type CaptureInput,
  type Environment,
  type Fetch,
  type MoneyProvider,
  type MoveInput,
  type PayeeInput,
  type ProviderName,
  UnknownOutcome,
} from "./types.ts";

export * from "./types.ts";
export { payoutClaimFrom, payoutReference, sendPayout, type PayoutClaim, type PayoutIds, type PayoutSent, type RazorpayXConfig } from "./razorpayxPayouts.ts";

/**
 * Plan B money: building the provider and running one money move. Shared by the `money` and
 * `money-webhook` functions and the Inngest money jobs. No Deno or npm imports (node tests load it).
 */

export type ProviderConfig = {
  environment: Environment;
  /** This project's SUPABASE_URL: the simulated provider runs only on the staging project or localhost. */
  supabaseUrl?: string | null;
  razorpay?: RazorpayConfig | null;
  fetch?: Fetch;
};

/** The provider the database asked for, or an Error saying plainly why it cannot run here. */
export function makeProvider(name: string, cfg: ProviderConfig): MoneyProvider {
  if (name === "simulated") {
    // A pretend payment company must never answer for real money.
    // Both locks: the environment setting AND the project address, so a wrong setting alone cannot open it.
    if (cfg.environment !== "staging" || !devModeAllowed(cfg.supabaseUrl)) {
      throw new Error("The simulated payment provider only runs on staging.");
    }
    return simulatedProvider();
  }
  if (name === "razorpay_route" || name === "taskdrop_account") {
    const r = cfg.razorpay;
    if (!r?.keyId || !r.keySecret) throw new Error("Razorpay is not configured for Plan B (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET).");
    return name === "razorpay_route" ? razorpayRouteProvider(r, cfg.fetch) : taskdropAccountProvider(r, cfg.fetch);
  }
  throw new Error(`Unknown payment provider: ${name}`);
}

export const isProviderName = (v: unknown): v is ProviderName =>
  v === "taskdrop_account" || v === "razorpay_route" || v === "simulated";

/** Providers whose calls go to Razorpay with our keys (and so pass the live/test key guard). */
export const usesRazorpayKeys = (name: string): boolean => name === "razorpay_route" || name === "taskdrop_account";

/** Anything with a Supabase-style `rpc` (the service-role client). */
export type Rpc = {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

export type MoveOutcome =
  | { hold: string; done: "nothing" }
  | { hold: string; done: "sent"; part: "release" | "refund"; state: string }
  | { hold: string; done: "refused"; part: "release" | "refund"; note: string }
  | { hold: string; done: "unknown"; part: "release" | "refund"; note: string };

/** Turn plan_b_claim_move's answer into a MoveInput, or null when there is nothing to do. */
export function moveFrom(claim: unknown): MoveInput | null {
  if (!claim || typeof claim !== "object") return null;
  const c = claim as Record<string, unknown>;
  const s = (k: string) => (typeof c[k] === "string" && c[k] !== "" ? (c[k] as string) : null);
  const n = (k: string) => Number(c[k] ?? 0);
  const part = c.part === "release" || c.part === "refund" ? c.part : null;
  if (!part || !s("hold_id") || !s("key")) return null;
  return {
    holdId: s("hold_id")!,
    part,
    status: s("status") ?? "",
    amountMinor: n("amount_minor"),
    chargedMinor: n("charged_minor"),
    workerShareMinor: n("worker_share_minor"),
    releaseMinor: c.release_minor == null ? null : Number(c.release_minor),
    key: s("key")!,
    orderId: s("provider_order_id"),
    paymentId: s("provider_payment_id"),
    transferId: s("provider_transfer_id"),
    payeeAccountId: s("payee_account_id"),
  };
}

/**
 * Run the next waiting move for one hold: claim it in the database, make the one outside call, record
 * what the provider said. Safe to call from anywhere at any time:
 *   - the claim lasts 10 minutes, so two callers never send the same move at once;
 *   - every move carries its own key, so a retry after an unknown outcome is the same move;
 *   - a release while the money stop is on is not claimed at all (refunds still run).
 * A split needs two calls (refund, then the fine); runMoves loops for that.
 */
export async function runMove(db: Rpc, provider: MoneyProvider, holdId: string): Promise<MoveOutcome> {
  const { data, error } = await db.rpc("plan_b_claim_move", { p_hold_id: holdId });
  if (error) throw new Error(`plan_b_claim_move: ${error.message}`);
  const move = moveFrom(data);
  if (!move) return { hold: holdId, done: "nothing" };
  if (move.amountMinor <= 0) {
    // Nothing to send (a split with no fine): record it as done so the hold can finish.
    const r = await db.rpc("plan_b_record_move", { p_hold_id: holdId, p_part: move.part, p_ok: true, p_ref: "none", p_note: null });
    if (r.error) throw new Error(`plan_b_record_move: ${r.error.message}`);
    return { hold: holdId, done: "sent", part: move.part, state: String(r.data ?? "") };
  }

  let result;
  try {
    result = move.part === "release" ? await provider.release(move) : await provider.refund(move);
  } catch (e) {
    // Unknown outcome: leave the claim to run out and try again later with the same key.
    if (e instanceof UnknownOutcome) return { hold: holdId, done: "unknown", part: move.part, note: e.message };
    throw e;
  }
  const r = await db.rpc("plan_b_record_move", {
    p_hold_id: holdId,
    p_part: move.part,
    p_ok: result.ok,
    p_ref: result.ok ? result.ref : null,
    p_note: result.ok ? null : result.note,
  });
  if (r.error) throw new Error(`plan_b_record_move: ${r.error.message}`);
  return result.ok
    ? { hold: holdId, done: "sent", part: move.part, state: String(r.data ?? "") }
    : { hold: holdId, done: "refused", part: move.part, note: result.note };
}

/** Run a hold's moves until it has nothing more to send now (at most 3 rounds: a split is 2). */
export async function runMoves(db: Rpc, provider: MoneyProvider, holdId: string): Promise<MoveOutcome[]> {
  const out: MoveOutcome[] = [];
  for (let i = 0; i < 3; i++) {
    const o = await runMove(db, provider, holdId);
    out.push(o);
    if (o.done !== "sent") break;
  }
  return out;
}

// ------------------------------------------------------------------------- invite rounds (292) --

export type CaptureOutcome =
  | { fund: string; done: "nothing" }
  | { fund: string; done: "held"; result: string; holdId: string; note: string | null }
  | { fund: string; done: "refused"; note: string }
  | { fund: string; done: "unknown"; note: string };

/** Turn plan_b_claim_capture's answer into a CaptureInput, or null when there is nothing to do. */
export function captureFrom(claim: unknown): CaptureInput | null {
  if (!claim || typeof claim !== "object") return null;
  const c = claim as Record<string, unknown>;
  const s = (k: string) => (typeof c[k] === "string" && c[k] !== "" ? (c[k] as string) : null);
  if (!s("fund_id") || !s("hold_id") || !s("key")) return null;
  return {
    fundId: s("fund_id")!,
    holdId: s("hold_id")!,
    key: s("key")!,
    paymentId: s("provider_payment_id"),
    amountMinor: Number(c.amount_minor ?? 0),
    chargedMinor: Number(c.charged_minor ?? 0),
    workerShareMinor: Number(c.worker_share_minor ?? 0),
    payeeAccountId: s("payee_account_id"),
  };
}

/**
 * Someone accepted an invite: collect the poster's authorised payment, hold the winner's share, and record it.
 * Safe to call from anywhere at any time, like runMove: the claim lasts 10 minutes, the provider call is keyed,
 * and an unknown outcome is left for the next try. When the task was cancelled meanwhile the record answers
 * 'refund' and the hold's refund is sent at once.
 */
export async function runCapture(db: Rpc, provider: MoneyProvider, fundId: string): Promise<CaptureOutcome> {
  const { data, error } = await db.rpc("plan_b_claim_capture", { p_fund_id: fundId });
  if (error) throw new Error(`plan_b_claim_capture: ${error.message}`);
  const c = captureFrom(data);
  if (!c) return { fund: fundId, done: "nothing" };
  let result;
  try {
    result = await provider.captureToHold(c);
  } catch (e) {
    if (e instanceof UnknownOutcome) return { fund: fundId, done: "unknown", note: e.message };
    throw e;
  }
  const r = await db.rpc("plan_b_record_capture", {
    p_fund_id: fundId, p_ok: result.ok, p_transfer_id: result.ok ? result.ref : null, p_note: result.ok ? result.note ?? null : result.note,
    p_collected: !result.ok && result.collected === true,
    // A refused refund of the difference is not booked as refunded; the database tells staff to send it.
    p_extra_refunded: !result.ok || result.extraRefunded !== false,
  });
  if (r.error) throw new Error(`plan_b_record_capture: ${r.error.message}`);
  if (r.data === "refund") await runMoves(db, provider, c.holdId);
  if (!result.ok) return { fund: fundId, done: "refused", note: result.note };
  return { fund: fundId, done: "held", result: String(r.data ?? ""), holdId: c.holdId, note: result.note ?? null };
}

// ------------------------------------------------------- worker payouts by RazorpayX (341) --

export type PayoutOutcome =
  | { payout: string; done: "nothing" }
  | { payout: string; done: "sent" | "sending"; state: string }
  | { payout: string; done: "refused"; note: string; state: string }
  | { payout: string; done: "unknown"; note: string };

/**
 * Send one due worker payout through RazorpayX (rail razorpayx; current Plan B). Safe to call from anywhere at any
 * time, like runMove: plan_b_claim_payout lasts 10 minutes (and refuses while the money stop is on), the payout is
 * sent with its own idempotency key, and an unknown outcome (network, 5xx, an unclear answer) records nothing so the
 * claim runs out and it is looked up, then sent with the same key, later. A contact and fund account made on the way are
 * saved before the payout is sent; if they cannot be saved it is not sent.
 */
export async function runPayout(db: Rpc, cfg: RazorpayXConfig, payoutId: string, f?: Fetch): Promise<PayoutOutcome> {
  const { data, error } = await db.rpc("plan_b_claim_payout", { p_payout_id: payoutId });
  if (error) throw new Error(`plan_b_claim_payout: ${error.message}`);
  const claim = payoutClaimFrom(data);
  if (!claim) return { payout: payoutId, done: "nothing" };

  let sent;
  try {
    sent = await sendPayout(cfg, claim, f ?? fetch, async (ids) => {
      const r = await db.rpc("plan_b_save_payout_ids", { p_payout_id: payoutId, p_contact_id: ids.contactId, p_fund_account_id: ids.fundAccountId });
      if (r.error) throw new Error(`plan_b_save_payout_ids: ${r.error.message}`);
    });
  } catch (e) {
    if (e instanceof UnknownOutcome) return { payout: payoutId, done: "unknown", note: e.message };
    throw e;
  }
  const state = await recordPayout(db, payoutId, sent);
  if (!sent.ok) return { payout: payoutId, done: "refused", note: sent.note, state };
  return { payout: payoutId, done: sent.final ? "sent" : "sending", state };
}

/** Write down what RazorpayX said about one payout. Returns the payout's status after it. */
async function recordPayout(db: Rpc, payoutId: string, sent: PayoutSent): Promise<string> {
  const r = !sent.ok && sent.returned
    ? await db.rpc("plan_b_payout_returned", { p_payout_id: payoutId, p_ref: sent.ref, p_note: sent.note })
    : await db.rpc("plan_b_record_payout", {
      p_payout_id: payoutId,
      p_ok: sent.ok,
      p_ref: sent.ref,
      p_utr: sent.ok ? sent.utr : null,
      p_note: sent.ok ? null : sent.note,
      p_final: sent.ok ? sent.final : true,
    });
  if (r.error) throw new Error(`record payout: ${r.error.message}`);
  return String(r.data ?? "");
}

/**
 * Ask RazorpayX about one payout it took hours ago and never told us the end of (plan_b_payouts_to_check): a webhook can
 * be missed, and a payout cancelled in its dashboard sends none. Still in progress, or no clear answer: nothing changes.
 */
export async function checkPayout(db: Rpc, cfg: RazorpayXConfig, payoutId: string, ref: string, f?: Fetch): Promise<PayoutOutcome> {
  let found: PayoutSent | null;
  try {
    found = await readSentPayout(cfg, ref, f ?? fetch);
  } catch (e) {
    if (e instanceof UnknownOutcome) return { payout: payoutId, done: "unknown", note: e.message };
    throw e;
  }
  if (!found) return { payout: payoutId, done: "unknown", note: "no clear answer" };
  if (found.ok && !found.final) return { payout: payoutId, done: "sending", state: found.state };
  const state = await recordPayout(db, payoutId, found);
  return found.ok ? { payout: payoutId, done: "sent", state } : { payout: payoutId, done: "refused", note: found.note, state };
}

// -------------------------------------------------------------- before an unpaid hire is ended --

export type UnpaidHold = { id: string; provider: string; provider_order_id: string | null };

/**
 * Hires about to end unpaid (migration 408): ask the payment company once more whether their order was paid, and
 * record it if it was, so a payment whose message never reached us keeps the hire instead of ending it. Stops at the
 * first call that fails: ending the hire is still safe then, because plan_b_mark_paid sends a payment for an ended
 * hire straight back. Returns what was recorded, by hold.
 */
export async function recordPaidBeforeExpiry(
  db: Rpc,
  holds: UnpaidHold[],
  providerFor: (name: string) => Promise<MoneyProvider | null>,
): Promise<{ recorded: Record<string, string>; failed?: string }> {
  const recorded: Record<string, string> = {};
  for (const h of holds) {
    if (!h.provider_order_id) continue;
    try {
      const provider = await providerFor(h.provider);
      if (!provider) continue;
      const p = await provider.readPayment(h.provider_order_id);
      if (!p.paid) continue;
      const { data, error } = await db.rpc("plan_b_mark_paid", {
        p_order_id: h.provider_order_id, p_payment_id: p.paymentId ?? null,
        p_transfer_id: p.transferId ?? null, p_amount_minor: p.amountMinor ?? null,
      });
      if (error) throw new Error(`plan_b_mark_paid: ${error.message}`);
      recorded[h.id] = String(data);
    } catch (e) {
      return { recorded, failed: e instanceof Error ? e.message : String(e) };
    }
  }
  return { recorded };
}

// ----------------------------------------------------------------- what a payment check says --

/** A hold or round as read again after the database answered 'already'. */
export type AfterRead = { status?: string | null; note?: string | null; failed_from?: string | null } | null | undefined;

const mismatched = (a: AfterRead) => String(a?.note ?? "").startsWith("amount_mismatch");

/**
 * The status the app is told after `sync` ran plan_b_mark_paid. 'already' only means someone else (usually the
 * webhook) got there first, and the hold may then be held, being sent back (the hire had ended) or kept for staff
 * (wrong amount). So 'already' is answered with the hold's own state read afterwards, never with 'held' blindly:
 * telling a poster "paid and held" for money that is going back is the wrong money message. Without a fresh read
 * the answer is 'awaiting_payment', so the app keeps checking instead of claiming the payment worked.
 */
export function holdSyncStatus(res: unknown, after: AfterRead): string {
  if (res !== "already") return String(res);
  if (!after?.status) return "awaiting_payment";
  if (after.status === "awaiting_payment" && mismatched(after)) return "amount_mismatch";
  if (after.status === "failed") return after.failed_from ?? "failed";
  return after.status;
}

/**
 * The status the app is told after `fund-sync` ran plan_b_fund_authorized. 'already' means the round already has a
 * payment, which is not the same as "the invites went out": a payment with the wrong amount, or one that came after
 * the round ended, also sets it. So 'already' is answered with the round's own state read afterwards.
 */
export function fundSyncStatus(res: unknown, after: AfterRead): string {
  if (res !== "already") return String(res);
  if (!after?.status) return "awaiting_payment";
  if (after.status === "awaiting_payment" && mismatched(after)) return "amount_mismatch";
  return after.status;
}


// ------------------------------------------------------------------------------- Get paid --

export const SIGN_IN_AGAIN_CODE = "SIGN_IN_AGAIN";
export const SIGN_IN_AGAIN_MESSAGE =
  "To keep your money safe, sign out and sign in again. Then change your details within 15 minutes.";
export const SIGN_IN_AGAIN_REMOVE_MESSAGE =
  "To keep your money safe, sign out and sign in again. Then remove your details within 15 minutes.";

/**
 * Whether the person must sign in again before this set-up is saved: yes when details are already there, because
 * money not sent yet goes to the new ones. The first set-up, and details the payment company refused, need nothing.
 */
export function mustSignInAgain(status: string | null, signedInJustNow: boolean): boolean {
  return status !== null && status !== "rejected" && !signedInJustNow;
}

/**
 * Whether a worker whose details already work may change them now. A payment a customer has opened (the order names
 * the old account), or one being collected after an accept, must finish on the details it started with. Money not
 * sent yet goes to the details on file when it is sent (TaskDrop's own account, migration 341), which is why a
 * change also needs a fresh sign-in (mustSignInAgain) and is always told to the worker. Returns the refusal, or null.
 */
export function payeeChangeRefusal(now: { status: string | null; openPayments: number; collecting: number }): string | null {
  if (now.status !== "active" || (now.openPayments <= 0 && now.collecting <= 0)) return null;
  return "A customer is paying for a task with you right now, to your current details. " +
    "Change them once it is paid, or when their time to pay is over.";
}

const PAN = /^[A-Z]{3}P[A-Z][0-9]{4}[A-Z]$/; // the 4th letter is P for a person
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const UPI = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9]{1,63}$/;
const ACCOUNT = /^[0-9]{9,18}$/;

/**
 * Check what a worker typed in "Get paid" before it goes to the payment company. Returns the cleaned
 * input, or a plain message saying which field is wrong. The values are never logged.
 * A PAN is read only when the payment company needs one (Razorpay Route). TaskDrop's own account has no use for it,
 * so it is not asked, and one sent by an older app is dropped here.
 */
export function readPayee(userId: string, raw: Record<string, unknown>, opts: { needsPan?: boolean } = {}): PayeeInput | { error: string } {
  const text = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string).trim() : "");
  const name = text("name").replace(/\s+/g, " ");
  const method = raw.method === "bank" ? "bank" : raw.method === "upi" ? "upi" : null;
  if (name.length < 4 || name.length > 120) return { error: "Write your full name as it is on your bank account." };
  const pan = text("pan").toUpperCase();
  const kyc = opts.needsPan ? { pan } : {};
  if (opts.needsPan && !PAN.test(pan)) return { error: "That PAN does not look right. It is 10 letters and numbers, like ABCPE1234F." };
  if (!method) return { error: "Choose UPI or bank account." };
  if (method === "upi") {
    const upi = text("upi").toLowerCase();
    if (!UPI.test(upi)) return { error: "That UPI ID does not look right. It looks like name@bank." };
    return { userId, name, ...kyc, method, upi };
  }
  const accountNumber = text("accountNumber").replace(/\s/g, "");
  const ifsc = text("ifsc").toUpperCase();
  if (!ACCOUNT.test(accountNumber)) return { error: "The account number should be 9 to 18 digits." };
  if (!IFSC.test(ifsc)) return { error: "That IFSC does not look right. It is 11 characters, like HDFC0001234." };
  return { userId, name, ...kyc, method, accountNumber, ifsc };
}
