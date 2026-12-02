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

/** The two replies the webhook sends. The first one's last line warns someone a scammer talked into sending a code. */
export const WA_SIGNED_IN_REPLY =
  "You're signed in to TaskDrop. Go back to the app.\n\nDidn't try to sign in? Don't send TaskDrop codes for anyone else.";
export const WA_EXPIRED_REPLY =
  "That sign-in code has expired. Go back to TaskDrop and tap Continue with WhatsApp again.";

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
