import { isIndianMobile } from "./indianMobile.ts";

/**
 * WhatsApp sign-in where the person sends the message (plan S.6, docs/design/whatsapp-signin/DESIGN.md).
 *
 * The pieces phone-auth (wa_start, wa_status, wa_finish) and whatsapp-webhook share: the sign-in ref, the poll secret
 * and its hash, the message text and wa.me link, reading the ref back out of a message, Meta's signature check, and
 * turning the sender's WhatsApp id into the 10-digit number the rest of sign-in uses.
 *
 * Pure functions only (Web Crypto, no Deno APIs), so `npm test` runs the tests in Node.
 */

/** Ref letters: no 0/O, 1/I/L, so a ref read off a screen cannot be mistyped. 31 letters, 8 of them = about 40 bits. */
export const REF_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const REF_LENGTH = 8;
/** How long a started sign-in waits for the message. */
export const WA_TTL_MIN = 10;
/** How long after the message a new number may finish making its account (the birth-date step). */
export const WA_FINISH_MIN = 15;

/**
 * The webhook's replies. Nobody is signed in by the first message alone: TaskDrop answers with confirmText and two
 * buttons, and only "Yes, it's me" finishes the sign-in. That step is what stops the "send this code for me" scam
 * (someone starts a sign-in on their own phone and talks the owner of a number into sending their code).
 */
export const WA_SIGNED_IN_REPLY = "You're signed in to TaskDrop. Go back to the app.";
export const WA_EXPIRED_REPLY =
  "That sign-in code has expired. Go back to TaskDrop and tap Continue with WhatsApp again.";
export const WA_BLOCKED_REPLY =
  "Blocked. Nobody was signed in.\n\nIf someone asked you to send that code, they were trying to get into your TaskDrop account. Never send TaskDrop codes for anyone else.";
/** A second, different number sent a code another number had already sent: nobody gets in. */
export const WA_CLASH_REPLY =
  "That code was already sent from another WhatsApp number, so it has been blocked and nobody was signed in. Go back to TaskDrop and start again.";
/** A second, different number sent a code another number had already finished with. */
export const WA_CLASH_USED_REPLY =
  "That code was already used from another WhatsApp number. If TaskDrop now shows an account that isn't yours, sign out and start again.";

/** The two buttons under confirmText. Ids carry the ref; titles are at most 20 characters (Cloud API limit). */
export const WA_YES_TITLE = "Yes, it's me";
export const WA_NO_TITLE = "No, block it";

/** The confirmation question sent back to the number that sent the code. */
export function confirmText(device: string, startedAt: Date): string {
  const time = startedAt.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
  return `Someone is signing in to TaskDrop with this WhatsApp number on ${device || "a new device"}, started at ${time}.\n\n` +
    "Is this you, on your own phone or computer, right now?\n\n" +
    "TaskDrop will never ask you to send a code or tap Yes for someone else. If anyone asked you to, tap No.";
}

/** "yes:REF" / "no:REF" for the two buttons. */
export function buttonId(answer: "yes" | "no", ref: string): string {
  return `${answer}:${ref}`;
}

/** A button id back from WhatsApp, or null when it is not one of ours. */
export function parseButtonId(id: unknown): { answer: "yes" | "no"; ref: string } | null {
  const m = /^(yes|no):([A-Za-z0-9]{8})$/.exec(String(id ?? ""));
  if (!m) return null;
  const ref = cleanRef(m[2]);
  return ref ? { answer: m[1] as "yes" | "no", ref } : null;
}

/**
 * A short, plain name for the device that started a sign-in, from its User-Agent ("Chrome on Windows", "the TaskDrop
 * app on Android"). Shown in the confirmation so the person can tell their own sign-in from someone else's. The
 * starter controls this header, so it is a hint, never a check; the Yes tap is the check.
 */
export function deviceLabel(userAgent: unknown): string {
  const ua = String(userAgent ?? "").slice(0, 400);
  if (!ua) return "a new device";
  const os = /Android/i.test(ua) ? "Android"
    : /iPhone|iPad|iPod|iOS/i.test(ua) ? "iPhone"
    : /Windows/i.test(ua) ? "Windows"
    : /CrOS/i.test(ua) ? "ChromeOS"
    : /Mac OS X|Macintosh/i.test(ua) ? "Mac"
    : /Linux/i.test(ua) ? "Linux"
    : "";
  if (!/Mozilla\//i.test(ua)) {
    // React Native's fetch: okhttp on Android, CFNetwork/Darwin on iPhone.
    if (/okhttp|Dalvik/i.test(ua)) return "the TaskDrop app on Android";
    if (/CFNetwork|Darwin/i.test(ua)) return "the TaskDrop app on iPhone";
    return "a new device";
  }
  const browser = /Edg\//.test(ua) ? "Edge"
    : /OPR\/|Opera/.test(ua) ? "Opera"
    : /SamsungBrowser/.test(ua) ? "Samsung Internet"
    : /Firefox\/|FxiOS/.test(ua) ? "Firefox"
    : /Chrome\/|CriOS/.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari"
    : "a browser";
  return os ? `${browser} on ${os}` : browser;
}

const enc = new TextEncoder();

const hex = (bytes: ArrayBuffer | Uint8Array): string =>
  Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

/** A new ref from the CSPRNG. Rejection sampling keeps every letter equally likely (256 is not a multiple of 31). */
export function makeRef(): string {
  const limit = 256 - (256 % REF_ALPHABET.length);
  let out = "";
  while (out.length < REF_LENGTH) {
    const buf = new Uint8Array(16);
    crypto.getRandomValues(buf);
    for (const b of buf) {
      if (b < limit && out.length < REF_LENGTH) out += REF_ALPHABET[b % REF_ALPHABET.length];
    }
  }
  return out;
}

/** Is this a ref we could have made? Upper-cases first; anything else is refused before a database read. */
export function cleanRef(value: unknown): string | null {
  const ref = String(value ?? "").trim().toUpperCase();
  return ref.length === REF_LENGTH && [...ref].every((c) => REF_ALPHABET.includes(c)) ? ref : null;
}

/** The poll secret: 32 random bytes, base64url. It stays on the device that started; the table keeps only its hash. */
export function makeSecret(): string {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  let bin = "";
  for (const b of buf) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A secret the device could be holding: base64url, 43 characters for 32 bytes. Bounded so a huge body is not hashed. */
export function cleanSecret(value: unknown): string | null {
  const s = typeof value === "string" ? value : "";
  return /^[A-Za-z0-9_-]{43}$/.test(s) ? s : null;
}

/** SHA-256 of a string, as lower-case hex. */
export async function sha256Hex(value: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(value)));
}

/** Constant-time comparison, so response time does not reveal how many leading characters matched. */
export function safeEqual(a: string, b: string): boolean {
  const ea = enc.encode(a);
  const eb = enc.encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

/** The message typed for the person in WhatsApp. */
export function signInText(ref: string): string {
  return `Sign me in to TaskDrop: TD-${ref}`;
}

/** The wa.me link that opens TaskDrop's chat with the message typed. `number` is digits only, with the 91. */
export function waLink(number: string, text: string): string {
  return `https://wa.me/${String(number).replace(/[^0-9]/g, "")}?text=${encodeURIComponent(text)}`;
}

/** The ref in a message body ("TD-7K3QX9MA", any case, anywhere in the text), upper-cased; null when there is none. */
export function parseRef(body: unknown): string | null {
  const m = /(?:^|[^A-Z0-9])TD-([A-Z0-9]{8})(?![A-Z0-9])/i.exec(String(body ?? ""));
  return m ? m[1].toUpperCase() : null;
}

/**
 * Meta's X-Hub-Signature-256 header: "sha256=" + hex HMAC-SHA256 of the exact request bytes, keyed with the app
 * secret. Compared in constant time. A missing header, a missing secret or another shape is a refusal.
 */
export async function checkSignature(raw: Uint8Array | string, header: string | null, appSecret: string): Promise<boolean> {
  if (!appSecret || !header) return false;
  const m = /^sha256=([0-9a-fA-F]{64})$/.exec(header.trim());
  if (!m) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  // A copy, so the bytes are a plain ArrayBuffer view whatever buffer the caller's array sits on.
  const bytes = typeof raw === "string" ? enc.encode(raw) : new Uint8Array(raw);
  const mac = hex(await crypto.subtle.sign("HMAC", key, bytes));
  return safeEqual(mac, m[1].toLowerCase());
}

/**
 * The sender's WhatsApp id ("919876543210") as the 10-digit number sign-in uses, or null. Only an Indian mobile
 * number counts: 91 and 10 digits that isIndianMobile accepts. TEST_PHONES does not apply here (DESIGN.md).
 */
export function phoneFromWa(from: unknown): string | null {
  const m = /^91([0-9]{10})$/.exec(String(from ?? ""));
  return m && isIndianMobile(m[1]) ? m[1] : null;
}

/** One text message out of a webhook delivery. */
export type WaText = { id: string; from: string; body: string };
/** One tap on a reply button out of a webhook delivery (type "interactive", button_reply). */
export type WaButton = { id: string; from: string; buttonId: string };

/** Every text message in a WhatsApp Cloud API webhook body (entry[].changes[].value.messages[], type "text"). */
export function textMessages(payload: unknown): WaText[] {
  const out: WaText[] = [];
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const obj = (v: unknown): Record<string, unknown> =>
    v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  for (const entry of list(obj(payload).entry)) {
    for (const change of list(obj(entry).changes)) {
      for (const msg of list(obj(obj(change).value).messages)) {
        const m = obj(msg);
        const body = obj(m.text).body;
        if (m.type === "text" && typeof m.id === "string" && typeof m.from === "string" && typeof body === "string") {
          out.push({ id: m.id, from: m.from, body });
        }
      }
    }
  }
  return out;
}

/** Every reply-button tap in a WhatsApp Cloud API webhook body (messages[] of type "interactive" / "button_reply"). */
export function buttonReplies(payload: unknown): WaButton[] {
  const out: WaButton[] = [];
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const obj = (v: unknown): Record<string, unknown> =>
    v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  for (const entry of list(obj(payload).entry)) {
    for (const change of list(obj(entry).changes)) {
      for (const msg of list(obj(obj(change).value).messages)) {
        const m = obj(msg);
        const inter = obj(m.interactive);
        const buttonId = obj(inter.button_reply).id;
        if (m.type === "interactive" && inter.type === "button_reply" && typeof m.id === "string" &&
          typeof m.from === "string" && typeof buttonId === "string") {
          out.push({ id: m.id, from: m.from, buttonId });
        }
      }
    }
  }
  return out;
}
