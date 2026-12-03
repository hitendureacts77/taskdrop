/**
 * The person id (`sub`) inside a Supabase access token, read without asking anyone (full app review F3).
 *
 * This does NOT check the signature: call it only in a function the gateway guards with verify_jwt = true, which
 * has already refused a forged or expired token, and still let the auth service's own answer decide (see
 * caller.ts). Null for anything that is not a token with a person in it (the public key has no `sub`).
 *
 * No Deno imports, so the unit tests run it under Node.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function subOf(jwt: string): string | null {
  const parts = jwt.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0)))) as { sub?: unknown };
    return typeof claims.sub === "string" && UUID.test(claims.sub) ? claims.sub : null;
  } catch {
    return null;
  }
}
