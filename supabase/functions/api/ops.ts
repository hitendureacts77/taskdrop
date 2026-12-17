/**
 * The operations the app may ask for, by name, and how one is run.
 *
 * The app sends `{ op: "placeBid", args: { ... } }` and gets back the result.
 * Which tables, columns, checks and calculations sit behind each name lives
 * here on the server, not in the bundle a customer downloads -- the same split
 * as a Spring Boot controller and the browser that calls it.
 *
 * Every operation runs as the signed-in caller (their own token), so row level
 * security and the SQL functions' own checks apply exactly as before.
 */

import { refusalFor } from "../_shared/controls.ts";
import { type Ctx, type Db, type DbResult, GENERIC, OpError, type Op, AGE_REQUIRED_MESSAGE, USERNAME_OPS, USERNAME_REQUIRED_MESSAGE, refuseLongText } from "./core.ts";
import { hideExactSeen } from "./lastSeen.ts";
import { MEDIA_OPS } from "./media.ts";
import { sharedAnswer } from "./publicMemo.ts";
import { READ_OPS } from "./reads.ts";
import { HOME_OPS } from "./home.ts";
import { WRITE_OPS } from "./writes.ts";

export { type Ctx, type Db, OpError, safeMessage } from "./core.ts";

export const OPS: Record<string, Op> = { ...READ_OPS, ...HOME_OPS, ...WRITE_OPS, ...MEDIA_OPS };

/**
 * Requests per person per minute, by kind. Generous for anyone using the app
 * by hand -- a busy screen makes a dozen reads -- and far below what a script
 * scraping the marketplace or hammering a money operation would need.
 */
export const RATE_LIMITS = { read: 300, write: 60, upload: 20 } as const;
export type RateBucket = keyof typeof RATE_LIMITS;

/**
 * People the limiter refused a moment ago, remembered by this instance.
 *
 * A read normally runs while the limiter's own round trip is still out (a
 * refused read changes nothing and its answer is dropped). Someone who is
 * already over the limit loses that overlap, so a refused call does no work.
 */
export class RecentlyLimited {
  private until = new Map<string, number>();

  constructor(private windowMs = 60_000, private now: () => number = Date.now) {}

  mark(userId: string): void {
    if (this.until.size >= 500) this.prune();
    this.until.set(userId, this.now() + this.windowMs);
  }

  has(userId: string): boolean {
    const t = this.until.get(userId);
    if (t === undefined) return false;
    if (t <= this.now()) {
      this.until.delete(userId);
      return false;
    }
    return true;
  }

  private prune(): void {
    for (const [id, t] of this.until) if (t <= this.now()) this.until.delete(id);
    // Still full of live entries: forget them rather than grow without bound.
    if (this.until.size >= 500) this.until.clear();
  }
}

/** How many reads one person may have running ahead of the limiter's answer, per instance: three full batches. */
export const OVERLAP_MAX = 60;

/**
 * The reads running ahead of the limiter's answer, per person. Up to OVERLAP_MAX may; the next ones wait for the
 * limiter first, so a burst costs no more than the limit allows. Nobody is refused here.
 */
export class Overlapping {
  private running = new Map<string, number>();

  constructor(private max = OVERLAP_MAX) {}

  /** True when these reads may start now. Call `done` with the same cost once the limiter has answered. */
  take(userId: string, cost: number): boolean {
    const now = this.running.get(userId) ?? 0;
    if (now + cost > this.max) return false;
    this.running.set(userId, now + cost);
    return true;
  }

  done(userId: string, cost: number): void {
    const left = (this.running.get(userId) ?? 0) - cost;
    if (left > 0) this.running.set(userId, left);
    else this.running.delete(userId);
  }
}

/** Which limit an operation counts against. Unknown names count as reads (they are refused anyway). */
export function rateBucket(name: unknown): RateBucket {
  if (name === "createUpload" || name === "attachMedia") return "upload";
  if (typeof name === "string" && Object.prototype.hasOwnProperty.call(WRITE_OPS, name)) return "write";
  if (name === "removeMedia") return "write";
  return "read";
}

export type Reply =
  | { ok: true; data: unknown }
  | { ok: false; error: { message: string; code: string; details: string | null } };

/** Most calls one `batch` request may carry. */
export const MAX_BATCH = 20;

export type BatchCall = { op: string; args: Record<string, unknown> };

/** The calls inside a `batch` request, or null when the arguments are not a usable list of them. */
export function batchCalls(args: unknown): BatchCall[] | null {
  const raw = args && typeof args === "object" ? (args as { calls?: unknown }).calls : undefined;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_BATCH) return null;
  const calls: BatchCall[] = [];
  for (const c of raw) {
    if (!c || typeof c !== "object" || typeof (c as { op?: unknown }).op !== "string") return null;
    const a = (c as { args?: unknown }).args;
    calls.push({ op: (c as { op: string }).op, args: a && typeof a === "object" && !Array.isArray(a) ? (a as Record<string, unknown>) : {} });
  }
  return calls;
}

/**
 * Reads that do the work of several, in units of one light read. A search by words goes through every open post and a
 * catalogue check asks the language model, so each counts as 5: still 60 a minute for one person, about three times
 * what typing a search all minute long makes. The catalogue list counts every profile or task by its skills or
 * category, so it is 5 too; the app keeps the answer for some minutes.
 */
const READ_COST: Readonly<Record<string, number>> = {
  searchTasks: 5, searchTasksWithPosters: 5, checkCatalogTerm: 5, listCatalog: 5, searchFallbacks: 4, searchSuggest: 3,
};

function costOf(name: unknown, args: unknown): number {
  if (typeof name !== "string" || !Object.hasOwn(READ_COST, name)) return 1;
  // Without words it is the plain list, like any other read.
  const q = args && typeof args === "object" ? (args as { q?: unknown }).q : undefined;
  if (name.startsWith("searchTasks") && !(typeof q === "string" && q.trim())) return 1;
  return READ_COST[name];
}

/** What a call counts against the limiter: its own weight, or the sum over a batch's calls (never over 100). */
export function rateCost(name: unknown, args: unknown): number {
  if (name !== "batch") return costOf(name, args);
  const raw = args && typeof args === "object" ? (args as { calls?: unknown }).calls : undefined;
  if (!Array.isArray(raw)) return 1;
  const sum = raw.slice(0, MAX_BATCH).reduce<number>((n, c) => n + costOf(c?.op, c?.args), 0);
  return Math.max(1, Math.min(sum, 100));
}

/**
 * Count one request against the caller's limit: a single database call carrying
 * its whole cost (migration 143), not one call per read in a batch, which
 * queued up to 20 upserts on the same row. Answers false once over the limit.
 * `db` must be the service-key client: the counter is closed to the app.
 */
export function spendRate(db: Db, user: string, bucket: RateBucket, cost: number): PromiseLike<DbResult> {
  return db.rpc("api_rate_spend", { p_user: user, p_bucket: bucket, p_limit: RATE_LIMITS[bucket], p_cost: cost });
}

/**
 * Requests per network address per minute for signed-in callers, by kind (security gap A, migration 370): four times
 * one person's reads and writes, three times their uploads (the costliest kind: storage and ImageKit). One address is
 * often many people: Indian mobile carriers put thousands of phones behind one IPv4 address (carrier NAT), and a college or office shares one. IPv6 counts by /64, one line. The point is not to
 * stop a busy shared address but to stop one machine running many fake accounts: without this, ten accounts from one
 * script get ten budgets. Guests have their own, tighter, per-address limits (./guest.ts, GUEST_READS_PER_MINUTE).
 */
export const IP_RATE_LIMITS: Readonly<Record<RateBucket, number>> = { read: 1_200, write: 240, upload: 60 };

/** Which limit refused a request: "ok" when none did. */
export type RateVerdict = "ok" | "user" | "ip";

/**
 * Count one signed-in request against the person's limit and, when the address is known, the address's limit, in ONE
 * database call (api_rate_spend_ip, migration 370), so the address check adds no round trip. The person is counted
 * first and an address is only charged for requests the person's own limit let through, so one account over its
 * limit cannot use up a shared address's budget.
 *
 * Until migration 370 is applied the new function is missing (PostgREST PGRST202): this falls back to the person's
 * limit alone (api_rate_spend), exactly as before, so the function and the migration can deploy in either order.
 * Any other error is returned for the caller to treat as "limiter unavailable" (the request goes ahead, as before).
 */
export async function spendRateWithAddress(
  db: Db,
  user: string,
  addressKey: string | null,
  bucket: RateBucket,
  cost: number,
): Promise<{ verdict: RateVerdict | null; error: { message: string } | null }> {
  if (addressKey) {
    const r = await db.rpc("api_rate_spend_ip", {
      p_user: user, p_bucket: bucket, p_limit: RATE_LIMITS[bucket], p_cost: cost, p_ip: addressKey, p_ip_limit: IP_RATE_LIMITS[bucket],
    });
    if (!r.error) {
      return r.data === "ok" || r.data === "user" || r.data === "ip"
        ? { verdict: r.data, error: null }
        : { verdict: null, error: { message: "unexpected answer" } };
    }
    if (!isMissingFunction(r.error)) return { verdict: null, error: r.error };
  }
  const old = await spendRate(db, user, bucket, cost);
  if (old.error) return { verdict: null, error: old.error };
  return { verdict: old.data === false ? "user" : "ok", error: null };
}

/** PostgREST's answer when a function is not in its schema cache (not yet migrated). */
function isMissingFunction(error: { message: string; code?: string | null }): boolean {
  return error.code === "PGRST202" || /could not find the function/i.test(error.message);
}

/**
 * Several reads in one request: one sign-in check and one round trip for what
 * the app would otherwise ask for one call at a time. Each call runs exactly as
 * it would alone (the admin switches, its own checks, its own answer); a failed
 * call does not spoil the others. Only reads may travel this way, so a money or
 * upload operation can never hide in a batch.
 */
export async function runBatch(args: unknown, ctx: Ctx, onUnexpected: (e: unknown) => void = () => {}): Promise<Reply> {
  const calls = batchCalls(args);
  if (!calls) return { ok: false, error: { message: "Invalid calls", code: "BAD_ARGS", details: null } };
  const replies = await Promise.all(
    calls.map((c): Promise<Reply> =>
      rateBucket(c.op) === "read"
        ? runOp(c.op, c.args, ctx, onUnexpected)
        : Promise.resolve({ ok: false, error: { message: "That cannot be sent in a batch", code: "NOT_BATCHABLE", details: null } })
    ),
  );
  return { ok: true, data: replies };
}

/** Run one operation. Anything that is not an `OpError` is hidden behind a generic message. */
export async function runOp(name: unknown, args: unknown, ctx: Ctx, onUnexpected: (e: unknown) => void = () => {}): Promise<Reply> {
  const op = typeof name === "string" && Object.prototype.hasOwnProperty.call(OPS, name) ? OPS[name] : undefined;
  if (!op) return { ok: false, error: { message: "Unknown request", code: "UNKNOWN_OP", details: null } };
  const a = args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
  // The admin panel's switches (maintenance, minimum version, feature off),
  // decided here on the server whatever the app shows.
  const off = refusalFor(name, ctx.controls ?? null, a, { phoneVerified: ctx.phoneVerified });
  if (off) return { ok: false, error: off };
  // Plan 1.18: no posting, offers, chat or money until the caller has a username. Only a known "no" refuses.
  if (USERNAME_OPS.has(name as string) && ctx.usernameSet && (await ctx.usernameSet()) === false) {
    return { ok: false, error: { message: USERNAME_REQUIRED_MESSAGE, code: "USERNAME_REQUIRED", details: null } };
  }
  // H85: the 18+ check (migration 082) is otherwise only enforced when onboarding finishes. Only a known "no" refuses.
  if (USERNAME_OPS.has(name as string) && ctx.ageChecked && (await ctx.ageChecked()) === false) {
    return { ok: false, error: { message: AGE_REQUIRED_MESSAGE, code: "AGE_REQUIRED", details: null } };
  }
  const started = performance.now();
  try {
    refuseLongText(a);
    // Only the same-for-everyone reads, and only while the admin switch is on, may share one answer (3.5b layer D).
    const data = (await sharedAnswer(name, a, ctx, () => op(ctx, a))) ?? null;
    // Nobody's exact last-seen time leaves the server except their own (H65).
    return { ok: true, data: hideExactSeen(data, ctx.userId, ctx.now?.().getTime()) };
  } catch (e) {
    if (e instanceof OpError) return { ok: false, error: { message: e.message, code: e.code, details: e.details } };
    onUnexpected(e);
    return { ok: false, error: { message: GENERIC, code: "INTERNAL", details: null } };
  } finally {
    logIfSlow(String(name), performance.now() - started);
  }
}

/**
 * An operation that takes a while leaves one line in the function's log ("api slow op ... 412 ms"), name and time
 * only, never arguments. It is how the slowest operations are found (Supabase, Edge Functions, api, Logs) without
 * guessing: the database answers in a couple of milliseconds, so the time is in what an operation does around it.
 */
export const SLOW_OP_MS = 150;
function logIfSlow(name: string, ms: number): void {
  if (ms >= SLOW_OP_MS) console.log(`api slow op ${name} ${Math.round(ms)} ms`);
}
