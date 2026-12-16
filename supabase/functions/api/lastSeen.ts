/**
 * Last seen, made coarse before it leaves the server (hole H65).
 *
 * `last_seen_at` is written every minute while the app is open. Sent as it is, it told anyone, to the second, when a
 * named person was last on their phone. The app only needs enough for its words (apps/mobile/src/lib/presence.ts):
 *
 * - seen within the last 3 minutes ("Active now"): every such person gets the same age, whatever their real one;
 * - seen within the hour: the quarter of an hour it fell in;
 * - earlier: the hour it fell in.
 *
 * Done here, on the finished answer, so no operation can forget it: lists, cards, the map, home and the guest pages
 * all pass through runOp or runGuestOp. Reads and filters inside an operation still use the exact time. A person's own
 * row keeps its exact time. `updated_at` on the same card moves with every heartbeat, so it is treated the same way.
 *
 * Pure, no Deno imports, so the tests run from Node.
 */

const MIN = 60_000;
/** The same window as the app's "Active now" (ACTIVE_WINDOW_MS in lib/presence.ts; a test keeps them equal). */
export const ACTIVE_WINDOW_MS = 3 * MIN;
/** The age an active person is given: the middle of a minute between two beats, so "Active now" lasts as long as before. */
const ACTIVE_AGE_MS = 30_000;

/** The coarse time for `iso`; null, and text that is not a date, come back as they are. */
export function coarseSeen<T>(iso: T, now: number): T | string {
  if (typeof iso !== "string") return iso;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return iso;
  const age = now - t;
  if (age < ACTIVE_WINDOW_MS) return new Date(now - ACTIVE_AGE_MS).toISOString();
  const step = age < 60 * MIN ? 15 * MIN : 60 * MIN;
  // Never lifted back into "Active now": the floor only makes it older.
  return new Date(Math.floor(t / step) * step).toISOString();
}

/**
 * `data` with every other person's last-seen time made coarse. Nothing is changed in place (some answers are shared
 * between callers, publicMemo.ts): only the rows that carry one, and what holds them, are copied.
 */
export function hideExactSeen<T>(data: T, me: string | null, now: number = Date.now()): T {
  return walk(data, me, now) as T;
}

function walk(v: unknown, me: string | null, now: number): unknown {
  if (Array.isArray(v)) {
    let out: unknown[] | null = null;
    for (let i = 0; i < v.length; i++) {
      const next = walk(v[i], me, now);
      if (next !== v[i]) (out ??= v.slice())[i] = next;
    }
    return out ?? v;
  }
  if (!v || typeof v !== "object") return v;
  const row = v as Record<string, unknown>;
  let out: Record<string, unknown> | null = null;
  for (const k of Object.keys(row)) {
    const next = walk(row[k], me, now);
    if (next !== row[k]) (out ??= { ...row })[k] = next;
  }
  if ("last_seen_at" in row && !(me !== null && row.id === me)) {
    out ??= { ...row };
    out.last_seen_at = coarseSeen(row.last_seen_at, now);
    if ("updated_at" in row) out.updated_at = coarseSeen(row.updated_at, now);
  }
  return out ?? v;
}
