/**
 * Which websites may call the Edge Functions from a browser (task 2.6, hole H8).
 *
 * Before: every function answered `Access-Control-Allow-Origin: *`, so any website a signed-in person
 * visited could have called them with that person's token. Now the answer names the caller's own
 * origin only when it is on the list, and says nothing otherwise, so the browser refuses the call.
 *
 * The Android app and every server (Razorpay's webhooks, the admin panel's server actions) send no
 * `Origin` header and are not subject to CORS, so they are not affected.
 *
 * The list is the `ALLOWED_ORIGINS` secret (comma-separated, exact origins). When it is not set, the
 * default is the STAGING list below. Production sets it in Step 5 (5.9, 5.10) to its own web addresses
 * only (the addresses Vercel makes for the production projects), with no taskdrop.in, no localhost and
 * no staging address. taskdrop.in was staging's from 5 Nov to 23 Dec 2026, then production's (plan 5.10).
 */

/** Staging: the website's own addresses, the two addresses Vercel makes, and a dev server on this computer. */
export const STAGING_ORIGINS = [
  "https://staging.taskdrop.in", // staging's own name since the swap of 23 Dec 2026 (plan 5.10)
  // Until the swap is proven the old staging names stay too; they come out in the next change (docs/ADDRESS_SWAP.md).
  "https://taskdrop.in",
  "https://www.taskdrop.in",
  "https://taskdrop-five.vercel.app",
  "https://taskdrop-git-redesigned-20-hitenduteam.vercel.app",
  "https://taskdrop-staging.hitendureacts.workers.dev", // Cloudflare Worker taskdrop-staging (plan 5.12, decision 56)
];

/** `http://localhost:8081`, `http://127.0.0.1:8099`: any port, staging only. */
const LOCAL_DEV = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

export function parseOrigins(raw: string | undefined | null): string[] | null {
  const list = (raw ?? "").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
  return list.length ? list : null;
}

/** Whether a browser page at `origin` may call the functions. A missing Origin (an app or a server) is not a browser. */
export function originAllowed(origin: string | null, raw: string | undefined | null): boolean {
  if (!origin) return false;
  const configured = parseOrigins(raw);
  if (configured) return configured.includes(origin);
  return STAGING_ORIGINS.includes(origin) || LOCAL_DEV.test(origin);
}

/** The same response, with the CORS answer decided by who is asking. */
export function applyCors(req: Request, res: Response, raw: string | undefined | null): Response {
  const headers = new Headers(res.headers);
  headers.delete("Access-Control-Allow-Origin");
  const origin = req.headers.get("Origin");
  if (originAllowed(origin, raw)) headers.set("Access-Control-Allow-Origin", origin as string);
  // The answer depends on the Origin, so a shared cache must not reuse it for another site.
  headers.append("Vary", "Origin");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export function withCors(handler: (req: Request) => Promise<Response> | Response): (req: Request) => Promise<Response> {
  return async (req) => applyCors(req, await handler(req), Deno.env.get("ALLOWED_ORIGINS"));
}
