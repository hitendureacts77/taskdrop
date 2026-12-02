import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2.116.0";
import { background, captureSecurityEvent, captureServerError, guarded, logServer } from "../_shared/monitoring.ts";
import { outsideCall } from "../_shared/timeouts.ts";
import { phoneCounterKey } from "../_shared/sendCaps.ts";
import {
  WA_EXPIRED_REPLY,
  WA_SIGNED_IN_REPLY,
  checkSignature,
  parseRef,
  phoneFromWa,
  safeEqual,
  textMessages,
  type WaText,
} from "../_shared/whatsapp.ts";

/**
 * Meta's webhook for WhatsApp sign-in (plan S.6, docs/design/whatsapp-signin/DESIGN.md).
 *
 * The person sends "Sign me in to TaskDrop: TD-XXXXXXXX" from their own WhatsApp; Meta posts it here with the
 * sender's number. A matching waiting sign-in (public.whatsapp_signins, migration 281) is marked verified with that
 * number, and phone-auth's wa_status hands the waiting app its session.
 *
 * Public (verify_jwt = false): Meta has no Supabase session. What makes it safe is the X-Hub-Signature-256 check on
 * the exact bytes, before anything is read or written. Every message is safe to repeat: the update only moves a
 * waiting row, and a redelivered message (same wa_message_id) gets no second reply.
 *
 *   GET   Meta's subscribe check: hub.verify_token must equal WHATSAPP_VERIFY_TOKEN; answers hub.challenge.
 *   POST  a delivery: signature checked, then 200 at once (Meta retries anything else) and the work in background().
 *
 * Never logs the sender's number or the message text.
 *
 * Secrets: WHATSAPP_APP_SECRET (signature), WHATSAPP_VERIFY_TOKEN (subscribe), WHATSAPP_TOKEN and
 * WHATSAPP_PHONE_NUMBER_ID (replies). Meta's callback: https://<project>.supabase.co/functions/v1/whatsapp-webhook
 */

const FN = "whatsapp-webhook";
const GRAPH_VERSION = "v23.0";
/** Replies per sender per hour. Past it the "expired" reply is skipped; the "signed in" one always goes (it carries the warning). */
const REPLIES_PER_SENDER_PER_HOUR = 5;

const text = (body: string, status = 200) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

type Admin = SupabaseClient;

/** Send one WhatsApp text through the Cloud API. Errors are logged without the number or the text. */
async function reply(to: string, body: string): Promise<void> {
  const token = Deno.env.get("WHATSAPP_TOKEN") ?? "";
  const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") ?? "";
  if (!token || !phoneNumberId) {
    await logServer("error", FN, "WhatsApp reply secrets are not configured");
    return;
  }
  try {
    const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { body } }),
      signal: outsideCall(),
    });
    if (!res.ok) {
      // Meta's error code only; its message can quote the recipient.
      const err = (await res.json().catch(() => ({}))) as { error?: { code?: number } };
      await logServer("error", FN, "WhatsApp reply refused", { status: res.status, code: err?.error?.code ?? null });
    }
  } catch (e) {
    await logServer("error", FN, "WhatsApp reply failed", { error: e instanceof Error ? e.name : "unknown" });
  }
}

/**
 * May this sender get another reply this hour? Counted in the database (auth_send_log through hit_auth_send_ip, as
 * phone-auth counts per device), keyed by a one-way hash of the number, so it holds across server copies. A counter
 * that cannot be reached says no.
 */
async function replyAllowed(admin: Admin, phone: string): Promise<boolean> {
  const key = await phoneCounterKey(phone, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data, error } = await admin.rpc("hit_auth_send_ip", {
    p_ip: `wa-reply:${key}`,
    p_max: REPLIES_PER_SENDER_PER_HOUR,
    p_window_min: 60,
  });
  if (error) await logServer("error", FN, "reply budget unavailable", { error: error.message });
  return !error && data === true;
}

/** One text message: match its ref to a waiting sign-in and reply. */
async function handle(admin: Admin, msg: WaText): Promise<void> {
  const phone = phoneFromWa(msg.from);
  if (!phone) return; // not an Indian mobile number: ignored, no reply
  const ref = parseRef(msg.body);
  if (!ref) return; // no TD- code: not a sign-in message, no reply

  const { data: matched, error } = await admin
    .from("whatsapp_signins")
    .update({ status: "verified", phone, wa_message_id: msg.id, verified_at: new Date().toISOString() })
    .eq("ref", ref)
    .eq("status", "waiting")
    .gt("expires_at", new Date().toISOString())
    .select("id");
  if (error) {
    await logServer("error", FN, "could not mark a sign-in verified", { error: error.message });
    await captureServerError(new Error(error.message), { fn: FN, step: "verify" });
    return;
  }

  if (Array.isArray(matched) && matched.length > 0) {
    await logServer("info", FN, "sign-in verified");
    // Counted, but always sent: it is the line that tells a tricked person what happened.
    await replyAllowed(admin, phone);
    await reply(msg.from, WA_SIGNED_IN_REPLY);
    return;
  }

  // Not matched. A redelivery of a message that already matched does nothing more.
  const { data: seen, error: seenErr } = await admin
    .from("whatsapp_signins")
    .select("id")
    .eq("wa_message_id", msg.id)
    .limit(1);
  if (seenErr) {
    await logServer("error", FN, "could not check for a redelivery", { error: seenErr.message });
    return;
  }
  if (Array.isArray(seen) && seen.length > 0) return;

  if (!(await replyAllowed(admin, phone))) {
    await logServer("warn", FN, "reply cap reached, expired reply skipped");
    return;
  }
  await reply(msg.from, WA_EXPIRED_REPLY);
}

Deno.serve(guarded(FN, async (req: Request) => {
  // ---- Meta's subscribe check ----
  if (req.method === "GET") {
    const url = new URL(req.url);
    const verifyToken = Deno.env.get("WHATSAPP_VERIFY_TOKEN") ?? "";
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token") ?? "";
    const challenge = url.searchParams.get("hub.challenge") ?? "";
    if (verifyToken && mode === "subscribe" && safeEqual(token, verifyToken)) return text(challenge);
    await logServer("warn", FN, "refused a subscribe check");
    return text("Forbidden", 403);
  }

  if (req.method !== "POST") return text("POST only", 405);

  const appSecret = Deno.env.get("WHATSAPP_APP_SECRET") ?? "";
  if (!appSecret) {
    await logServer("error", FN, "WHATSAPP_APP_SECRET is not configured");
    return text("Webhook is not configured", 503);
  }

  // The signature is over the exact bytes, so read them before anything parses them.
  const raw = new Uint8Array(await req.arrayBuffer());
  if (!(await checkSignature(raw, req.headers.get("x-hub-signature-256"), appSecret))) {
    await logServer("warn", FN, "bad signature", { signed: Boolean(req.headers.get("x-hub-signature-256")) });
    await captureSecurityEvent("bad_signature", FN);
    return text("Bad signature", 401);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    // Signed but not JSON: nothing to do, and a retry would be no better.
    await logServer("warn", FN, "signed body was not JSON");
    return text("ok");
  }

  const messages = textMessages(payload);
  if (messages.length > 0) {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });
    // Answer Meta at once; the matching and replies run after the response.
    background((async () => {
      for (const msg of messages) {
        try {
          await handle(admin, msg);
        } catch (e) {
          await captureServerError(e instanceof Error ? e : new Error(String(e)), { fn: FN, step: "handle" });
        }
      }
    })());
  }
  return text("ok");
}));
