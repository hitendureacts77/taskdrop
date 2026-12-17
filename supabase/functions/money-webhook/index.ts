import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2.116.0";
import { readBody } from "../_shared/body.ts";
import { CALLER_GONE_LOG, CALLER_GONE_STATUS } from "../_shared/callerGone.ts";
import { background, guarded, captureSecurityEvent, captureServerError, logServer } from "../_shared/monitoring.ts";
import { secret } from "../_shared/secrets.ts";
import { type MoneyProvider, runMoves, type WebhookEvent } from "../_shared/money/index.ts";
import { razorpayRouteProvider, type RazorpayConfig } from "../_shared/money/razorpayRoute.ts";
import { taskdropAccountProvider } from "../_shared/money/taskdropAccount.ts";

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
 *   payout.processed / reversed /   (current Plan B, migration 341) a RazorpayX worker payout finished: mark the
 *   failed / rejected               worker_payouts row sent (with the UTR) or failed for staff
 *
 * Holds of both kinds come here: current Plan B (taskdrop_account) and Razorpay Plan B (razorpay_route) are signed
 * the same way, and the taskdrop_account reader is Route's reader plus the payout events, so it reads both.
 * RazorpayX webhooks may be set up with their own secret (NOT CONFIRMED): RAZORPAYX_WEBHOOK_SECRET, when set, is
 * tried after RAZORPAY_WEBHOOK_SECRET.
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

  const [keyId, keySecret, webhookSecret, payoutsSecret] = await Promise.all([
    secret("RAZORPAY_KEY_ID"), secret("RAZORPAY_KEY_SECRET"), secret("RAZORPAY_WEBHOOK_SECRET"), secret("RAZORPAYX_WEBHOOK_SECRET"),
  ]);
  if (!keyId || !keySecret || !webhookSecret) {
    await logServer("error", "money-webhook", "Razorpay secrets are not configured");
    return json({ ok: false, error: "Webhook is not configured", code: "NOT_CONFIGURED", configured: false }, 503);
  }

  // Razorpay needs no environment to read a signature or send a refund (only the simulated provider does).
  const keys: RazorpayConfig = { keyId, keySecret, webhookSecret };
  const read = await readBody(req);
  if (!read.ok) {
    if (read.reason === "too_large") return json({ ok: false, error: "The request is too large", code: "TOO_LARGE" }, 413);
    // Razorpay hung up mid-request; it sends the event again.
    background(logServer("info", "money-webhook", CALLER_GONE_LOG));
    return json({ ok: false, error: "The request did not arrive in full", code: "CALLER_GONE" }, CALLER_GONE_STATUS);
  }
  const raw = read.text;
  let event = await taskdropAccountProvider(keys).verifyWebhook(raw, req.headers);
  if (!event && payoutsSecret && payoutsSecret !== webhookSecret) {
    event = await taskdropAccountProvider({ ...keys, webhookSecret: payoutsSecret }).verifyWebhook(raw, req.headers);
  }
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
  if (event.kind === "payout.update") return await applyPayout(admin, event);

  // p_provider is the event-id namespace (and the provider for payee.status, which only Route accounts send);
  // every Razorpay message shares it, whichever kind of hold it is about.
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
  background(afterAnswer(admin, keys, event.raw, result, applied.hold_id ?? null));
  return json({ ok: true, result });
}));

/**
 * A RazorpayX payout finished (current Plan B). The payout row is found by the payout id we saved, or by our key in
 * notes when the webhook beat us to saving it. The row is recorded first and the event id after, so a failure to
 * record answers 500 and RazorpayX sends it again (plan_b_record_payout must take a repeat calmly). A payout that is
 * not ours (one staff sent from the RazorpayX dashboard) is answered 200 so RazorpayX does not keep retrying.
 */
async function applyPayout(admin: SupabaseClient, event: WebhookEvent): Promise<Response> {
  let payoutId: string | null = null;
  for (const ref of [event.payoutRef, event.payoutKey]) {
    if (!ref) continue;
    const found = await admin.rpc("plan_b_payout_by_ref", { p_ref: ref });
    if (found.error) {
      await captureServerError(found.error, { fn: "money-webhook", step: "payout_by_ref" });
      return json({ ok: false, error: "Try again", code: "RETRY" }, 500);
    }
    if (typeof found.data === "string" && found.data) {
      payoutId = found.data;
      break;
    }
  }
  if (!payoutId) {
    await logServer("warn", "money-webhook", "payout event for no payout of ours", { event: event.raw });
    return json({ ok: true, result: "not_ours" });
  }
  const ok = event.payoutState === "processed";
  // The bank sent the money back: this can come after "processed", so it has its own record (426).
  const rec = event.payoutState === "reversed"
    ? await admin.rpc("plan_b_payout_returned", { p_payout_id: payoutId, p_ref: event.payoutRef ?? null, p_note: event.note ?? null })
    : await admin.rpc("plan_b_record_payout", {
      p_payout_id: payoutId, p_ok: ok, p_ref: event.payoutRef ?? null, p_utr: ok ? event.utr ?? null : null,
      p_note: ok ? null : event.note ?? null, p_final: true,
    });
  if (rec.error) {
    await Promise.all([
      logServer("error", "money-webhook", "could not record the payout", { event: event.raw, error: rec.error.message }),
      captureServerError(rec.error, { fn: "money-webhook", step: "record_payout" }),
    ]);
    return json({ ok: false, error: "Try again", code: "RETRY" }, 500);
  }
  // Keep the event id with the others (the database answers 'ignored' for this kind); a failure here loses nothing.
  background(Promise.resolve(admin.rpc("plan_b_webhook_apply", {
    p_provider: "razorpay_route", p_event_id: event.id, p_kind: event.kind, p_raw: event.raw,
  })).then(({ error }) => error ? logServer("warn", "money-webhook", "payout event id not kept", { error: error.message }) : undefined));
  if (!ok) await captureServerError(new Error(`RazorpayX reported ${event.raw}`), { fn: "money-webhook", step: "payout_failed" });
  await logServer("info", "money-webhook", "payout", { event: event.raw, result: String(rec.data ?? "") });
  return json({ ok: true, result: String(rec.data ?? "") });
}

/** The provider a hold was paid with, for its late refund: Route's refund also reverses the transfer. */
async function providerForHold(admin: SupabaseClient, keys: RazorpayConfig, holdId: string): Promise<MoneyProvider> {
  const { data } = await admin.from("task_holds").select("provider").eq("id", holdId).maybeSingle();
  return data?.provider === "razorpay_route" ? razorpayRouteProvider(keys) : taskdropAccountProvider(keys);
}

/** Everything that may run after Razorpay has its answer: log lines, alerts to Sentry, a late refund. */
async function afterAnswer(
  admin: SupabaseClient,
  keys: RazorpayConfig,
  kind: string,
  result: string,
  holdId: string | null,
): Promise<void> {
  try {
    if (result === "amount_mismatch") {
      await logServer("error", "money-webhook", "paid amount differs from what we hold, kept for staff", { event: kind });
      await captureSecurityEvent("amount_mismatch", "money-webhook", holdId ?? undefined);
    }
    if (result === "alerted") {
      await captureServerError(new Error(`Razorpay reported ${kind}`), { fn: "money-webhook", step: "move_failed", ...(holdId ? { record: holdId } : {}) });
    }
    if (result === "refund" && holdId) {
      // Paid for a hire that had ended: send it straight back. money-moves retries this if it does not finish.
      await providerForHold(admin, keys, holdId)
        .then((provider) => runMoves(admin, provider, holdId))
        .catch((e) => captureServerError(e, { fn: "money-webhook", step: "late_refund", ...(holdId ? { record: holdId } : {}) }));
    }
    await logServer("info", "money-webhook", "message", { event: kind, result });
  } catch (e) {
    await captureServerError(e, { fn: "money-webhook", step: "after_answer" });
  }
}
