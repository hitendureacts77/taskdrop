import { AmountTooBig, isAmountTooBigAnswer, type Fetch, type MoneyProvider, type MoveInput, type MoveResult, type PayeeStatus, type WebhookEvent } from "./types.ts";
import { callJson, esc, hmacHex, MOVE_CALL_MS, num, PERSON_CALL_MS, payeeHint, refusalNote, safeEqual, sha256Hex, str } from "./util.ts";

/**
 * Razorpay Route adapter (decision 3, decided 19 Nov 2026: Razorpay is the Plan B payment company). Written from razorpay.com/docs on 18 Nov 2026 and NOT yet
 * run against a test account: see docs/integrations/razorpay-route.md, whose "NOT CONFIRMED" points are
 * marked again here. Route needs ₹40 lakh turnover today, which may rule it out (S.4).
 *
 *   payee        POST /v2/accounts (composite, business_type=individual), GET /v2/accounts/:id
 *   payment      POST /v1/orders with transfers[{account, amount, on_hold:true}], paid on Razorpay's
 *                hosted checkout (POST form to /v1/checkout/embedded; must be enabled on the account,
 *                NOT CONFIRMED)
 *   release      PATCH /v1/transfers/:id {on_hold:false}
 *   refund       POST /v1/payments/:id/refund (reverse_all for a full refund; a split first reverses
 *                the refunded part of the transfer, POST /v1/transfers/:id/reversals)
 *   invites      (292) POST /v1/orders with payment.capture = "manual" and capture_options.manual_expiry_period
 *                (Razorpay gives an uncollected payment back by itself after that), then on accept:
 *                POST /v1/payments/:id/capture, POST /v1/payments/:id/transfers [{account, amount, on_hold:true}],
 *                and a partial refund of what a cheaper winner leaves over (capture options NOT CONFIRMED on
 *                our account; read from razorpay.com/docs on 2 Dec 2026)
 *   webhooks     X-Razorpay-Signature = hex HMAC-SHA256(raw body), x-razorpay-event-id to dedupe
 *
 * Razorpay documents no idempotency header for refunds or reversals (NOT CONFIRMED), so each one carries
 * our move key in `receipt`/`notes.key`, and we look for an earlier one with that key before sending.
 */

export const BASE = "https://api.razorpay.com";

export type RazorpayConfig = { keyId: string; keySecret: string; webhookSecret: string };

function statusOf(s: unknown): PayeeStatus {
  switch (s) {
    case "activated":
      return "active";
    case "suspended":
      return "suspended";
    case "rejected":
      return "rejected";
    default:
      return "pending"; // created, under_review, needs_clarification, not_activated (list NOT CONFIRMED)
  }
}

export function items(body: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(body.items) ? (body.items as Record<string, unknown>[]) : [];
}

export const keyOf = (row: Record<string, unknown>): string | null =>
  str((row.notes as Record<string, unknown> | undefined)?.key) ?? str(row.receipt);

/**
 * The Idempotency-Key for one payee setup: the person plus a keyed hash of exactly what is sent. The same
 * details typed again (a retry after a timeout, or a double tap) give the same key, so Razorpay answers with
 * the account it already made instead of making a second one. Changed details (a new bank account or UPI ID,
 * a corrected name) give a new key, so Razorpay never replays the old account for them or refuses them as a
 * reused key. It used to be `payee:<user>` for life (bug hunt, 3 Dec). The hash is an HMAC under the key
 * secret, so the header carries nothing that could be turned back into the PAN or account number; it is
 * never logged. Letters, digits and dashes only, 63 characters.
 */
export async function payeeKey(secret: string, userId: string, body: unknown): Promise<string> {
  const digest = await hmacHex(secret, JSON.stringify(body));
  return `payee-${userId.replace(/-/g, "").toLowerCase()}-${digest.slice(0, 24)}`;
}

export function razorpayRouteProvider(cfg: RazorpayConfig, f: Fetch = fetch): MoneyProvider {
  const auth = { Authorization: `Basic ${btoa(`${cfg.keyId}:${cfg.keySecret}`)}` };
  // F12: calls a person waits on pass PERSON_CALL_MS; money moves keep the longer MOVE_CALL_MS default.
  const get = (path: string, timeoutMs = MOVE_CALL_MS) => callJson(f, BASE + path, { method: "GET", headers: auth, timeoutMs });
  const send = (method: string, path: string, body: unknown, extra: Record<string, string> = {}, timeoutMs = MOVE_CALL_MS) =>
    callJson(f, BASE + path, { method, headers: { ...auth, ...extra }, body, timeoutMs });
  /** What is left of one person-facing budget that started at `t0` (two calls in a row share the 7 s). */
  const left = (t0: number) => PERSON_CALL_MS - (Date.now() - t0);

  /** The transfer made with the order, found through the payment when we were not told it. */
  async function transferFor(move: MoveInput): Promise<string | null> {
    if (move.transferId) return move.transferId;
    if (!move.paymentId) return null;
    const a = await get(`/v1/payments/${encodeURIComponent(move.paymentId)}/transfers`);
    return str(items(a.body)[0]?.id);
  }

  return {
    name: "razorpay_route",

    async setupPayee(input) {
      const settlement = input.method === "upi"
        ? { upi: { vpa: input.upi }, is_default: true }
        : { bank_account: { account_number: input.accountNumber, ifsc_code: input.ifsc, beneficiary_name: input.name }, is_default: true };
      const body = {
        type: "route",
        reference_id: input.userId.replace(/-/g, "").slice(0, 20),
        legal_business_name: input.name,
        contact_name: input.name,
        business_type: "individual",
        ...(input.email ? { email: input.email } : {}),
        ...(input.phone ? { phone: input.phone } : {}),
        tnc_accepted: true,
        stakeholder: { name: input.name, kyc: { pan: input.pan } },
        settlement_accounts: [settlement],
      };
      const a = await send("POST", "/v2/accounts", body, { "Idempotency-Key": await payeeKey(cfg.keySecret, input.userId, body) }, PERSON_CALL_MS);
      if (a.status >= 400) throw new Error(refusalNote(a));
      const id = str(a.body.id);
      if (!id) throw new Error("Razorpay did not return an account id");
      return { accountId: id, status: statusOf(a.body.status), hint: payeeHint(input.method, input.upi, input.accountNumber) };
    },

    async payeeStatus(accountId) {
      const a = await get(`/v2/accounts/${encodeURIComponent(accountId)}`, PERSON_CALL_MS);
      if (a.status >= 400) throw new Error(refusalNote(a));
      return { status: statusOf(a.body.status) };
    },

    async startPayment(input) {
      const a = await send("POST", "/v1/orders", {
        amount: input.chargedMinor,
        currency: "INR",
        receipt: input.holdId.slice(0, 40),
        notes: { hold_id: input.holdId, task_id: input.taskId },
        transfers: [{
          account: input.payeeAccountId,
          amount: input.workerShareMinor,
          currency: "INR",
          on_hold: true,
          notes: { hold_id: input.holdId },
        }],
      }, {}, PERSON_CALL_MS);
      if (isAmountTooBigAnswer(a.status, a.body)) throw new AmountTooBig(refusalNote(a));
      if (a.status >= 400) throw new Error(refusalNote(a));
      const id = str(a.body.id);
      if (!id) throw new Error("Razorpay did not return an order id");
      return { orderId: id, ref: "rzp_hosted" };
    },

    checkoutPage(_ref, ctx) {
      const fields: Record<string, string> = {
        key_id: cfg.keyId, // the public key id, safe in a page
        order_id: ctx.orderId,
        amount: String(ctx.chargedMinor),
        currency: "INR",
        name: "TaskDrop",
        description: ctx.title.slice(0, 60),
        [`notes[${ctx.tag ?? "hold_order"}]`]: ctx.orderId,
        ...(ctx.returnUrl ? { callback_url: ctx.returnUrl, cancel_url: ctx.returnUrl } : {}),
      };
      const inputs = Object.entries(fields)
        .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("");
      return {
        html: `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
          `<title>Pay for your task</title></head><body style="font-family:sans-serif;padding:24px">` +
          `<p>Opening Razorpay…</p><form id="f" method="POST" action="${BASE}/v1/checkout/embedded">${inputs}` +
          `<button type="submit">Continue to pay</button></form><script>document.getElementById("f").submit()</script></body></html>`,
      };
    },

    async startFunding(input) {
      const a = await send("POST", "/v1/orders", {
        amount: input.amountMinor,
        currency: "INR",
        receipt: input.fundId.slice(0, 40),
        notes: { fund_id: input.fundId, task_id: input.taskId },
        payment: {
          capture: "manual",
          capture_options: { manual_expiry_period: Math.max(12, Math.round(input.acceptMinutes)), refund_speed: "normal" },
        },
      }, {}, PERSON_CALL_MS);
      if (isAmountTooBigAnswer(a.status, a.body)) throw new AmountTooBig(refusalNote(a));
      if (a.status >= 400) throw new Error(refusalNote(a));
      const id = str(a.body.id);
      if (!id) throw new Error("Razorpay did not return an order id");
      return { orderId: id, ref: "rzp_hosted" };
    },

    async readAuthorization(orderId) {
      const o = await get(`/v1/orders/${encodeURIComponent(orderId)}/payments`, PERSON_CALL_MS);
      if (o.status >= 400) throw new Error(refusalNote(o));
      const p = items(o.body).find((x) => x.status === "authorized" || x.status === "captured");
      if (!p) return { authorized: false };
      return { authorized: true, paymentId: str(p.id), amountMinor: num(p.amount) };
    },

    async captureToHold(c) {
      if (!c.paymentId) return { ok: false, note: "No payment to collect" };
      if (!c.payeeAccountId) return { ok: false, note: "The worker has no linked account" };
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

      // 2. The worker's share, held on their linked account. Our key in notes makes a retry the same transfer.
      const earlier = await get(`/v1/payments/${pay}/transfers`);
      let transfer = str(items(earlier.body).find((t) => keyOf(t) === c.key)?.id);
      if (!transfer) {
        const t = await send("POST", `/v1/payments/${pay}/transfers`, {
          transfers: [{
            account: c.payeeAccountId, amount: c.workerShareMinor, currency: "INR", on_hold: true,
            notes: { key: c.key, fund_id: c.fundId, hold_id: c.holdId },
          }],
        });
        // From here the money is collected: a refusal means it must all go back to the poster.
        if (t.status >= 400) return { ok: false, note: refusalNote(t), collected: true };
        transfer = str(items(t.body)[0]?.id) ?? str(t.body.id);
        if (!transfer) return { ok: false, note: "Razorpay did not return a transfer id", collected: true };
      }

      // 3. What a cheaper winner leaves over goes straight back to the poster.
      const extra = c.amountMinor - c.chargedMinor;
      let note: string | null = null;
      let extraRefunded = true;
      if (extra > 0) {
        const key = `${c.key}:extra`;
        const refunds = await get(`/v1/payments/${pay}/refunds`);
        if (!items(refunds.body).some((r) => keyOf(r) === key)) {
          const r = await send("POST", `/v1/payments/${pay}/refund`, { amount: extra, speed: "normal", receipt: key.slice(0, 40), notes: { key } });
          if (r.status >= 400) {
            note = `Held, but the extra ${extra} was not refunded: ${refusalNote(r)}`;
            extraRefunded = false;
          }
        }
      }
      return { ok: true, ref: transfer, note, extraRefunded };
    },

    async readPayment(orderId) {
      const t0 = Date.now();
      const o = await get(`/v1/orders/${encodeURIComponent(orderId)}/payments`, PERSON_CALL_MS);
      if (o.status >= 400) throw new Error(refusalNote(o));
      const paid = items(o.body).find((p) => p.status === "captured");
      if (!paid) return { paid: false };
      const paymentId = str(paid.id);
      let transferId: string | null = null;
      if (paymentId) {
        const t = await get(`/v1/payments/${encodeURIComponent(paymentId)}/transfers`, left(t0));
        transferId = str(items(t.body)[0]?.id);
      }
      return { paid: true, paymentId, transferId, amountMinor: num(paid.amount) };
    },

    async release(move): Promise<MoveResult> {
      const transfer = await transferFor(move);
      if (!transfer) return { ok: false, note: "No transfer found for this payment" };
      const a = await send("PATCH", `/v1/transfers/${encodeURIComponent(transfer)}`, { on_hold: false });
      if (a.status < 400 || a.body.on_hold === false) return { ok: true, ref: transfer };
      return { ok: false, note: refusalNote(a) };
    },

    async refund(move): Promise<MoveResult> {
      if (!move.paymentId) return { ok: false, note: "No payment to refund" };
      const pay = encodeURIComponent(move.paymentId);

      // Already sent with this key? Then it is the same refund (a retry after an unknown outcome).
      const earlier = await get(`/v1/payments/${pay}/refunds`);
      const same = items(earlier.body).find((r) => keyOf(r) === move.key);
      if (same && str(same.id)) return { ok: true, ref: str(same.id)! };

      const full = move.status !== "split_asked";
      if (!full) {
        // A split: only what the worker does not keep comes off the transfer. A fine split keeps
        // charged - refund; a dispute split (migration 255) keeps release_minor, which is less (TaskDrop's
        // commission on the part done stays with TaskDrop). An older claim without release_minor is a fine.
        const keep = move.releaseMinor != null && move.releaseMinor >= 0
          ? Math.min(move.releaseMinor, move.chargedMinor - move.amountMinor)
          : move.chargedMinor - move.amountMinor;
        const reverse = Math.max(move.workerShareMinor - keep, 0);
        const transfer = await transferFor(move);
        if (reverse > 0 && transfer) {
          const t = encodeURIComponent(transfer);
          const rev = await get(`/v1/transfers/${t}/reversals`);
          if (!items(rev.body).some((r) => keyOf(r) === `${move.key}:reverse`)) {
            const r = await send("POST", `/v1/transfers/${t}/reversals`, { amount: reverse, notes: { key: `${move.key}:reverse` } });
            if (r.status >= 400) return { ok: false, note: refusalNote(r) };
          }
        }
      }
      const a = await send("POST", `/v1/payments/${pay}/refund`, {
        amount: move.amountMinor,
        speed: "normal",
        receipt: move.key.slice(0, 40),
        notes: { key: move.key },
        ...(full ? { reverse_all: true } : {}),
      });
      if (a.status >= 400) return { ok: false, note: refusalNote(a) };
      return { ok: true, ref: str(a.body.id) ?? move.key };
    },

    async settlementTotal(day) {
      // Payments captured that India day for a Plan B hold (the checkout page tags each with notes.hold_order).
      const from = Math.floor(new Date(`${day}T00:00:00+05:30`).getTime() / 1000);
      const to = from + 86_400 - 1;
      let total = 0;
      let rows = 0;
      for (let skip = 0; skip < 5_000; skip += 100) {
        const a = await get(`/v1/payments?from=${from}&to=${to}&count=100&skip=${skip}`);
        if (a.status >= 400) throw new Error(refusalNote(a));
        const page = items(a.body);
        for (const p of page) {
          if (p.status !== "captured" && p.status !== "refunded") continue;
          const notes = p.notes as Record<string, unknown> | undefined;
          // An invite round counts only once collected: an authorisation Razorpay gave back was never ours.
          if (!str(notes?.hold_order) && !(str(notes?.fund_order) && p.captured === true)) continue;
          total += num(p.amount) ?? 0;
          rows += 1;
        }
        if (page.length < 100) break;
      }
      return { totalMinor: total, rows };
    },

    async verifyWebhook(raw, headers): Promise<WebhookEvent | null> {
      const sent = headers.get("x-razorpay-signature") ?? "";
      if (!sent || !cfg.webhookSecret || !safeEqual(sent, await hmacHex(cfg.webhookSecret, raw))) return null;
      let e: { event?: string; payload?: Record<string, { entity?: Record<string, unknown> }> };
      try {
        e = JSON.parse(raw);
      } catch {
        return null;
      }
      const id = headers.get("x-razorpay-event-id") ?? `sha:${(await sha256Hex(raw)).slice(0, 40)}`;
      const payment = e.payload?.payment?.entity ?? {};
      const kind = e.event ?? "";
      if (kind === "payment.authorized") {
        return { id, raw: kind, kind: "payment.authorized", orderId: str(payment.order_id), paymentId: str(payment.id), amountMinor: num(payment.amount) };
      }
      if (kind === "payment.captured" || kind === "order.paid") {
        return {
          id, raw: kind, kind: "payment.paid",
          orderId: str(payment.order_id) ?? str(e.payload?.order?.entity?.id),
          paymentId: str(payment.id),
          amountMinor: num(payment.amount),
        };
      }
      if (kind.startsWith("account.") || kind.startsWith("product.route.")) {
        const acc = e.payload?.account?.entity ?? {};
        const product = e.payload?.merchant_product?.entity ?? {};
        const accountId = str(acc.id) ?? str(product.account_id);
        const state = kind.split(".").pop();
        return { id, raw: kind, kind: "payee.status", accountId, payeeStatus: statusOf(state === "activated" ? "activated" : state) };
      }
      if (kind === "transfer.failed" || kind === "refund.failed") {
        const ent = e.payload?.transfer?.entity ?? e.payload?.refund?.entity ?? {};
        return { id, raw: kind, kind: "move.failed", paymentId: str(ent.payment_id) ?? str(ent.source), note: kind };
      }
      return { id, raw: kind, kind: "other" };
    },
  };
}
