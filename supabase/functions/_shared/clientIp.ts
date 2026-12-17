/**
 * The caller's network address, and the keyed hash a limiter stores in place of it (security gap A, 9 Dec 2026).
 *
 * One rule for every function that limits by address (`api` for signed-in people and guests, phone-auth and
 * password-auth):
 *   * `cf-connecting-ip` first. Supabase's edge is behind Cloudflare, which sets it from the connection and refuses a
 *     request that tries to supply it, so a caller cannot choose it (checked against this project, audit F-08).
 *   * then the first entry of `x-forwarded-for`, which the platform rewrites, as a fallback only.
 *   * never `true-client-ip`, `x-real-ip` or `forwarded`: those pass straight through from the caller.
 *
 * The app talks to `<project>.supabase.co/functions/v1/api` directly (supabase.functions.invoke); there is no
 * taskdrop.in proxy in front of `api`, so the address is the person's own (or their carrier's NAT address), never a
 * proxy's.
 *
 * No imports and no Deno globals, so Node runs the tests (clientIp.test.ts).
 */

/** The caller's address as the platform reports it, or "" when it reports none. */
export function clientAddress(headers: Headers): string {
  return (headers.get("cf-connecting-ip") ?? "").trim() || (headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
}

/**
 * What one address budget stands for. An IPv4 address as it is. An IPv6 address by its /64 (one home or phone line is
 * handed a whole /64, so counting each address alone would give one person billions of budgets); an IPv4 address
 * written the IPv6 way (::ffff:1.2.3.4) as the IPv4 address. Anything unreadable stays as sent.
 */
export function addressScope(ip: string): string {
  const s = ip.trim().toLowerCase().replace(/%.*$/, "");
  const v4 = ipv4Of(s);
  if (v4 !== null) return v4;
  const groups = ipv6Groups(s);
  if (!groups) return s;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/**
 * What one network budget stands for: an IPv6 address by its /48 (a site or a home is handed a /48, 65,536 /64 blocks
 * each with its own address budget), an IPv4 address by its /24. Unreadable stays as sent.
 */
export function networkScope(ip: string): string {
  const s = ip.trim().toLowerCase().replace(/%.*$/, "");
  const v4 = ipv4Of(s);
  if (v4 !== null) {
    const o = v4.split(".");
    return o.length === 4 && o.every((x) => /^\d{1,3}$/.test(x)) ? `${o.slice(0, 3).map((x) => String(Number(x))).join(".")}.0/24` : v4;
  }
  const groups = ipv6Groups(s);
  if (!groups) return s;
  return groups.slice(0, 3).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/48";
}

/**
 * A limiter key for `text` (a label plus an address scope), shaped like the uuid the counter table wants. With a
 * `secret` it is an HMAC-SHA256, so the stored key cannot be turned back into the address by trying all 4 billion
 * IPv4 addresses; without one it is a plain SHA-256 (the guest limiter's key before 9 Dec, kept for that case only).
 * Never all zeros (the shared guest row's key) in practice.
 */
export async function hashedKey(text: string, secret?: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  let digest: ArrayBuffer;
  if (secret) {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    digest = await crypto.subtle.sign("HMAC", key, data);
  } else {
    digest = await crypto.subtle.digest("SHA-256", data);
  }
  const hex = [...new Uint8Array(digest).slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * The per-address key for a signed-in caller's requests (IPv6 by /64), keyed with `secret`. Null when the platform
 * reported no address: then only the per-person limit applies, because one shared "unknown" budget would let one
 * caller stop everyone whose address is missing.
 */
export async function signedInAddressKey(ip: string, secret: string): Promise<string | null> {
  const scope = addressScope(ip);
  return scope ? hashedKey(`user-ip|${scope}`, secret) : null;
}

/**
 * The key a sign-in limiter stores for the caller's address (phone-auth: `auth-send` for the code budget, `wa-start`
 * for WhatsApp starts; migration 373). IPv6 by /64, keyed with `secret`, so the table never holds the address. No
 * address reported: one shared `unknown` budget, as phone-auth always had (sign-in has no per-person limit to fall
 * back on before the person is known).
 */
export async function signInAddressKey(label: string, ip: string, secret: string): Promise<string> {
  return hashedKey(`${label}|${addressScope(ip) || "unknown"}`, secret);
}

/**
 * The key password-auth stores for the caller's address in password_attempts (migrations 373, 412): what one address
 * budget stands for (IPv6 by /64, like every other limit), keyed with `secret`. An IPv4 address keeps the key it had.
 * Null when there is no address (the gate then counts by username only).
 */
export async function passwordAddressKey(label: string, ip: string | null, secret: string): Promise<string | null> {
  const s = addressScope(ip ?? "");
  return s ? hashedKey(`${label}|${s}`, secret) : null;
}

/** A plain IPv4 address, or one written the IPv6 way (::ffff:1.2.3.4), as the IPv4 address; null for anything else. */
function ipv4Of(s: string): string | null {
  if (!s.includes(":")) return s;
  const mapped = s.match(/^(?:::|(?:0{1,4}:){5})ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  return mapped ? mapped[1] : null;
}

/** The eight groups of an IPv6 address (each 1-4 hex digits), or null when it cannot be read. */
function ipv6Groups(s: string): string[] | null {
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  // A trailing dotted IPv4 part counts as two groups.
  if (tail.length && tail[tail.length - 1].includes(".")) tail.splice(tail.length - 1, 1, "0", "0");
  if (head.length && head[head.length - 1].includes(".")) head.splice(head.length - 1, 1, "0", "0");
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...head, ...Array(missing).fill("0"), ...tail];
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups;
}
