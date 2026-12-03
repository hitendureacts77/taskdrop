import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.116.0";
import {
  CONFIG_TTL_SECONDS, type Client, ControlsCache, OPEN_CONFIG, PLATFORM_HEADER, VERSION_HEADER,
  parseControls, publicConfig, readClient,
} from "../_shared/controls.ts";
import { gatewayHeaders } from "../_shared/gateway.ts";
import { captureServerError } from "../_shared/monitoring.ts";
import { withCors } from "../_shared/cors.ts";
import { etagOf, sameTag } from "../_shared/etag.ts";

/**
 * What the admin panel has switched for the app that is asking.
 *
 *   GET /functions/v1/app-config?platform=android&version=1.2.0
 *   (or the x-taskdrop-platform / x-taskdrop-app-version headers)
 *   ->  { platform, appVersion, maintenance, update, features, requirePhoneVerified,
 *         environment, banner, ttlSeconds }
 *
 * `environment` is "staging" (fake money; the apps and the admin show a ribbon)
 * or "production". When the switches cannot be read it stays "staging".
 *
 * Public on purpose: the app asks before anyone has signed in (maintenance and
 * "update the app" must show on the sign-in screen too), and nothing here is
 * secret. The merge of the "all" row and the platform's own row happens in SQL
 * (get_app_controls). The answer is kept about a minute, here and by the
 * caller or a shared cache, and carries an ETag so asking again with
 * If-None-Match is answered 304 with no body (F19). If the switches cannot be read the answer is "everything on": an
 * outage of the switches must not become an outage of the app.
 *
 * The api function enforces the same switches on every call, so hiding a
 * button in the app is a courtesy, not the control.
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-region, " +
    PLATFORM_HEADER + ", " + VERSION_HEADER + ", if-none-match",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": "etag",
};

const reply = (body: unknown, cache: string, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    // The answer depends on who asks, so a shared cache must key on these headers too.
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": cache, Vary: PLATFORM_HEADER + ", " + VERSION_HEADER },
  });

/** The answer with its ETag; 304 and no body when the caller already has exactly this one. */
async function tagged(req: Request, body: unknown): Promise<Response> {
  const res = reply(body, SHARED);
  const tag = await etagOf(JSON.stringify(body));
  if (sameTag(req.headers.get("If-None-Match"), tag)) {
    const headers = new Headers(res.headers);
    headers.set("ETag", tag);
    headers.delete("Content-Type");
    return new Response(null, { status: 304, headers });
  }
  res.headers.set("ETag", tag);
  return res;
}

const cache = new ControlsCache(CONFIG_TTL_SECONDS * 1000);

/** Fresh for a minute, for the caller and for a shared cache; then one more answer may be old while it is re-read. */
const SHARED = `public, max-age=${CONFIG_TTL_SECONDS}, s-maxage=${CONFIG_TTL_SECONDS}, stale-while-revalidate=${CONFIG_TTL_SECONDS * 2}`;

function clientOf(req: Request): Client {
  const url = new URL(req.url);
  const headers = new Headers(req.headers);
  // The query wins when both are given: it is what a browser can always send without a preflight.
  for (const [param, header] of [["platform", PLATFORM_HEADER], ["version", VERSION_HEADER]] as const) {
    const v = url.searchParams.get(param);
    if (v) headers.set(header, v);
  }
  return readClient(headers);
}

Deno.serve(withCors(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "GET" && req.method !== "POST") return reply({ error: "Unknown request" }, "no-store", 405);

  const client = clientOf(req);
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !anonKey) {
    console.error("app-config: SUPABASE_URL / SUPABASE_ANON_KEY missing");
    return reply(OPEN_CONFIG, "no-store");
  }

  const controls = await cache.get(client, async () => {
    // What is read here is public and read-only. The service key is exempt from
    // the gateway-only lockdown, so using it skips the Vault read a cold
    // instance needs just to find the gateway header (one round trip fewer).
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const db = serviceKey
      ? createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
      : createClient(url, anonKey, {
        global: { headers: await gatewayHeaders() },
        auth: { persistSession: false, autoRefreshToken: false },
      });
    const { data, error } = await db.rpc("get_app_controls", { p_platform: client.platform, p_version: client.appVersion });
    if (error) {
      console.error("app-config: controls unavailable", error.message);
      const report = captureServerError(new Error(error.message), { fn: "app-config" });
      (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime?.waitUntil?.(report);
      return null;
    }
    return parseControls(data);
  });

  if (!controls) return reply({ ...OPEN_CONFIG, platform: client.platform, appVersion: client.appVersion }, "no-store");
  const config = publicConfig(controls, client);
  return req.method === "GET" ? await tagged(req, config) : reply(config, SHARED);
}));
