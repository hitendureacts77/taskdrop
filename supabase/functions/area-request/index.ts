import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.116.0";
import { readBody } from "../_shared/body.ts";
import { addressScope, clientAddress, hashedKey, networkScope } from "../_shared/clientIp.ts";
import { guarded, logServer } from "../_shared/monitoring.ts";
import { type Counter, allowed, readRequest } from "./request.ts";

/**
 * The website's "Request TaskDrop in your area" form (plan task 4.3, apps/mobile/public/area-form.js).
 *
 *   POST /functions/v1/area-request  { area, interest: "hire" | "earn" | "both" }  ->  { ok: true }
 *
 * Public on purpose: a visitor has no account. It can only add one row of { area, interest } (migration 440) and reads
 * nothing back. No name, phone or email is asked for or accepted, and the caller's address is used only as a keyed hash
 * in the shared counter (api_rate_hit), which is cleared within two hours or so. ./request.ts has the checks and limits.
 */

const CORS = {
  "Access-Control-Allow-Origin": "*", // replaced by the caller's own address when it is on our list (_shared/cors.ts)
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });

const LATER = "We could not save this right now. Please try again in a few minutes.";

Deno.serve(guarded("area-request", async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  // JSON only: a page on another site must then ask the browser's permission first, and is refused by the list.
  if (!/^application\/json\b/i.test(req.headers.get("content-type") ?? "")) return json({ error: "Bad request" }, 415);

  const read = await readBody(req, 2_000);
  if (!read.ok) return json({ error: "Bad request" }, 400);
  let body: unknown;
  try {
    body = JSON.parse(read.text);
  } catch {
    return json({ error: "Bad request" }, 400);
  }
  const asked = readRequest(body);
  if (asked.kind === "bad") return json({ error: asked.error }, 400);
  if (asked.kind === "robot") return json({ ok: true });

  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey, { auth: { persistSession: false } });
  const ip = clientAddress(req.headers);
  const [address, network] = await Promise.all([
    hashedKey(`area|${addressScope(ip) || "unknown"}`, serviceKey),
    hashedKey(`areanet|${networkScope(ip) || "unknown"}`, serviceKey),
  ]);
  const verdict = await allowed(admin as unknown as Counter, address, network);
  if (verdict === "limited") return json({ error: "You have sent a few already. Please try again later." }, 429);
  if (verdict === "busy") return json({ error: LATER }, 503);

  const { data, error } = await admin.rpc("save_area_request", { p_area: asked.request.area, p_interest: asked.request.interest });
  if (error) await logServer("error", "area-request", "not saved", { error: error.message });
  if (error || data !== true) return json({ error: LATER }, 503);
  return json({ ok: true });
}));
