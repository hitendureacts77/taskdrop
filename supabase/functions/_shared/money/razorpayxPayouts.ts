import type { Fetch } from "./types.ts";
import { BASE, type RazorpayConfig } from "./razorpayRoute.ts";
import { callJson, MOVE_CALL_MS, refusalNote, str } from "./util.ts";

/**
 * RazorpayX Payouts for current Plan B (rail `razorpayx`, docs/design/plan-b-money/TASKDROP_ACCOUNT.md): the worker's
 * share leaves TaskDrop's RazorpayX current account by API instead of by hand. Written from razorpay.com/docs/api/x
 * on 9 Dec 2026 and NOT yet run against a RazorpayX account (we do not have one yet).
 *
 *   contact        POST /v1/contacts {name, type: "vendor", reference_id}  (an exact repeat returns the same contact)
 *   fund account   POST /v1/fund_accounts {contact_id, account_type: "bank_account", bank_account: {name, ifsc,
 *                  account_number}} (an exact repeat returns the same one) or account_type "vpa", vpa: {address}
 *                  (the vpa body and its repeat rule are NOT CONFIRMED: the docs page shows vpa only in answers)
 *   payout         POST /v1/payouts {account_number, fund_account_id, amount, currency, mode "UPI" | "IMPS",
 *                  purpose "payout", queue_if_low_balance: true, reference_id <= 40, narration <= 30, notes}
 *                  with header X-Payout-Idempotency (recommended by the docs; its allowed characters and length
 *                  are NOT CONFIRMED, so we send our key with anything but letters, digits, _ and - as "-")
 *   statuses       queued, pending, processing, processed, rejected, cancelled, reversed, failed (pending and
 *                  rejected only with an approval workflow). Only processed is final for us here; failures and
 *                  reversals also come by webhook (money-webhook).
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
};

export type PayoutIds = { contactId: string; fundAccountId: string };

/**
 * ok + final: processed (utr known). ok, not final: RazorpayX took it and is sending it (the webhook finishes it).
 * ok false: refused or failed, staff are told. A network failure or 5xx is thrown as UnknownOutcome instead.
 */
export type PayoutSent =
  | { ok: true; ref: string; final: boolean; utr: string | null; state: string; ids: PayoutIds | null }
  | { ok: false; note: string; ref: string | null; ids: PayoutIds | null };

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
  };
}

/** The X-Payout-Idempotency value for one payout: our key, one to one, in characters any API takes. */
export function payoutIdempotencyKey(key: string): string {
  return key.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 100);
}

/** A contact name RazorpayX accepts: 3-50 of letters, digits, space and ’-_/().; never ending in a symbol but ".". */
function contactName(name: string | null): string {
  const clean = (name ?? "").replace(/[^A-Za-z0-9 ’\-_/().]/g, " ").replace(/\s+/g, " ").trim().slice(0, 50)
    .replace(/[’\-_/()\s]+$/, "");
  return clean.length >= 3 ? clean : "TaskDrop worker";
}

/** The payout status words RazorpayX uses that mean the worker was not paid. */
const NOT_PAID = new Set(["rejected", "cancelled", "reversed", "failed"]);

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
  const auth = { Authorization: `Basic ${btoa(`${cfg.keyId}:${cfg.keySecret}`)}` };
  const post = (path: string, body: unknown, extra: Record<string, string> = {}) =>
    callJson(f, BASE + path, { method: "POST", headers: { ...auth, ...extra }, body, timeoutMs: MOVE_CALL_MS });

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
    reference_id: claim.payoutId.slice(0, 40),
    narration: "TaskDrop task payment",
    notes: { key: claim.key, payout_id: claim.payoutId },
  }, { "X-Payout-Idempotency": payoutIdempotencyKey(claim.key) });
  if (a.status >= 400) return { ok: false, note: refusalNote(a), ref: str(a.body.id), ids };
  const ref = str(a.body.id);
  if (!ref) return { ok: false, note: "RazorpayX did not return a payout id", ref: null, ids };
  const state = str(a.body.status) ?? "";
  if (NOT_PAID.has(state)) {
    const details = (a.body.status_details ?? {}) as Record<string, unknown>;
    return { ok: false, note: (str(details.description) ?? `RazorpayX payout ${state}`).slice(0, 200), ref, ids };
  }
  return { ok: true, ref, final: state === "processed", utr: str(a.body.utr), state, ids };
}
