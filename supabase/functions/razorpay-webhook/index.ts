import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2.116.0";
import { readBody } from "../_shared/body.ts";
import { CALLER_GONE_LOG, CALLER_GONE_STATUS } from "../_shared/callerGone.ts";
import { background, guarded, captureSecurityEvent, captureServerError, logServer } from "../_shared/monitoring.ts";
import { paidAmountMatches } from "../_shared/paymentAmount.ts";
import { secret } from "../_shared/secrets.ts";

/**
 * Razorpay webhook receiver.
 *
 * Without this, a payment only settles if the payer comes back to the app and
 * taps "I've paid" — close the tab after paying and the money is taken while
 * the task stays unfunded. Razorpay calls this the moment it happens, so
 * settlement no longer depends on anyone's browser.
 *
 * This function is deliberately public (verify_jwt = false): Razorpay has no
 * Supabase session. What makes it safe is the signature — every request is
 * HMAC-SHA256'd with RAZORPAY_WEBHOOK_SECRET, and anything that does not match
 * is refused before a single row is touched.
 *
 * Needs RAZORPAY_WEBHOOK_SECRET set as a function secret. Point Razorpay at:
 *   https://<project>.supabase.co/functions/v1/razorpay-webhook
 * subscribed to payment_link.paid.
 *
 * Answering fast (full app review F13): the signature is checked before anything is read; the one write that
 * decides the answer is the payment row itself (if it fails we answer 500 and Razorpay sends the event again).
 * What follows from it (funding a task an old link was for, switching a promotion on) runs after the answer:
 * each is safe to repeat and is retried by a redelivered event (the "already paid" branch below), by the
 * razorpay function's sync, and reported by the nightly money check if nothing finishes it.
 */



const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** Constant-time compare, so a wrong signature can't be guessed byte by byte. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function signatureFor(raw: string, secretValue: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secretValue),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Switch on the campaign a paid promotion payment was for (migration 177). Idempotent in the database:
 * a payment that already runs its campaign is a no-op. Never fails the webhook; logged like the escrow calls.
 */
async function activatePromotion(admin: SupabaseClient, paymentId: string, step: string): Promise<void> {
  const { error } = await admin.rpc("activate_promotion_from_payment", { p_payment_id: paymentId });
  if (error) {
    await logServer("error", "razorpay-webhook", "paid but could not switch on the promotion", { payment_id: paymentId, error: error.message });
    await captureServerError(error, { fn: "razorpay-webhook", step });
  }
}

Deno.serve(guarded("razorpay-webhook", async (req: Request) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const SECRET = await secret("RAZORPAY_WEBHOOK_SECRET");
  if (!SECRET) {
    await logServer("error", "razorpay-webhook", "webhook secret is not configured");
    return json(
      {
        error:
          "Webhook is not configured. Set RAZORPAY_WEBHOOK_SECRET as an Edge Function secret, or store it in Vault.",
        configured: false,
      },
      503,
    );
  }

  // The signature is over the exact bytes Razorpay sent, so read the body as
  // text and parse it afterwards — re-serialising JSON would change it.
  const read = await readBody(req);
  if (!read.ok) {
    if (read.reason === "too_large") return json({ error: "The request is too large" }, 413);
    // Razorpay hung up mid-request; it sends the event again.
    background(logServer("info", "razorpay-webhook", CALLER_GONE_LOG));
    return json({ error: "The request did not arrive in full" }, CALLER_GONE_STATUS);
  }
  const raw = read.text;
  const sent = req.headers.get("x-razorpay-signature") ?? "";
  const expected = await signatureFor(raw, SECRET);
  if (!sent || !safeEqual(sent, expected)) {
    background(Promise.all([
      logServer("warn", "razorpay-webhook", "bad signature", { signed: Boolean(sent) }),
      captureSecurityEvent("bad_signature", "razorpay-webhook"),
    ]));
    return json({ error: "Bad signature" }, 401);
  }

  let event: {
    event?: string;
    payload?: {
      payment_link?: { entity?: { id?: string; status?: string; amount_paid?: number } };
      payment?: { entity?: { id?: string; amount?: number } };
    };
  };
  try {
    event = JSON.parse(raw);
  } catch {
    return json({ error: "Expected JSON" }, 400);
  }

  const link = event.payload?.payment_link?.entity;
  if (!link?.id) {
    // Not an event we act on. Acknowledge it, or Razorpay will keep retrying.
    return json({ ok: true, ignored: event.event ?? "unknown" });
  }

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  const { data: row, error } = await admin
    .from("payments")
    .select("*")
    .eq("provider_ref", link.id)
    .maybeSingle();
  if (error) {
    await logServer("error", "razorpay-webhook", "could not look up payment", { link_id: link.id, error: error.message });
    return json({ error: "Try again" }, 500);
  }
  if (!row) {
    background(logServer("warn", "razorpay-webhook", "payment link not in our records", { link_id: link.id, event: event.event ?? "unknown" }));
    return json({ ok: true, ignored: "unknown payment link" });
  }

  // Razorpay retries until it gets a 2xx, so the same event can arrive twice.
  // Settling an already-settled payment changes nothing. But a payment that is paid while its task is not funded is one the first attempt could not finish (a
  // database hiccup at the wrong second): nothing else retries it, so try again here (task 2.14, B16).
  // fund_task_from_payment does nothing if the task is already funded, so asking twice is safe.
  if (row.status === "paid") {
    background(finishPaid(admin, row, true));
    return json({ ok: true, alreadySettled: true });
  }

  const paid = link.status === "paid" || event.event === "payment_link.paid";
  const status = paid ? "paid" : link.status === "cancelled" ? "cancelled" : "created";

  // The refundable id travels on the payment entity, not the link entity.
  const payId = event.payload?.payment?.entity?.id ?? null;

  // Paid, but not the amount on record: hold it for a person to look at (H76, task 2.18). The row stays
  // unpaid, so nothing is funded; the payment id is kept so staff can refund it. Answer 200,
  // because Razorpay retrying the same message cannot change the figure.
  const reported = link.amount_paid ?? event.payload?.payment?.entity?.amount;
  if (paid && !paidAmountMatches(row.amount_minor, reported)) {
    if (payId) {
      const { error: keepErr } = await admin.from("payments").update({ provider_payment_id: payId }).eq("id", row.id);
      if (keepErr) return json({ error: "Try again" }, 500);
    }
    background(Promise.all([
      logServer("error", "razorpay-webhook", "paid amount differs from the record, held", { payment_id: row.id, purpose: row.purpose }),
      captureSecurityEvent("amount_mismatch", "razorpay-webhook", String(row.id)),
    ]));
    return json({ ok: true, held: "amount_mismatch" });
  }

  // The write that decides the answer; if it fails, Razorpay sends the event again. A row already paid is never
  // written back to created or cancelled by a later message (the steps after it are safe to repeat anyway).
  const { error: writeErr } = await admin
    .from("payments")
    .update({
      status,
      paid_at: paid ? new Date().toISOString() : null,
      ...(payId ? { provider_payment_id: payId } : {}),
    })
    .eq("id", row.id)
    .neq("status", "paid");
  if (writeErr) {
    await logServer("error", "razorpay-webhook", "could not record the payment", { payment_id: row.id, error: writeErr.message });
    return json({ error: "Try again" }, 500);
  }

  if (paid) background(finishPaid(admin, row, false));
  background(logServer("info", "razorpay-webhook", "payment link updated", { payment_id: row.id, purpose: row.purpose, status }));
  return json({ ok: true, status });
}));

type PaymentRow = { id: string; purpose: string; task_id: string | null };

/**
 * What a paid payment leads to, after Razorpay has its answer. Every step is safe to repeat in the database.
 * `retry`: the row was already paid when this event came, so only steps that did not finish are asked again.
 */
async function finishPaid(admin: SupabaseClient, row: PaymentRow, retry: boolean): Promise<void> {
  const suffix = retry ? " (retry)" : "";
  const step = (s: string) => (retry ? s + "_retry" : s);
  try {
    // A settled escrow payment is what makes a task startable. Doing it here rather than only in the app means
    // a poster who pays and closes the app still ends up with a funded task. fund_task_from_payment does
    // nothing if the task is already funded (task 2.14, B16).
    if (row.purpose === "escrow" && row.task_id) {
      const { data: t } = retry ? await admin.from("tasks").select("funded_at").eq("id", row.task_id).maybeSingle() : { data: null };
      if (!retry || (t && !t.funded_at)) {
        const { error: fundErr } = await admin.rpc("fund_task_from_payment", { p_payment_id: row.id });
        if (fundErr) {
          await logServer("error", "razorpay-webhook", "paid but could not fund task" + suffix, { payment_id: row.id, task_id: row.task_id, error: fundErr.message });
          await captureServerError(fundErr, { fn: "razorpay-webhook", step: step("fund_task") });
        }
      }
    }
    // Top-ups are closed (339), but an old top-up link has no expiry. Nothing is credited: staff send it back.
    if (row.purpose === "topup" && !retry) {
      await logServer("error", "razorpay-webhook", "a top-up was paid after top-ups closed: refund it", { payment_id: row.id });
      await captureServerError(new Error("a top-up was paid after top-ups closed: refund it"), { fn: "razorpay-webhook", step: "late_topup", record: String(row.id) });
    }
    // A paid promotion switches its campaign on (W1). Harmless if it already runs.
    if (row.purpose === "promotion") await activatePromotion(admin, row.id, step("activate_promotion"));
  } catch (e) {
    await captureServerError(e, { fn: "razorpay-webhook", step: step("finish_paid") });
  }
}
