import { items, keyOf } from "./money/razorpayRoute.ts";
import { type Fetch, UnknownOutcome } from "./money/types.ts";
import { callJson, num, refusalNote, str } from "./money/util.ts";

/**
 * Payments made through a Razorpay Payment Link (the razorpay function): sending part of one back, and writing down
 * what a read of the link said. No Deno imports, so the unit tests run it under Node.
 */

const BASE = "https://api.razorpay.com/v1";

export type LinkRefund =
  /** Sent now, or found from an earlier try (`earlier`). `amountMinor` is what that refund really was. */
  | { outcome: "sent"; ref: string; amountMinor: number; earlier: boolean }
  /** Razorpay said no: nothing was sent, so it may be tried again straight away. */
  | { outcome: "refused"; status: number; note: string }
  /** No clear answer: it may have been sent. Keep the claim; the next try looks for it first. */
  | { outcome: "unknown"; note: string };

/**
 * One refund has one key: the payment and what was already recorded as refunded on it. A try that ended without an
 * answer leaves that figure as it was, so the next try has the same key; a recorded refund moves it on.
 */
export const linkRefundKey = (paymentId: string, refundedMinor: number): string => `link-refund:${paymentId}:${refundedMinor}`;

/** Send a refund once: first look for one this payment already has under our key, and only then ask for a new one. */
export async function refundLinkPayment(
  f: Fetch,
  headers: Record<string, string>,
  r: { providerPaymentId: string; key: string; amountMinor: number; notes: Record<string, string> },
): Promise<LinkRefund> {
  const url = `${BASE}/payments/${encodeURIComponent(r.providerPaymentId)}`;
  try {
    const before = await callJson(f, `${url}/refunds?count=100`, { method: "GET", headers });
    if (before.status >= 400) return { outcome: "refused", status: before.status, note: refusalNote(before) };
    // An answer with no list is not "no refunds".
    if (!Array.isArray(before.body.items)) return { outcome: "unknown", note: "could not read the earlier refunds" };
    const same = items(before.body).find((x) => keyOf(x) === r.key && x.status !== "failed");
    const sameId = str(same?.id);
    if (same && sameId) return { outcome: "sent", ref: sameId, amountMinor: num(same.amount) ?? r.amountMinor, earlier: true };

    const a = await callJson(f, `${url}/refund`, {
      method: "POST",
      headers,
      body: { amount: r.amountMinor, speed: "normal", notes: { ...r.notes, key: r.key } },
    });
    // 408 and 409: an earlier request may still be going through.
    if (a.status === 408 || a.status === 409) return { outcome: "unknown", note: refusalNote(a) };
    if (a.status >= 400) return { outcome: "refused", status: a.status, note: refusalNote(a) };
    const id = str(a.body.id);
    if (!id) return { outcome: "unknown", note: "Razorpay did not return a refund id" };
    return { outcome: "sent", ref: id, amountMinor: num(a.body.amount) ?? r.amountMinor, earlier: false };
  } catch (e) {
    if (e instanceof UnknownOutcome) return { outcome: "unknown", note: e.message };
    throw e;
  }
}

/** The part of the database client saveLinkStatus uses. */
type PaymentsUpdate = {
  from(table: "payments"): {
    update(values: Record<string, unknown>): {
      eq(column: string, value: string): {
        neq(column: string, value: string): {
          select(columns: string): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
        };
      };
    };
  };
};

/**
 * Write down what the link said. A payment that is already paid is left alone: the webhook may have settled it after
 * the link was read. Answers the status the payment has now.
 */
export async function saveLinkStatus(
  db: PaymentsUpdate,
  paymentId: string,
  status: "paid" | "cancelled" | "created",
  providerPaymentId: string | null,
): Promise<{ status: "paid" | "cancelled" | "created"; error: string | null }> {
  const { data, error } = await db
    .from("payments")
    .update({
      status,
      paid_at: status === "paid" ? new Date().toISOString() : null,
      ...(providerPaymentId ? { provider_payment_id: providerPaymentId } : {}),
    })
    .eq("id", paymentId)
    .neq("status", "paid")
    .select("id");
  if (error) return { status, error: error.message };
  return { status: (data ?? []).length === 0 ? "paid" : status, error: null };
}
