import type { Fetch } from "./types.ts";
import { BASE, items, type RazorpayConfig } from "./razorpayRoute.ts";
import { UnknownOutcome } from "./types.ts";
import { callJson, MOVE_CALL_MS, refusalNote, str } from "./util.ts";

/**
 * RazorpayX Payouts for current Plan B (rail `razorpayx`, docs/design/plan-b-money/DESIGN.md (Part A)): the worker's
 * share leaves TaskDrop's RazorpayX current account by API instead of by hand. Written from razorpay.com/docs/api/x
 * on 9 Dec 2026 and NOT yet run against a RazorpayX account (we do not have one yet).
 *
 *   contact        POST /v1/contacts {name, type: "vendor", reference_id}  (an exact repeat returns the same contact)
 *   fund account   POST /v1/fund_accounts {contact_id, account_type: "bank_account", bank_account: {name, ifsc,
 *                  account_number}} (an exact repeat returns the same one) or account_type "vpa", vpa: {address}
 *                  (the vpa body and its repeat rule are NOT CONFIRMED: the docs page shows vpa only in answers)
 *   payout         POST /v1/payouts {account_number, fund_account_id, amount, currency, mode "UPI" | "IMPS",
 *                  purpose "payout", queue_if_low_balance: true, reference_id <= 40, narration <= 30, notes}
 *                  with header X-Payout-Idempotency (required; 4-36 letters, digits, - _ or space, and a retry must
 *                  carry the same body: docs read 17 Dec 2026). We send the payout row's own id, which is 36 long
 *   look up        GET /v1/payouts?account_number=&reference_id= lists what RazorpayX has under our reference (the same
 *                  id). Asked before a retry, and before any answer is taken as "not sent"
 *   statuses       queued, pending, processing, processed, rejected, cancelled, reversed, failed (pending and
 *                  rejected only with an approval workflow). Only processed is final for us here; failures and
 *                  reversals also come by webhook (money-webhook).
 *
 * One rule decides every unclear case: a payout is failed only when RazorpayX says so, or refused it and has nothing
 * under our reference. Anything else is an UnknownOutcome: nothing is recorded and it is looked up again later.
 *
 * NOT CONFIRMED: that the same Razorpay key id and secret work for RazorpayX on our account (an optional
 * RAZORPAYX_KEY_ID / RAZORPAYX_KEY_SECRET may override them), and that RazorpayX asks for our server IPs to be
 * allowlisted (Supabase Edge Functions have no fixed IP).
 */

export type RazorpayXConfig = RazorpayConfig & { accountNumber: string };

/** What plan_b_claim_payout returned. */
export type PayoutClaim = {
  payoutId: string;
  key: string;
  amountMinor: number;
  workerId: string;
  method: "upi" | "bank" | null;
  upi: string | null;
  accountNumber: string | null;
  ifsc: string | null;
  holderName: string | null;
  contactId: string | null;
  fundAccountId: string | null;
  /** Which attempt this is, from 1 (migration 426). */
  attempts: number;
};

export type PayoutIds = { contactId: string; fundAccountId: string };

/**
 * ok + final: processed (utr known). ok, not final: RazorpayX took it and is sending it (the webhook finishes it).
 * ok false: refused or failed, staff are told; `returned` when the bank sent the money back. A network failure, a 5xx
 * or an answer that does not settle it is thrown as UnknownOutcome instead.
 */
export type PayoutSent =
  | { ok: true; ref: string; final: boolean; utr: string | null; state: string; ids: PayoutIds | null }
  | { ok: false; note: string; ref: string | null; ids: PayoutIds | null; returned?: true };

/** Turn plan_b_claim_payout's answer into a PayoutClaim, or null when there is nothing to send. */
export function payoutClaimFrom(claim: unknown): PayoutClaim | null {
  if (!claim || typeof claim !== "object") return null;
  const c = claim as Record<string, unknown>;
  const s = (k: string) => (typeof c[k] === "string" && c[k] !== "" ? (c[k] as string) : null);
  if (!s("payout_id") || !s("key")) return null;
  const method = c.method === "upi" || c.method === "bank" ? c.method : null;
  return {
    payoutId: s("payout_id")!,
    key: s("key")!,
    amountMinor: Number(c.amount_minor ?? 0),
    workerId: s("worker_id") ?? "",
    method,
    upi: s("upi"),
    accountNumber: s("account_number"),
    ifsc: s("ifsc"),
    holderName: s("holder_name"),
    contactId: s("razorpayx_contact_id"),
    fundAccountId: s("razorpayx_fund_account_id"),
    attempts: Math.max(1, Number(c.attempts ?? 1) || 1),
  };
}

/** The X-Payout-Idempotency value and reference_id of one payout: the row's id, so it is one to one and short enough. */
export function payoutReference(claim: Pick<PayoutClaim, "payoutId">): string {
  return claim.payoutId;
}

/** A contact name RazorpayX accepts: 3-50 of letters, digits, space and ’-_/().; never ending in a symbol but ".". */
function contactName(name: string | null): string {
  const clean = (name ?? "").replace(/[^A-Za-z0-9 ’\-_/().]/g, " ").replace(/\s+/g, " ").trim().slice(0, 50)
    .replace(/[’\-_/()\s]+$/, "");
  return clean.length >= 3 ? clean : "TaskDrop worker";
}

/** The payout status words RazorpayX uses that mean the worker was not paid. */
const NOT_PAID = new Set(["rejected", "cancelled", "reversed", "failed"]);

/** 4xx answers that do not say the request was turned down: timed out, clashed with another, or too early. */
const MAYBE_TAKEN = new Set([408, 409, 425]);

type RazorpayXAuth = { Authorization: string };
const authOf = (cfg: RazorpayXConfig): RazorpayXAuth => ({ Authorization: `Basic ${btoa(`${cfg.keyId}:${cfg.keySecret}`)}` });

/** What one RazorpayX payout record says, or null when it has no readable id or status. */
export function readPayout(p: Record<string, unknown>, ids: PayoutIds | null = null): PayoutSent | null {
  const ref = str(p.id);
  const state = str(p.status);
  if (!ref || !state) return null;
  if (NOT_PAID.has(state)) {
    const details = (p.status_details ?? {}) as Record<string, unknown>;
    const note = (str(details.description) ?? `RazorpayX payout ${state}`).slice(0, 200);
    return { ok: false, note, ref, ids, ...(state === "reversed" ? { returned: true as const } : {}) };
  }
  return { ok: true, ref, final: state === "processed", utr: str(p.utr), state, ids };
}

/**
 * What RazorpayX has under our reference: the payout, or null when it has none. Throws UnknownOutcome when the list
 * cannot be read, or answers with payouts that are not ours (then it says nothing about ours).
 */
async function findPayout(cfg: RazorpayXConfig, claim: PayoutClaim, f: Fetch, ids: PayoutIds | null): Promise<PayoutSent | null> {
  const reference = payoutReference(claim);
  const query = `account_number=${encodeURIComponent(cfg.accountNumber)}&reference_id=${encodeURIComponent(reference)}&count=100`;
  const a = await callJson(f, `${BASE}/v1/payouts?${query}`, { method: "GET", headers: authOf(cfg), timeoutMs: MOVE_CALL_MS });
  if (a.status >= 400 || !Array.isArray(a.body.items)) throw new UnknownOutcome(`payout look-up answered ${a.status}`);
  const all = items(a.body);
  if (all.length === 0) return null;
  const ours = all.filter((p) => p.reference_id === reference);
  if (ours.length === 0) throw new UnknownOutcome("payout look-up did not filter by reference");
  const read = ours.map((p) => readPayout(p, ids));
  // One that was or may still be paid decides, over one that was not.
  const found = read.find((p) => p?.ok && p.final) ?? read.find((p) => p?.ok) ?? read.find((p) => p);
  if (!found) throw new UnknownOutcome("payout look-up gave a payout without id or status");
  return found;
}

/** Ask about a payout RazorpayX already took (its pout_ id). Null when the answer does not settle anything. */
export async function readSentPayout(cfg: RazorpayXConfig, ref: string, f: Fetch = fetch): Promise<PayoutSent | null> {
  const a = await callJson(f, `${BASE}/v1/payouts/${encodeURIComponent(ref)}`, { method: "GET", headers: authOf(cfg), timeoutMs: MOVE_CALL_MS });
  if (a.status >= 400 || str(a.body.id) !== ref) return null;
  return readPayout(a.body);
}

/**
 * Send one claimed payout. Makes the RazorpayX contact and fund account first when the claim has no ids, and hands
 * them to `onIds` before the payout itself is sent, so an unknown outcome on the payout never loses them.
 */
export async function sendPayout(
  cfg: RazorpayXConfig,
  claim: PayoutClaim,
  f: Fetch = fetch,
  onIds?: (ids: PayoutIds) => Promise<void>,
): Promise<PayoutSent> {
  const auth = authOf(cfg);
  const post = (path: string, body: unknown, extra: Record<string, string> = {}) =>
    callJson(f, BASE + path, { method: "POST", headers: { ...auth, ...extra }, body, timeoutMs: MOVE_CALL_MS });

  // A second attempt follows one whose answer we never got: it may have been taken.
  if (claim.attempts > 1) {
    const earlier = await findPayout(cfg, claim, f, null);
    if (earlier) return earlier;
  }

  if (claim.amountMinor < 100) return { ok: false, note: "RazorpayX sends ₹1 or more", ref: null, ids: null };
  const upi = claim.method === "upi" && claim.upi;
  const bank = claim.method === "bank" && claim.accountNumber && claim.ifsc;
  if (!upi && !bank) return { ok: false, note: "The worker has no payout details saved", ref: null, ids: null };

  let ids: PayoutIds | null = null;
  let fundAccountId = claim.fundAccountId;
  if (!fundAccountId) {
    let contactId = claim.contactId;
    if (!contactId) {
      const c = await post("/v1/contacts", {
        name: contactName(claim.holderName),
        type: "vendor",
        reference_id: claim.workerId.replace(/-/g, "").slice(0, 40),
        notes: { user_id: claim.workerId },
      });
      if (c.status >= 400) return { ok: false, note: refusalNote(c), ref: null, ids: null };
      contactId = str(c.body.id);
      if (!contactId) return { ok: false, note: "RazorpayX did not return a contact id", ref: null, ids: null };
    }
    const fa = await post("/v1/fund_accounts", upi
      ? { contact_id: contactId, account_type: "vpa", vpa: { address: claim.upi } }
      : {
        contact_id: contactId,
        account_type: "bank_account",
        bank_account: { name: (claim.holderName ?? contactName(null)).slice(0, 120), ifsc: claim.ifsc, account_number: claim.accountNumber },
      });
    if (fa.status >= 400) return { ok: false, note: refusalNote(fa), ref: null, ids: null };
    fundAccountId = str(fa.body.id);
    if (!fundAccountId) return { ok: false, note: "RazorpayX did not return a fund account id", ref: null, ids: null };
    ids = { contactId, fundAccountId };
    if (onIds) await onIds(ids);
  }

  const a = await post("/v1/payouts", {
    account_number: cfg.accountNumber,
    fund_account_id: fundAccountId,
    amount: claim.amountMinor,
    currency: "INR",
    mode: upi ? "UPI" : "IMPS",
    purpose: "payout",
    queue_if_low_balance: true,
    reference_id: payoutReference(claim),
    narration: "TaskDrop task payment",
    notes: { key: claim.key, payout_id: claim.payoutId },
  }, { "X-Payout-Idempotency": payoutReference(claim) });
  const answer = a.status < 400 ? readPayout(a.body, ids) : null;
  if (answer) return answer;
  // A refusal, or an answer we cannot read. What RazorpayX has under our reference decides.
  const found = await findPayout(cfg, claim, f, ids);
  if (found) return found;
  if (a.status >= 400 && !MAYBE_TAKEN.has(a.status) && !/idempoten/i.test(refusalNote(a))) {
    return { ok: false, note: refusalNote(a), ref: null, ids };
  }
  throw new UnknownOutcome(`payout answered ${a.status} and is not on record yet`);
}
