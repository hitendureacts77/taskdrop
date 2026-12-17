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

export const HOUR = 3600;
export const DAY = 86_400;
/** One kind of security event from one function: enough to pass the "seen 10 times" mark of the Sentry spike alert. */
export const SECURITY_PER_HOUR = 12;
/** The same error from the same place: enough to show it is going on, too few to fill a pot and silence the others. */
export const SAME_ERROR_PER_DAY = 10;
/** The same error about the same payment or task: somebody is retrying, and the first few say all there is to say. */
export const SAME_RECORD_PER_DAY = 3;
/**
 * The most that may go out in a day, in three separate pots, so that forged logins cannot crowd out money errors.
 * Staging and production count in their own databases but use one Sentry allowance, so staging gets the smaller share.
 * Both together fit a 31-day month of Sentry's free 5,000 (a test holds that). `fatal` errors come on top.
 */
export const PRODUCTION_PER_DAY = { security: 36, errors: 50, money: 35 } as const;
export const TESTING_PER_DAY = { security: 12, errors: 16, money: 12 } as const;
/**
 * The security pot, split: every kind has a share of its own for the day, so many events of one kind never hold back
 * another kind. The shares add up to the pot (a test holds that). `sms_code_sent` is judged in the database.
 */
export const PRODUCTION_SHARES = { refused_login: 10, app_check_failed: 10, bad_signature: 10, sms_budget_hit: 4, sms_code_sent: 2 } as const;
export const TESTING_SHARES = { refused_login: 3, app_check_failed: 3, bad_signature: 3, sms_budget_hit: 2, sms_code_sent: 1 } as const;
/** The same log line from the same function: enough to see how much of it there is, whoever keeps causing it. */
export const SAME_LINE_PER_HOUR = 200;
export const MONTHLY_ALLOWANCE = 5000;
export type Pots = { security: number; errors: number; money: number };
export const potsFor = (production: boolean): Pots => production ? PRODUCTION_PER_DAY : TESTING_PER_DAY;

const MONEY = new Set(["money", "money-webhook", "razorpay", "razorpay-webhook", "money-moves", "money-payouts"]);
/** True for the functions and jobs that move money: their errors have their own pot. */
export const isMoney = (fn: string): boolean => MONEY.has(fn);

/** The counter is per person; these counts belong to nobody. */
const NOBODY = "00000000-0000-0000-0000-000000000000";

export type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
export type Db = { rpc: Rpc; read: (path: string) => Promise<unknown> };

/** The database, with the server's own key. Gives up after `timeoutMs`: monitoring may never hold a request. */
export function makeDb(url: string, serviceKey: string, fetchFn: typeof fetch = fetch, timeoutMs = 1000): Db {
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

export type Budget = { allow: (bucket: string, limit: number, seconds?: number) => Promise<boolean> };

/** After the counter could not be reached, it is left alone this long, so a database outage slows nothing twice. */
const REST_MS = 60_000;

/**
 * `allow` is true while the count for `bucket` in this hour (or day), over all server copies, is within `limit`.
 * When the shared counter cannot be reached (the database is down: exactly when errors matter) each copy counts for
 * itself instead. A bucket this copy already knows is full is not asked about again until the next window.
 */
export function makeBudget(rpc: Rpc | null, now: () => number = Date.now): Budget {
  const local = new Map<string, { window: number; sent: number; full: boolean }>();
  let restUntil = 0;
  return {
    async allow(bucket, limit, seconds = HOUR) {
      const window = Math.floor(now() / (seconds * 1000));
      let mine = local.get(bucket);
      if (!mine || mine.window !== window) {
        if (local.size > 500) local.clear();
        mine = { window, sent: 0, full: false };
        local.set(bucket, mine);
      }
      if (mine.full || mine.sent >= limit) return false;
      mine.sent++;
      if (!rpc || now() < restUntil) return true;
      try {
        const ok = await rpc("api_rate_hit", {
          p_user: NOBODY,
          p_bucket: `sentry:${bucket}`,
          p_limit: limit,
          // Housekeeping deletes counter rows that started over an hour ago. A NEGATIVE length makes api_rate_hit
          // round up, so the row is stamped with the window's end instead of its start and lasts until it is over.
          p_window_seconds: -seconds,
        });
        if (ok === false) mine.full = true;
        return ok !== false;
      } catch {
        restUntil = now() + REST_MS;
        return true;
      }
    },
  };
}

type Report = { fn: string; kind: string; message: string; step?: string; record?: string };

/** One error: first its own count for the day, then the pot. `record` is the id of the payment or task it is about. */
async function allowOne(budget: Budget, pots: Pots, pot: keyof Pots, r: Report): Promise<boolean> {
  const name = errorBucket([r.fn, r.step ?? "", r.record ?? ""].join("|"), r.kind, r.message);
  return await budget.allow(name, r.record ? SAME_RECORD_PER_DAY : SAME_ERROR_PER_DAY, DAY) &&
    await budget.allow(`day:${pot}`, pots[pot], DAY);
}

/** Whether an error that is not `fatal` may go out. Two payments with the same problem are two records, so both do. */
export const allowError = (budget: Budget, pots: Pots, r: Report): Promise<boolean> =>
  allowOne(budget, pots, isMoney(r.fn) ? "money" : "errors", r);

/** Whether a security event may go out. A wrong amount is money, so it counts per payment and uses the money pot. */
export async function allowSecurity(budget: Budget, pots: Pots, kind: string, fn: string, record?: string): Promise<boolean> {
  if (kind === "amount_mismatch") return await allowOne(budget, pots, "money", { fn, kind, message: kind, record });
  const shares: Readonly<Record<string, number>> = pots === PRODUCTION_PER_DAY ? PRODUCTION_SHARES : TESTING_SHARES;
  return await budget.allow(`security:${kind}:${fn}`, SECURITY_PER_HOUR) &&
    await budget.allow(`day:security:${kind}`, shares[kind] ?? 1, DAY);
}

/** Whether a log line may go to Sentry. It is printed to the function's own log either way. */
export const allowLog = (budget: Budget, level: string, fn: string, message: string): Promise<boolean> =>
  budget.allow(`log:${errorBucket(fn, level, message)}`, SAME_LINE_PER_HOUR);

/**
 * A short name for "the same error from the same place": the numbers and ids in the message are left out, so
 * "task 12 failed" and "task 13 failed" count together. Hashed, so no message text is kept in the database.
 */
export function errorBucket(from: string, type: string, message: string): string {
  const text = `${from}|${type}|${message.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "#").replace(/\d+/g, "#").slice(0, 300)}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `error:${(h >>> 0).toString(16)}`;
}

/**
 * What Sentry's answer says about the errors we send it. `over`: the allowance is used up, so they are thrown away.
 * `refused`: the address or key is wrong, or the project is switched off. A short slow-down is neither.
 */
export function sentryTrouble(status: number, rateLimits: string | null): "over" | "refused" | null {
  if (status === 401 || status === 403 || status === 404) return "refused";
  // "60:error;transaction:organization:error_usage_exceeded, ...": no categories named means all of them. Sentry may
  // leave the reason out; then a limit on the whole organization is taken for the allowance.
  for (const part of (rateLimits ?? "").split(",")) {
    const [seconds, categories, scope, reason] = part.trim().split(":");
    if (!seconds || categories === undefined) continue;
    if (categories !== "" && !categories.split(";").includes("error")) continue;
    if (reason ? reason.includes("usage_exceeded") : scope === "organization") return "over";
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
