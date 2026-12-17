import { secret } from "./secrets.ts";
import { isProductionProject } from "./safetyAlarm.ts";
import { parseStack } from "./stack.ts";
import { scrubText } from "./scrub.ts";
import { withCors } from "./cors.ts";
import { allowError, allowLog, allowSecurity, type Budget, type Db, makeBudget, makeDb, potsFor, sentryTrouble, tellTeamOnce } from "./sentryBudget.ts";

/**
 * Sentry for the Edge Functions, if SENTRY_DSN is configured (as an Edge
 * Function secret or in Vault). Without it, errors still go to the function
 * logs and nothing else happens.
 *
 * Speaks Sentry's envelope format directly rather than pulling in an SDK: one
 * POST per error or log line, nothing kept between requests. Never throws.
 *
 *   captureServerError  an unexpected failure, shown under Issues.
 *   logServer           a line for Explore > Logs: what happened, in order,
 *                       around an issue. Use it for the moments that matter in
 *                       production (a payment settled, a payout refused, a
 *                       webhook with a bad signature), not for every request.
 *
 * Never put a phone number, email, name, address or token in a message or
 * attribute. Ids (task, payment, payout) and codes are fine. As a last net, everything sent passes
 * through scrub.ts, which hides keys, phone numbers and emails it finds.
 */

type Dsn = { key: string; host: string; project: string };

async function dsn(): Promise<Dsn | null> {
  const m = /^https:\/\/([^@]+)@([^/]+)\/(\d+)$/.exec((await secret("SENTRY_DSN")) ?? "");
  return m ? { key: m[1], host: m[2], project: m[3] } : null;
}

const environment = () => Deno.env.get("SENTRY_ENVIRONMENT") ?? "production";

/** The database, for the shared counts and the admin alert. Null where the keys are missing (a local run). */
let dbOnce: Db | null | undefined;
function database(): Db | null {
  if (dbOnce === undefined) {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    dbOnce = url && key ? makeDb(url, key) : null;
  }
  return dbOnce;
}
let budgetOnce: Budget | undefined;
const budget = () => (budgetOnce ??= makeBudget(database()?.rpc ?? null));
/** Told apart by the database the server is on, not by a setting: a setting left out must not give staging the bigger share. */
const pots = () => potsFor(isProductionProject(Deno.env.get("SUPABASE_URL")));

/** Sentry is throwing our errors away: say so in the function logs and, once a day, on the admin Alerts page. */
let troubleHour = 0;
async function reportTrouble(trouble: "over" | "refused"): Promise<void> {
  const hour = Math.floor(Date.now() / 3_600_000);
  if (troubleHour === hour) return;
  troubleHour = hour;
  console.error(`monitoring: Sentry is not taking errors (${trouble})`);
  const db = database();
  if (db) await tellTeamOnce(db, budget(), trouble);
}

async function send(d: Dsn, items: [Record<string, unknown>, Record<string, unknown>][], eventId: string): Promise<void> {
  const body = [
    JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() }),
    ...items.flatMap(([header, payload]) => [JSON.stringify(header), JSON.stringify(payload)]),
  ].join("\n");
  const res = await fetch(`https://${d.host}/api/${d.project}/envelope/?sentry_key=${d.key}&sentry_version=7`, {
    method: "POST",
    headers: { "Content-Type": "application/x-sentry-envelope" },
    body,
    signal: AbortSignal.timeout(5000),
  });
  await res.body?.cancel();
  const trouble = sentryTrouble(res.status, res.headers.get("x-sentry-rate-limits"));
  if (trouble) await reportTrouble(trouble);
}

/**
 * Send an unexpected server error to Sentry. Use `fatal` for the failures that
 * mean money moved and the books do not know (a payout or refund made but not
 * recorded): the alert rules page on that level.
 *
 * Counted over all server copies (sentryBudget.ts): the same error at most 10 times a day, inside a daily total, so one
 * broken screen cannot use up the month's allowance. Money errors have their own total. When an error is about one
 * payment or task, pass its id as `record`: then each one is counted for itself. `fatal` is never held back. What is held back is written to the function logs.
 */
export async function captureServerError(
  err: unknown,
  context: Record<string, string> = {},
  level: "error" | "fatal" = "error",
): Promise<void> {
  try {
    const d = await dsn();
    if (!d) return;
    const id = crypto.randomUUID().replace(/-/g, "");
    const e = err instanceof Error ? err : new Error(typeof err === "object" && err !== null && "message" in err ? String((err as { message: unknown }).message) : String(err));
    const from = context.fn ?? context.job ?? "";
    const report = { fn: from, kind: e.name, message: e.message, step: context.step ?? context.op, record: context.record ?? context.task_id };
    if (level !== "fatal" && !(await allowError(budget(), pots(), report))) {
      console.error(`${from}: not sent to Sentry (limit reached): ${scrubText(e.message)}`);
      return;
    }
    const frames = parseStack(e.stack);
    const event = {
      event_id: id,
      timestamp: Date.now() / 1000,
      platform: "javascript",
      level,
      server_name: "edge-function",
      environment: environment(),
      tags: Object.fromEntries(Object.entries(context).map(([k, v]) => [k, scrubText(String(v))])),
      exception: { values: [{ type: e.name, value: scrubText(e.message), ...(frames.length ? { stacktrace: { frames } } : {}) }] },
    };
    await send(d, [[{ type: "event" }, event]], id);
  } catch {
    // Monitoring is best-effort; it must never become the error.
  }
}

/**
 * Things an attacker causes, counted so a spike can email the owner (plan task 2.10). Each kind is one Sentry issue
 * ("security: <kind>") tagged `security_event`, so one alert rule per kind ("seen more than N times in an hour") is enough.
 *
 *   refused_login      a wrong sign-in code, a wrong password, a request with a bad or missing login
 *   app_check_failed   a request whose App Check token is not from the real app
 *   amount_mismatch    Razorpay reported a different amount from the one on record; the payment
 *                      is held and not marked paid (H76, task 2.18)
 *   bad_signature      a payment or payout message whose signature is wrong (a forged webhook)
 *   sms_code_sent      a real sign-in SMS went out (a sudden rise is SMS pumping)
 *   sms_budget_hit     the per-address or daily limit on sign-in codes stopped a request
 *
 * At most 12 per kind and function an hour are sent, inside a daily total, counted over all server copies
 * (sentryBudget.ts): enough for the "seen 10 times" alert, without letting an attack use up the allowance.
 * `amount_mismatch` is money: it uses the money total and is counted per payment (`record`, its id).
 * No phone number, name, address or token is ever included: counts only.
 */
export type SecurityKind = "refused_login" | "app_check_failed" | "bad_signature" | "amount_mismatch" | "sms_code_sent" | "sms_budget_hit";

export async function captureSecurityEvent(kind: SecurityKind, fn: string, record?: string): Promise<void> {
  try {
    const d = await dsn();
    if (!d) return;
    if (!(await allowSecurity(budget(), pots(), kind, fn, record))) {
      console.warn(fn + ": not sent to Sentry (limit reached): security " + kind);
      return;
    }
    const id = crypto.randomUUID().replace(/-/g, "");
    const event = {
      event_id: id,
      timestamp: Date.now() / 1000,
      platform: "javascript",
      level: "warning",
      server_name: "edge-function",
      environment: environment(),
      message: `security: ${kind}`,
      fingerprint: ["security", kind],
      // sms_code_sent is a volume signal, not an attack in itself (run_sms_pumping_watch judges it), so it does not carry the
      // security_event tag that the Sentry spike alert matches.
      tags: kind === "sms_code_sent" ? { sms_event: kind, fn } : { security_event: kind, fn },
    };
    await send(d, [[{ type: "event" }, event]], id);
  } catch {
    // Monitoring is best-effort; it must never become the error.
  }
}

export type LogLevel = "info" | "warn" | "error";
/** A log line says what happened; anything longer is cut before it is looked through and sent. */
const MAX_TEXT = 2000;

export type LogAttributes = Record<string, string | number | boolean | null | undefined>;

const attr = (v: string | number | boolean) =>
  typeof v === "number"
    ? { value: v, type: Number.isInteger(v) ? "integer" : "double" }
    : { value: v, type: typeof v === "boolean" ? "boolean" : "string" };

/**
 * Write one log line to Sentry (the same line at most 200 times an hour, sentryBudget.ts). `fn` names the Edge Function it came from, so
 * the logs can be filtered by it. Also printed to the function logs.
 *
 * Returns a promise so a caller can hand it to `waitUntil` (see `background`);
 * awaiting it is fine too.
 */
export async function logServer(level: LogLevel, fn: string, message: string, attributes: LogAttributes = {}): Promise<void> {
  console[level === "info" ? "log" : level](`${fn}: ${message}`, attributes);
  try {
    const d = await dsn();
    if (!d) return;
    if (!(await allowLog(budget(), level, fn, message))) return;
    const attrs: Record<string, { value: string | number | boolean; type: string }> = {
      fn: attr(fn),
      "sentry.environment": attr(environment()),
    };
    for (const [k, v] of Object.entries(attributes)) if (v !== null && v !== undefined) attrs[k] = attr(typeof v === "string" ? scrubText(v.slice(0, MAX_TEXT)) : v);
    const item = {
      timestamp: Date.now() / 1000,
      trace_id: crypto.randomUUID().replace(/-/g, ""),
      level,
      body: scrubText(message.slice(0, MAX_TEXT)),
      attributes: attrs,
    };
    await send(
      d,
      [[{ type: "log", item_count: 1, content_type: "application/vnd.sentry.items.log+json" }, { items: [item] }]],
      crypto.randomUUID().replace(/-/g, ""),
    );
  } catch {
    // Monitoring is best-effort; it must never become the error.
  }
}

/**
 * Also decides the CORS answer from who is asking (_shared/cors.ts), whatever the handler wrote.
 *
 * Wrap a function's request handler so anything it throws and does not catch
 * is reported (with a readable stack) and answered with a plain 500, instead of
 * vanishing into the function logs. Expected refusals are not exceptions and
 * never reach this.
 */
export function guarded(fn: string, handler: (req: Request) => Promise<Response>): (req: Request) => Promise<Response> {
  return withCors(async (req) => {
    try {
      return await handler(req);
    } catch (e) {
      console.error(`${fn}: unhandled`, e);
      await Promise.all([
        logServer("error", fn, "unhandled error", { error: e instanceof Error ? e.message : String(e) }),
        captureServerError(e, { fn, step: "unhandled" }),
      ]);
      return new Response(JSON.stringify({ error: "Something went wrong. Please try again." }), {
        status: 500,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
      });
    }
  });
}

/** Let a send finish after the response has gone out, so it never slows a request down. */
export function background(work: Promise<unknown>): void {
  (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime?.waitUntil?.(work);
}
