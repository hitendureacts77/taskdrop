/**
 * What Supabase Auth is given in place of a person's password (migration 429).
 *
 * Auth answers password sign-ins on a public address of its own, where our count of wrong tries is not kept. So it
 * never holds the password a person types: it holds "Td1-" + HMAC-SHA256(the account's key, the password). Only the
 * server can make that code, and it does so after the try is counted (password-auth).
 *
 * The result is 47 characters: under bcrypt's 72 bytes, and it has every kind of character Auth may ask for.
 * No Deno imports on purpose, so the tests run from Node.
 */

const PREFIX = "Td1-";

/** app_metadata of an account whose stored password is a code. */
export const MOVED = { password_form: 1 } as const;

/** The code for `password` on the account whose key is `userKey` (64 hex characters, from password_door). */
export async function passwordCode(userKey: string, password: string): Promise<string> {
  if (!/^[0-9a-f]{64}$/.test(userKey)) throw new Error("no account key to make the password code with");
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(userKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(password)));
  return PREFIX + btoa(String.fromCharCode(...mac)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
