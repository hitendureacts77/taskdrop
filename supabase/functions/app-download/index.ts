import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { ApkKeeper } from "../_shared/apkKeeper.ts";
import { fetchLatestApk } from "../_shared/latestApk.ts";
import { captureServerError } from "../_shared/monitoring.ts";

/**
 * The Download button on taskdrop.in/get (and so the QR code) opens this. It sends the phone to the
 * newest finished Android build from Expo, so nobody has to paste a new link after each build.
 *
 *   GET /functions/v1/app-download            ->  302 to the newest APK
 *   GET /functions/v1/app-download?json=1     ->  { version, builtAt } (nothing else)
 *
 * Public on purpose: a visitor has no account yet. It holds nothing secret and only ever redirects to
 * an address under https://expo.dev/artifacts/. The Expo token (EXPO_BUILDS_TOKEN, a read-only one) stays
 * here and is never sent to the browser. The answer is kept 60 seconds per instance, so a crowd tapping
 * Download costs Expo one question a minute; a failed or empty answer is kept 15 seconds, so visits while Expo is
 * down do not each ask again. If Expo is down the last good answer is used for up to 10 minutes; after that the
 * visitor sees a plain "try again" message, never a raw error.
 */

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });

/** Expo's last answer, shared by every visit to this instance (../_shared/apkKeeper.ts). */
const keeper = new ApkKeeper(
  () => {
    const token = Deno.env.get("EXPO_BUILDS_TOKEN");
    if (!token) throw new Error("EXPO_BUILDS_TOKEN is not set");
    return fetchLatestApk(token, fetch);
  },
  (e) => {
    console.error("app-download: expo unavailable", (e as Error).message);
    if (!Deno.env.get("EXPO_BUILDS_TOKEN")) return; // a project with no Expo token (a local stack): nothing to report
    const report = captureServerError(new Error("app-download: expo unavailable"), { fn: "app-download" });
    (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime?.waitUntil?.(report);
  },
);

Deno.serve(async (req: Request) => {
  try {
    return await answer(req);
  } catch (e) {
    // Reported like every other function's unexpected failure, and still answered with the CORS header (S1-25).
    console.error("app-download: unhandled", (e as Error).message);
    const report = captureServerError(e, { fn: "app-download", step: "unhandled" });
    (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime?.waitUntil?.(report);
    return text("The app download is not available right now. Please try again in a few minutes.", 500);
  }
});

async function answer(req: Request): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") return text("Unknown request", 405);
  const apk = await keeper.newest();
  if (!apk) return text("The app download is not available right now. Please try again in a few minutes.", 503);

  if (new URL(req.url).searchParams.get("json") === "1") {
    return new Response(JSON.stringify({ version: apk.version, builtAt: apk.builtAt }), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=60",
        "Access-Control-Allow-Origin": "*",
      },
    });
  }
  return new Response(null, { status: 302, headers: { Location: apk.url, "Cache-Control": "no-store" } });
}
