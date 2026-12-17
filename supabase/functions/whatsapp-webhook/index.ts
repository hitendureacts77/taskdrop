import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2.116.0";
import { readBody } from "../_shared/body.ts";
import { CALLER_GONE_LOG, CALLER_GONE_STATUS } from "../_shared/callerGone.ts";
import { background, captureSecurityEvent, captureServerError, guarded, logServer } from "../_shared/monitoring.ts";
import { outsideCall } from "../_shared/timeouts.ts";
import { phoneCounterKey } from "../_shared/sendCaps.ts";
import {
  WA_BLOCKED_REPLY,
  WA_CLASH_REPLY,
  WA_CLASH_USED_REPLY,
  WA_EXPIRED_REPLY,
  WA_NO_TITLE,
  WA_SIGNED_IN_REPLY,
  WA_YES_TITLE,
  buttonId,
  buttonReplies,
  checkSignature,
  confirmText,
  parseButtonId,
  parseRef,
  phoneFromWa,
  safeEqual,
  textMessages,
  type WaButton,
  type WaText,
} from "../_shared/whatsapp.ts";

/**
 * Meta's webhook for WhatsApp sign-in (plan S.6, docs/design/whatsapp-signin/DESIGN.md).
 *
 * The person sends "Sign me in to TaskDrop: TD-XXXXXXXX" from their own WhatsApp; Meta posts it here with the
 * sender's number. A matching waiting sign-in (public.whatsapp_signins, migrations 281 and 283) becomes 'confirming'
 * with that number, and the sender gets "Is this you?" with two buttons. Only the "Yes, it's me" tap, from the same
 * number, makes it 'verified'; then phone-auth's wa_status hands the waiting app its session. "No, block it" makes it
 * 'refused'. A code sent by a second, different number is refused too. This stops the "send this code for me" scam
 * and a code read off someone else's screen.
 *
 * Public (verify_jwt = false): Meta has no Supabase session. What makes it safe is the X-Hub-Signature-256 check on
 * the exact bytes, before anything is read or written. Every message is safe to repeat: the update only moves a
 * waiting or confirming row, and a redelivered message or tap (same Meta message id) gets no second reply.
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

/** Send one WhatsApp text through the Cloud API. */
function reply(to: string, body: string): Promise<void> {
  return send(to, { type: "text", text: { body } });
}

/** The "Is this you?" question with its Yes / No buttons. Free: it answers a message the person just sent. */
function askConfirm(to: string, ref: string, device: string, startedAt: Date): Promise<void> {
  return send(to, {
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: confirmText(device, startedAt) },
      action: {
        buttons: [
          { type: "reply", reply: { id: buttonId("yes", ref), title: WA_YES_TITLE } },
          { type: "reply", reply: { id: buttonId("no", ref), title: WA_NO_TITLE } },
        ],
      },
    },
  });
}

/** One Cloud API message. Errors are logged without the number or the content. */
async function send(to: string, message: Record<string, unknown>): Promise<void> {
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
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, ...message }),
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

/** Meta's message ids ("wamid." + base64-ish text). Anything else is never put in a filter. */
const MESSAGE_ID = /^[A-Za-z0-9._=+\/-]{1,200}$/;

/** Was this Meta message (a code or a tap) already handled? Then a redelivery does nothing more. null = unknown. */
async function alreadySeen(admin: Admin, messageId: string): Promise<boolean | null> {
  const [a, b] = await Promise.all([
    admin.from("whatsapp_signins").select("id").eq("wa_message_id", messageId).limit(1),
    admin.from("whatsapp_signins").select("id").eq("confirm_message_id", messageId).limit(1),
  ]);
  const error = a.error ?? b.error;
  if (error) {
    await logServer("error", FN, "could not check for a redelivery", { error: error.message });
    return null;
  }
  return (a.data?.length ?? 0) > 0 || (b.data?.length ?? 0) > 0;
}

type SigninRow = { id: string; status: string; phone: string | null; device: string | null; created_at: string; expires_at: string };

/** One text message: match its ref to a waiting sign-in and ask the sender "Is this you?". */
async function handle(admin: Admin, msg: WaText): Promise<void> {
  const phone = phoneFromWa(msg.from);
  if (!phone) return; // not an Indian mobile number: ignored, no reply
  const ref = parseRef(msg.body);
  if (!ref) return; // no TD- code: not a sign-in message, no reply
  if (!MESSAGE_ID.test(msg.id)) return;

  const { data: matched, error } = await admin
    .from("whatsapp_signins")
    .update({ status: "confirming", phone, wa_message_id: msg.id })
    .eq("ref", ref)
    .eq("status", "waiting")
    .gt("expires_at", new Date().toISOString())
    .select("id, device, created_at");
  if (error) {
    await logServer("error", FN, "could not mark a sign-in confirming", { error: error.message });
    await captureServerError(new Error(error.message), { fn: FN, step: "confirming" });
    return;
  }

  if (Array.isArray(matched) && matched.length > 0) {
    const row = matched[0] as { device: string | null; created_at: string };
    await logServer("info", FN, "sign-in code received, asking to confirm");
    // Counted, but always sent: nobody can sign in without it.
    await replyAllowed(admin, phone);
    await askConfirm(msg.from, ref, row.device ?? "", new Date(row.created_at));
    return;
  }

  // Not matched. A redelivery of a message that already matched does nothing more.
  if ((await alreadySeen(admin, msg.id)) !== false) return;

  // The code exists in another state: who sent it first decides what happens.
  const { data: existing, error: readErr } = await admin
    .from("whatsapp_signins")
    .select("id, status, phone, device, created_at, expires_at")
    .eq("ref", ref)
    .maybeSingle();
  if (readErr) {
    await logServer("error", FN, "could not read a sign-in", { error: readErr.message });
    return;
  }
  const row = existing as SigninRow | null;
  const otherNumber = Boolean(row?.phone) && row?.phone !== phone;

  if (row && otherNumber && (row.status === "confirming" || row.status === "verified")) {
    // Two different numbers sent one code: someone read it off another person's screen. Nobody gets in.
    const { error: refuseErr } = await admin
      .from("whatsapp_signins")
      .update({ status: "refused" })
      .eq("id", row.id)
      .in("status", ["confirming", "verified"]);
    if (refuseErr) await logServer("error", FN, "could not block a clashing sign-in", { error: refuseErr.message });
    await logServer("warn", FN, "one sign-in code sent from two numbers, blocked");
    await captureSecurityEvent("refused_login", FN);
    if (await replyAllowed(admin, phone)) await reply(msg.from, WA_CLASH_REPLY);
    return;
  }
  if (row && otherNumber && row.status === "used") {
    await logServer("warn", FN, "a used sign-in code sent from a second number");
    await captureSecurityEvent("refused_login", FN);
    if (await replyAllowed(admin, phone)) await reply(msg.from, WA_CLASH_USED_REPLY);
    return;
  }
  if (row && row.phone === phone && row.status === "confirming" && new Date(row.expires_at).getTime() > Date.now()) {
    // The same person sent it again before answering: ask again.
    if (await replyAllowed(admin, phone)) await askConfirm(msg.from, ref, row.device ?? "", new Date(row.created_at));
    return;
  }

  if (!(await replyAllowed(admin, phone))) {
    await logServer("warn", FN, "reply cap reached, expired reply skipped");
    return;
  }
  await reply(msg.from, WA_EXPIRED_REPLY);
}

/** One tap on "Yes, it's me" or "No, block it". Only the number that sent the code can answer for it. */
async function handleButton(admin: Admin, tap: WaButton): Promise<void> {
  const phone = phoneFromWa(tap.from);
  if (!phone) return;
  const parsed = parseButtonId(tap.buttonId);
  if (!parsed) return; // not one of our buttons
  if (!MESSAGE_ID.test(tap.id)) return;

  const nowIso = new Date().toISOString();
  const yes = parsed.answer === "yes";
  const { data: matched, error } = await admin
    .from("whatsapp_signins")
    .update(yes ? { status: "verified", verified_at: nowIso, confirm_message_id: tap.id } : { status: "refused", confirm_message_id: tap.id })
    .eq("ref", parsed.ref)
    .eq("status", "confirming")
    .eq("phone", phone)
    .gt("expires_at", nowIso)
    .select("id");
  if (error) {
    await logServer("error", FN, "could not record a sign-in answer", { error: error.message });
    await captureServerError(new Error(error.message), { fn: FN, step: "answer" });
    return;
  }

  if (Array.isArray(matched) && matched.length > 0) {
    await replyAllowed(admin, phone);
    if (yes) {
      await logServer("info", FN, "sign-in confirmed");
      await reply(tap.from, WA_SIGNED_IN_REPLY);
    } else {
      await logServer("warn", FN, "sign-in blocked by the number's owner");
      await captureSecurityEvent("refused_login", FN);
      await reply(tap.from, WA_BLOCKED_REPLY);
    }
    return;
  }

  // A redelivered tap does nothing; a tap on an old question hears that it expired.
  if ((await alreadySeen(admin, tap.id)) !== false) return;
  if (!(await replyAllowed(admin, phone))) return;
  await reply(tap.from, WA_EXPIRED_REPLY);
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
  // Meta sends up to 3 MB in one call.
  const read = await readBody(req, 3 * 1024 * 1024);
  if (!read.ok) {
    if (read.reason === "too_large") return text("The request is too large", 413);
    // Meta hung up mid-request; it sends the message again.
    background(logServer("info", FN, CALLER_GONE_LOG));
    return text("The request did not arrive in full", CALLER_GONE_STATUS);
  }
  // The same bytes again: JSON is UTF-8, and a body that is not fails the signature check.
  const raw = new TextEncoder().encode(read.text);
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
  const taps = buttonReplies(payload);
  if (messages.length > 0 || taps.length > 0) {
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
      for (const tap of taps) {
        try {
          await handleButton(admin, tap);
        } catch (e) {
          await captureServerError(e instanceof Error ? e : new Error(String(e)), { fn: FN, step: "button" });
        }
      }
    })());
  }
  return text("ok");
}));
