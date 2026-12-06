import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { captureServerError } from "../_shared/monitoring.ts";
import { appMediaPath, SIGNED_SECONDS, KEEP_MS } from "./paths.ts";

/**
 * The app's own media (plan task 1.33): the onboarding demo videos, played before sign-in.
 *
 *   GET /functions/v1/app-media/onboarding/demo-hire-v2.mp4   ->  302 to a signed link to that file
 *
 * The files sit in the PRIVATE bucket `app-media` (migration 330), like every other file (rule "every document
 * private", scripts/check-private-files.mjs); this only hands out a signed link that stops working within an hour.
 * Public on purpose: the demo plays before the person has an account. Only names on the list in paths.ts are served,
 * nothing a user uploaded ever lives in this bucket, and the service key stays here. The app's address stays the same,
 * so the phone's kept copy (expo-video caching, keyed on that address) is used again on the next play. One link is
 * kept per file for 50 minutes per instance, so a crowd costs Storage one signing a file.
 */

const kept = new Map<string, { at: number; url: string }>();

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });

async function signed(path: string): Promise<string | null> {
  const now = Date.now();
  const k = kept.get(path);
  if (k && now - k.at < KEEP_MS) return k.url;
  const base = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!base || !key) {
    console.error("app-media: SUPABASE_URL or the service key is not set");
    return null;
  }
  const r = await fetch(`${base}/storage/v1/object/sign/app-media/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: SIGNED_SECONDS }),
  });
  if (!r.ok) {
    // 400/404: the file is not there (for example production before the release copies the videos up).
    console.error("app-media: could not sign", path, r.status);
    return null;
  }
  const j = (await r.json()) as { signedURL?: string };
  if (!j.signedURL) return null;
  const url = `${base}/storage/v1${j.signedURL}`;
  kept.set(path, { at: now, url });
  return url;
}

Deno.serve(async (req: Request) => {
  try {
    if (req.method !== "GET" && req.method !== "HEAD") return text("Unknown request", 405);
    const path = appMediaPath(new URL(req.url).pathname);
    if (!path) return text("Not found", 404);
    const url = await signed(path);
    if (!url) return text("Not found", 404);
    // Not cached by browsers or proxies: the link inside expires, the address the app keeps does not.
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
  } catch (e) {
    console.error("app-media: unhandled", (e as Error).message);
    const report = captureServerError(e, { fn: "app-media", step: "unhandled" });
    (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime?.waitUntil?.(report);
    return text("Not available right now", 500);
  }
});
