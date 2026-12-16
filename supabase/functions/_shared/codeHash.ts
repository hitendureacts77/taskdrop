/**
 * Sign-in codes are kept as a keyed hash, never as the six digits (hole H48).
 *
 * auth_codes.code held the code itself for its 10 minutes, so anyone who could read that table (a leaked backup, a
 * stray log of a row) could sign in as anybody who had just asked for a code. Now the column holds
 * "h1:" + HMAC-SHA256(server key, purpose + phone + code):
 * - keyed, because six digits have only a million values and a plain hash would be reversed in a second;
 * - with the phone number in it, so one row's value says nothing about another's and cannot be moved to it.
 *
 * The column, the table and consume_auth_attempt are unchanged: the database never compared the code itself.
 *
 * No Deno imports on purpose, so the tests run from Node.
 */

const PREFIX = "h1:";

/** What to write in auth_codes.code for `code`, sent to `phone`. */
export async function hashCode(phone: string, code: string, serverKey: string): Promise<string> {
  if (!serverKey) throw new Error("no server key to hash the code with");
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(serverKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(`sign-in-code:${phone}:${code}`));
  return PREFIX + Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Whether the `code` a person typed is the one behind `stored`. A row written before this change holds the digits
 * themselves; it is still accepted, so a code sent just before a deploy works (it expires within 10 minutes).
 */
export async function codeMatches(stored: string, phone: string, code: string, serverKey: string): Promise<boolean> {
  if (!/^[0-9]{6}$/.test(code)) return false;
  return sameText(stored, stored.startsWith(PREFIX) ? await hashCode(phone, code, serverKey) : code);
}

/** Compares without stopping at the first difference, so the time taken says nothing about how much matched. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
