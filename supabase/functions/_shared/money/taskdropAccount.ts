import { AmountTooBig, isAmountTooBigAnswer, type Fetch, type MoneyProvider, type MoveResult, type PayoutState, type WebhookEvent } from "./types.ts";
import { BASE, items, keyOf, razorpayRouteProvider, type RazorpayConfig } from "./razorpayRoute.ts";
import { callJson, MOVE_CALL_MS, num, PERSON_CALL_MS, payeeHint, refusalNote, str } from "./util.ts";

/**
 * Current Plan B (9 Dec 2026, docs/design/plan-b-money/TASKDROP_ACCOUNT.md): the poster pays by a normal Razorpay
 * checkout, the payment settles into TaskDrop's own account, and the worker's share is sent from there when the
 * poster approves (by staff from the bank app, or by RazorpayX Payouts later: razorpayxPayouts.ts). Razorpay never
 * holds anything for the worker, so there are no transfers and no linked accounts.
 *
 *   payee        no outside call: the details are returned as `destination` and the money function keeps them in
 *                a private table (plan_b_save_destination)
 *   payment      POST /v1/orders with no transfers, paid on the same hosted checkout as Route
 *   invites      (292) as Route: an authorise-only order, then capture on accept and a keyed refund of what a
 *                cheaper winner leaves over; nothing is transferred, ref = "pay:<paymentId>"
 *   release      no outside call: { ok, ref: "payout:<key>" }. migration 341 adds a worker_payouts row for it
 *   refund       POST /v1/payments/:id/refund, keyed like Route (an earlier refund with our key is the same one)
 *   webhooks     as Route, plus RazorpayX payout.processed / reversed / failed / rejected as "payout.update"
 *
 * What is the same as Route (checkout page, invite orders, authorisation read, daily total, signature check) is
 * Route's own code, so the two cannot drift apart.
 */

/** The account id a taskdrop_account payee gets: ours, not a provider's. */
export function taskdropAccountId(userId: string): string {
  return "td_" + userId.replace(/-/g, "").slice(0, 16);
}

const PAYOUT_STATES: readonly PayoutState[] = ["processed", "reversed", "failed", "rejected"];

export function taskdropAccountProvider(cfg: RazorpayConfig, f: Fetch = fetch): MoneyProvider {
  const route = razorpayRouteProvider(cfg, f);
  const auth = { Authorization: `Basic ${btoa(`${cfg.keyId}:${cfg.keySecret}`)}` };
  const get = (path: string, timeoutMs = MOVE_CALL_MS) => callJson(f, BASE + path, { method: "GET", headers: auth, timeoutMs });
  const send = (method: string, path: string, body: unknown, timeoutMs = MOVE_CALL_MS) =>
    callJson(f, BASE + path, { method, headers: auth, body, timeoutMs });

  /** A refund carrying our key, sent once: a retry after an unknown outcome finds the first one. */
  async function keyedRefund(paymentId: string, amountMinor: number, key: string): Promise<MoveResult> {
    const pay = encodeURIComponent(paymentId);
    const earlier = await get(`/v1/payments/${pay}/refunds`);
    const same = items(earlier.body).find((r) => keyOf(r) === key);
    if (same && str(same.id)) return { ok: true, ref: str(same.id)! };
    const a = await send("POST", `/v1/payments/${pay}/refund`, { amount: amountMinor, speed: "normal", receipt: key.slice(0, 40), notes: { key } });
    if (a.status >= 400) return { ok: false, note: refusalNote(a) };
    return { ok: true, ref: str(a.body.id) ?? key };
  }

  return {
    name: "taskdrop_account",

    setupPayee(input) {
      return Promise.resolve({
        accountId: taskdropAccountId(input.userId),
        status: "active",
        hint: payeeHint(input.method, input.upi, input.accountNumber),
        destination: input.method === "upi"
          ? { method: "upi", upi: input.upi ?? null, name: input.name }
          : { method: "bank", accountNumber: input.accountNumber ?? null, ifsc: input.ifsc ?? null, name: input.name },
      });
    },

    payeeStatus() {
      return Promise.resolve({ status: "active" });
    },

    async startPayment(input) {
      const a = await send("POST", "/v1/orders", {
        amount: input.chargedMinor,
        currency: "INR",
        receipt: input.holdId.slice(0, 40),
        notes: { hold_id: input.holdId, task_id: input.taskId },
      }, PERSON_CALL_MS);
      if (isAmountTooBigAnswer(a.status, a.body)) throw new AmountTooBig(refusalNote(a));
      if (a.status >= 400) throw new Error(refusalNote(a));
      const id = str(a.body.id);
      if (!id) throw new Error("Razorpay did not return an order id");
      return { orderId: id, ref: "rzp_hosted" };
    },

    checkoutPage: (ref, ctx) => route.checkoutPage(ref, ctx),
    startFunding: (input) => route.startFunding(input),
    readAuthorization: (orderId) => route.readAuthorization(orderId),
    settlementTotal: (day) => route.settlementTotal(day),

    async captureToHold(c) {
      if (!c.paymentId) return { ok: false, note: "No payment to collect" };
      const pay = encodeURIComponent(c.paymentId);

      // 1. Collect it, unless an earlier try already did.
      const p = await get(`/v1/payments/${pay}`);
      if (p.status >= 400) return { ok: false, note: refusalNote(p) };
      if (p.body.status === "authorized") {
        const cap = await send("POST", `/v1/payments/${pay}/capture`, { amount: c.amountMinor, currency: "INR" });
        if (cap.status >= 400 && cap.body.status !== "captured") return { ok: false, note: refusalNote(cap) };
      } else if (p.body.status !== "captured") {
        return { ok: false, note: `The payment is ${str(p.body.status) ?? "not collectable"}` };
      }

      // 2. Nothing to transfer: the money is now in TaskDrop's account. 3. What a cheaper winner leaves over goes back.
      const extra = c.amountMinor - c.chargedMinor;
      let note: string | null = null;
      let extraRefunded = true;
      if (extra > 0) {
        const r = await keyedRefund(c.paymentId, extra, `${c.key}:extra`);
        if (!r.ok) {
          note = `Held, but the extra ${extra} was not refunded: ${r.note}`;
          extraRefunded = false;
        }
      }
      return { ok: true, ref: `pay:${c.paymentId}`, note, extraRefunded };
    },

    async readPayment(orderId) {
      const o = await get(`/v1/orders/${encodeURIComponent(orderId)}/payments`, PERSON_CALL_MS);
      if (o.status >= 400) throw new Error(refusalNote(o));
      const paid = items(o.body).find((p) => p.status === "captured");
      if (!paid) return { paid: false };
      return { paid: true, paymentId: str(paid.id), transferId: null, amountMinor: num(paid.amount) };
    },

    release(move) {
      // Nothing leaves the account now: the database writes a worker_payouts row and the payout is sent from it.
      return Promise.resolve({ ok: true, ref: `payout:${move.key}` });
    },

    async refund(move) {
      if (!move.paymentId) return { ok: false, note: "No payment to refund" };
      return await keyedRefund(move.paymentId, move.amountMinor, move.key);
    },

    async verifyWebhook(raw, headers): Promise<WebhookEvent | null> {
      const e = await route.verifyWebhook(raw, headers);
      if (!e || e.kind !== "other" || !e.raw.startsWith("payout.")) return e;
      // RazorpayX payout events (payload.payout.entity: NOT CONFIRMED against a live RazorpayX webhook).
      const state = e.raw.slice("payout.".length) as PayoutState;
      if (!PAYOUT_STATES.includes(state)) return e; // queued, pending, initiated, updated: nothing to record
      let payout: Record<string, unknown> = {};
      try {
        const body = JSON.parse(raw) as { payload?: { payout?: { entity?: Record<string, unknown> } } };
        payout = body.payload?.payout?.entity ?? {};
      } catch {
        return null;
      }
      const details = (payout.status_details ?? {}) as Record<string, unknown>;
      return {
        ...e,
        kind: "payout.update",
        payoutRef: str(payout.id),
        payoutKey: str((payout.notes as Record<string, unknown> | undefined)?.key),
        payoutState: state,
        utr: str(payout.utr),
        note: state === "processed" ? null : (str(details.description) ?? str(payout.failure_reason) ?? `RazorpayX payout ${state}`).slice(0, 200),
      };
    },
  };
}
