/**
 * Keeps the Edge Functions inside Sentry's monthly allowance (ROUND-12, 16 Dec 2026).
 *
 * What went wrong: the old cap was "20 per kind per server copy per hour", but Supabase starts a new copy all the
 * time, so there was no cap at all. About 3,000 `refused_login` events used up the month's 5,000, and Sentry then
 * turned away every error, production's included, without anybody being told.
 *
 * So the count is now shared by every copy (public.api_rate_hit, the counter the speed limits use), and Sentry's
 * "over your allowance" answer is read and passed on to the admin Alerts page (monitoring.ts).
 *
 * No Deno imports on purpose, so it can be tested from Node. Nothing here throws.
 */

/** The counter's window. Never longer than an hour: run_housekeeping deletes counter rows older than that. */
export const WINDOW_SECONDS = 3600;
/** One kind of security event: enough to pass the "seen 10 times" mark of the Sentry spike alert, and no more. */
export const SECURITY_PER_HOUR = 12;
/** The same error from the same function: five an hour show that it is still going on. */
export const SAME_ERROR_PER_HOUR = 5;
/** Every error that is not `fatal`, together, so a storm of different messages is capped too. */
export const ERRORS_PER_HOUR = 40;

/** The counter is per person; these counts belong to nobody. */
const NOBODY = "00000000-0000-0000-0000-000000000000";

export type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
export type Db = { rpc: Rpc; read: (path: string) => Promise<unknown> };

/** The database, with the server's own key. Gives up after `timeoutMs`: monitoring may never hold a request. */
export function makeDb(url: string, serviceKey: string, fetchFn: typeof fetch = fetch, timeoutMs = 1500): Db {
  const call = async (path: string, init: RequestInit) => {
    const res = await fetchFn(`${url}/rest/v1/${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`database answered ${res.status}`);
    }
    return await res.json();
  };
  return {
    rpc: (name, args) => call(`rpc/${name}`, { method: "POST", body: JSON.stringify(args) }),
    read: (path) => call(path, { method: "GET" }),
  };
}

/** The admin alert kind for "errors are not reaching Sentry". */
export const ALERT_KIND = "monitoring_down";

/**
 * Tells the team on the admin Alerts page that Sentry is throwing errors away: Sentry cannot say so itself.
 * Once a day over all server copies. Answers whether an alert was written.
 */
export async function tellTeamOnce(db: Db, budget: Budget, trouble: "over" | "refused", now: () => number = Date.now): Promise<boolean> {
  // One copy an hour may look, so two copies cannot both find "none yet" and write two.
  if (!(await budget.allow("trouble", 1))) return false;
  const since = new Date(now() - 24 * 3_600_000).toISOString();
  const recent = await db.read(`admin_alerts?select=id&kind=eq.${ALERT_KIND}&created_at=gte.${since}&limit=1`);
  if (Array.isArray(recent) && recent.length > 0) return false;
  await db.rpc("record_admin_alert", {
    p_kind: ALERT_KIND,
    p_title: trouble === "over" ? "Error reports are being thrown away: Sentry's monthly allowance is used up" : "Sentry is refusing our error reports",
    p_body: trouble === "over"
      ? "Until the allowance renews, new crashes and server errors do not show in Sentry. Read the function logs in Supabase instead, or raise the allowance in Sentry (Settings, Subscription)."
      : "The address the server sends errors to (SENTRY_DSN) was refused. Check that the Sentry project still exists and that the address is right.",
  });
  return true;
}

export type Budget = { allow: (bucket: string, perHour: number) => Promise<boolean> };

/**
 * `allow` is true while this hour's count for `bucket`, over all server copies, is within `perHour`.
 * When the shared counter cannot be reached (the database is down: exactly when errors matter) each copy counts for
 * itself instead. A bucket this copy already knows is full is not asked about again until the next hour.
 */
export function makeBudget(rpc: Rpc | null, now: () => number = Date.now): Budget {
  const local = new Map<string, { hour: number; sent: number; full: boolean }>();
  return {
    async allow(bucket, perHour) {
      const hour = Math.floor(now() / (WINDOW_SECONDS * 1000));
      let mine = local.get(bucket);
      if (!mine || mine.hour !== hour) {
        if (local.size > 500) local.clear();
        mine = { hour, sent: 0, full: false };
        local.set(bucket, mine);
      }
      if (mine.full || mine.sent >= perHour) return false;
      mine.sent++;
      if (!rpc) return true;
      try {
        const ok = await rpc("api_rate_hit", {
          p_user: NOBODY,
          p_bucket: `sentry:${bucket}`,
          p_limit: perHour,
          p_window_seconds: WINDOW_SECONDS,
        });
        if (ok === false) mine.full = true;
        return ok !== false;
      } catch {
        return true;
      }
    },
  };
}

/**
 * A short name for "the same error from the same place": the numbers and ids in the message are left out, so
 * "task 12 failed" and "task 13 failed" count together. Hashed, so no message text is kept in the database.
 */
export function errorBucket(fn: string, type: string, message: string): string {
  const text = `${fn}|${type}|${message.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "#").replace(/\d+/g, "#").slice(0, 300)}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `error:${(h >>> 0).toString(16)}`;
}

/**
 * What Sentry's answer says about the errors we send it. `over`: the allowance is used up, so they are thrown away.
 * `refused`: the address or key is wrong, or the project is switched off.
 */
export function sentryTrouble(status: number, rateLimits: string | null): "over" | "refused" | null {
  if (status === 401 || status === 403 || status === 404) return "refused";
  // "60:error;transaction:organization:error_usage_exceeded, ...": no categories named means all of them.
  for (const part of (rateLimits ?? "").split(",")) {
    const [seconds, categories] = part.trim().split(":");
    if (!seconds || categories === undefined) continue;
    if (categories === "" || categories.split(";").includes("error")) return "over";
  }
  return status === 429 && !rateLimits ? "over" : null;
}

/**
 * True for a login that is not an attack: the project's public key with nobody behind it, or a session that has
 * simply run out. Read WITHOUT checking the signature, so it may only decide what is worth counting, never who
 * somebody is: the request is refused either way.
 */
export function harmlessToken(jwt: string, now: () => number = Date.now): boolean {
  try {
    const part = jwt.split(".")[1];
    const c = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as { role?: unknown; sub?: unknown; exp?: unknown } | null;
    if (!c || typeof c !== "object") return false;
    if (c.role === "anon" && !c.sub) return true;
    return typeof c.exp === "number" && c.exp * 1000 <= now();
  } catch {
    return false;
  }
}
