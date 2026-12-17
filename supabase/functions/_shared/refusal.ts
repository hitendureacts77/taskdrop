/**
 * One shape and one set of words for a server refusal (full app review F15, 3 Dec 2026).
 *
 * Before, `api` passed the raw SQLSTATE on as the code ("P0001" for every refusal a SQL function raised on
 * purpose, "23505" for any duplicate), so the app could only tell refusals apart by their wording, and the money
 * functions answered with their own `{ error, code? }` and their own message cleaning.
 *
 * Now every refusal carries a stable code word, worked out here once:
 *   - a SQL function that names its refusal (a word in HINT, or in DETAIL, e.g. NEW_PROOF_NEEDED) gives that word;
 *   - anything else gets the word for its kind: REFUSED (raised on purpose), FORBIDDEN, DUPLICATE, GONE, INVALID,
 *     DB_ERROR (anything unexpected; its text is never shown).
 * The message is always plain words: a refusal written on purpose (P0001) as written, anything else a fixed
 * sentence that never names a table, column, policy or constraint.
 *
 * The bodies:
 *   api                      { ok: false, error: { message, code, details } }      (unchanged)
 *   money, razorpay, payouts { ok: false, error: message, code, retryable? }       (refuse() below)
 * The money body keeps `error` as the plain sentence so app builds already on phones keep showing it; the app's
 * one reader (apps/mobile/src/lib/errors.ts (readRefusal)) turns both into the same ApiError(message, code).
 *
 * No Deno imports, so the unit tests run it under Node.
 */

/** The supabase-js / PostgREST error fields this reads. */
export type DbRefusal = { message?: string | null; code?: string | null; details?: string | null; hint?: string | null };

/**
 * The start of a database message, which is all any rule here needs: the database may quote the value it refused,
 * however long that is.
 */
export const MESSAGE_MAX = 1_000;
export const dbMessage = (err: DbRefusal): string => (err.message ?? "").slice(0, MESSAGE_MAX);

/** A row-level security, grant or policy failure. Never shown as it is. */
export const DENIED_TEXT = /row-level security|permission denied|violates[^\n]{0,200}policy/i;

export const GENERIC = "Something went wrong. Please try again.";
const DENIED = "You do not have permission to do that.";
const DUPLICATE = "That already exists.";
const GONE = "That is no longer available.";
const INVALID = "Please check what you entered and try again.";

/** A code word a SQL function may put in HINT or DETAIL: capitals, digits and underscores. */
const WORD = /^[A-Z][A-Z0-9_]{2,39}$/;

const INVALID_STATES = new Set(["23502", "23514", "22P02", "22001", "22023"]);

/** The stable code word for a database error. */
export function refusalCode(err: DbRefusal): string {
  const hint = (err.hint ?? "").trim();
  if (WORD.test(hint)) return hint;
  const state = err.code ?? "";
  const raw = dbMessage(err);
  if (state === "P0001") {
    const detail = (err.details ?? "").trim();
    return WORD.test(detail) ? detail : "REFUSED";
  }
  if (state === "42501" || DENIED_TEXT.test(raw)) return "FORBIDDEN";
  if (state === "23505" || /duplicate key|already exists/i.test(raw)) return "DUPLICATE";
  if (state === "23503") return "GONE";
  if (INVALID_STATES.has(state)) return "INVALID";
  return "DB_ERROR";
}

/** The plain-words message for a database error. Never a table, column or policy name. */
export function refusalMessage(err: DbRefusal): string {
  const raw = dbMessage(err);
  if ((err.code ?? "") === "P0001" && raw) return raw.replace(/^.*?ERROR:\s*/, "");
  // A refusal a SQL function raised on purpose with 42501 (e.g. "You cannot send an offer on this task." when one of
  // the two has blocked the other) is written for people: show it. A row-level security or grant failure is not.
  if ((err.code ?? "") === "42501" && raw && !DENIED_TEXT.test(raw) && !/relation|table|column/i.test(raw)) {
    return raw.replace(/^.*?ERROR:\s*/, "");
  }
  switch (refusalCode({ ...err, hint: null, details: null })) {
    case "FORBIDDEN": return DENIED;
    case "DUPLICATE": return DUPLICATE;
    case "GONE": return GONE;
    case "INVALID": return INVALID;
    default: return GENERIC;
  }
}

/** The body of a refusal from the money functions (money, razorpay). */
export type RefusalBody = { ok: false; error: string; code: string; retryable?: true } & Record<string, unknown>;

/**
 * A refusal body. `retryable` says the same request may simply be sent again (the payment company was slow or
 * did not answer; nothing was charged or saved), so the app can offer "Try again" rather than a dead end.
 * `extra` carries an action's own fields (`configured: false`, ...); it never overrides the four above.
 */
export function refuse(message: string, code: string, opts: { retryable?: boolean; extra?: Record<string, unknown> } = {}): RefusalBody {
  return { ...(opts.extra ?? {}), ok: false, error: message, code, ...(opts.retryable ? { retryable: true as const } : {}) };
}

/** A refusal body for a database error, in plain words with its code word. */
export const refuseDb = (err: DbRefusal): RefusalBody => refuse(refusalMessage(err), refusalCode(err));

/** The sentence and code for "the payment company did not answer in time". Nothing was charged. */
export const PROVIDER_SLOW = "The payment company is slow to answer. Nothing was charged. Please try again.";
export const PROVIDER_SLOW_CODE = "PROVIDER_SLOW";

const CODE_FOR_STATUS: Record<number, string> = {
  400: "BAD_REQUEST", 401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND", 405: "BAD_REQUEST", 409: "CONFLICT",
  429: "RATE_LIMITED", 500: "SERVER_ERROR", 502: "PROVIDER_ERROR", 503: "UNAVAILABLE", 504: "PROVIDER_SLOW",
};

/**
 * Puts an older `{ error: "text", code? }` answer into the refusal shape: `ok: false`, a code word (the one given,
 * else the word for its HTTP status) and `retryable` for 429/502/503/504. A success body, or one already in shape,
 * is returned as it is. Used by the legacy money functions' `json()` so every refusal they send has one shape.
 */
export function inRefusalShape(body: unknown, status: number): unknown {
  if (status < 400 || !body || typeof body !== "object" || Array.isArray(body)) return body;
  const b = body as Record<string, unknown>;
  if (typeof b.error !== "string") return body;
  const code = typeof b.code === "string" && b.code ? b.code : CODE_FOR_STATUS[status] ?? (status >= 500 ? "SERVER_ERROR" : "BAD_REQUEST");
  const retryable = b.retryable === true || [429, 502, 503, 504].includes(status);
  return { ...b, ok: false, code, ...(retryable ? { retryable: true } : {}) };
}
