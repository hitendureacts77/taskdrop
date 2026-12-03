import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2.116.0";
import { background, guarded, captureSecurityEvent, captureServerError, logServer } from "../_shared/monitoring.ts";
import { secret } from "../_shared/secrets.ts";
import { runMoves } from "../_shared/money/index.ts";
import { razorpayRouteProvider } from "../_shared/money/razorpayRoute.ts";

/**
 * Razorpay Route webhook for Plan B (task 2.21, migration 195).
 *
 * Public (verify_jwt = false): Razorpay has no Supabase session. What makes it safe is the signature,
 * checked on the exact bytes before anything is read or written.
 *
 *   payment.captured / order.paid   the poster's payment arrived: hold it and fund the task
 *   payment.authorized              (292) an invite round's payment is authorised: send the invites
 *   account.* / product.route.*     a worker's linked account changed (activated, under review, ...)
 *   transfer.failed / refund.failed a money move failed after Razorpay accepted it: tell the team
 *
 * Answering fast (full app review F13, migration 316):
 *   1. the signature is checked first, with no database trip, so a forged call costs nothing;
 *   2. ONE database call, plan_b_webhook_apply, records the event id AND does the event's database part in the
 *      same transaction. If it fails, nothing is kept and we answer 500, so Razorpay sends it again (never lost).
 *      A repeat of an event id already recorded is 'duplicate' and changes nothing (never applied twice);
 *   3. we answer 200;
 *   4. only then, in the background, the one outside call: a late payment's refund at Razorpay. The hold is
 *      already 'refund_asked', so if this run does not finish, the money-moves job sends it (same key, once).
 *
 * Needs RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET. Point a Razorpay webhook at
 *   https://<project>.supabase.co/functions/v1/money-webhook
 */

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

type Applied = { first?: boolean; result?: string; hold_id?: string | null };

Deno.serve(guarded("money-webhook", async (req: Request) => {
  if (req.method !== "POST") return json({ ok: false, error: "POST only", code: "BAD_REQUEST" }, 405);

  const [keyId, keySecret, webhookSecret] = await Promise.all([
    secret("RAZORPAY_KEY_ID"), secret("RAZORPAY_KEY_SECRET"), secret("RAZORPAY_WEBHOOK_SECRET"),
  ]);
  if (!keyId || !keySecret || !webhookSecret) {
    await logServer("error", "money-webhook", "Razorpay secrets are not configured");
    return json({ ok: false, error: "Webhook is not configured", code: "NOT_CONFIGURED", configured: false }, 503);
  }

  // Razorpay Route needs no environment to read a signature or send a refund (only the simulated provider does).
  const provider = razorpayRouteProvider({ keyId, keySecret, webhookSecret });
  const raw = await req.text();
  const event = await provider.verifyWebhook(raw, req.headers);
  if (!event) {
    background(Promise.all([
      logServer("warn", "money-webhook", "bad signature", { signed: Boolean(req.headers.get("x-razorpay-signature")) }),
      captureSecurityEvent("bad_signature", "money-webhook"),
    ]));
    return json({ ok: false, error: "Bad signature", code: "BAD_SIGNATURE" }, 401);
  }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const { data, error } = await admin.rpc("plan_b_webhook_apply", {
    p_provider: "razorpay_route",
    p_event_id: event.id,
    p_kind: event.kind,
    p_raw: event.raw,
    p_order_id: event.orderId ?? null,
    p_payment_id: event.paymentId ?? null,
    p_transfer_id: event.transferId ?? null,
    p_amount_minor: event.amountMinor ?? null,
    p_account_id: event.accountId ?? null,
    p_payee_status: event.payeeStatus ?? null,
  });
  if (error) {
    // Nothing was kept (one transaction): answer 500 so Razorpay sends it again.
    await Promise.all([
      logServer("error", "money-webhook", "could not record the event", { event: event.raw, error: error.message }),
      captureServerError(error, { fn: "money-webhook", step: "apply" }),
    ]);
    return json({ ok: false, error: "Try again", code: "RETRY" }, 500);
  }

  const applied = (data ?? {}) as Applied;
  const result = String(applied.result ?? "");
  background(afterAnswer(admin, provider, event.raw, result, applied.hold_id ?? null));
  return json({ ok: true, result });
}));

/** Everything that may run after Razorpay has its answer: log lines, alerts to Sentry, a late refund. */
async function afterAnswer(
  admin: SupabaseClient,
  provider: ReturnType<typeof razorpayRouteProvider>,
  kind: string,
  result: string,
  holdId: string | null,
): Promise<void> {
  try {
    if (result === "amount_mismatch") {
      await logServer("error", "money-webhook", "paid amount differs from what we hold, kept for staff", { event: kind });
      await captureSecurityEvent("amount_mismatch", "money-webhook");
    }
    if (result === "alerted") {
      await captureServerError(new Error(`Razorpay reported ${kind}`), { fn: "money-webhook", step: "move_failed" });
    }
    if (result === "refund" && holdId) {
      // Paid for a hire that had ended: send it straight back. money-moves retries this if it does not finish.
      await runMoves(admin, provider, holdId).catch((e) => captureServerError(e, { fn: "money-webhook", step: "late_refund" }));
    }
    await logServer("info", "money-webhook", "message", { event: kind, result });
  } catch (e) {
    await captureServerError(e, { fn: "money-webhook", step: "after_answer" });
  }
}
