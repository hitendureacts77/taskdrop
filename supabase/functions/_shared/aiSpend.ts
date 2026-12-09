/**
 * Early warning on the shared AI day total (security pass 9 Dec 2026). Pure except for the two functions it is given,
 * so Node tests can run it.
 *
 * The caps themselves live in the database and nobody but the server can touch them (migrations 266 and 314,
 * private.day_counts): a daily cap per person, a daily cap per kind, and one daily total for the whole app
 * (setting ai_daily_cap, default 800). At the total the AI stops by itself until midnight India time and every
 * feature keeps working with its own rules. The database already puts an alert on the admin Alerts page at 80% and
 * at 100%. This adds a Sentry message at 70%, so the team hears about it by email before staff even look.
 */

/** Share of the day total at which Sentry is told. */
export const AI_SPEND_WARN_SHARE = 0.7;

/** True when `used` calls out of `cap` have reached the warning share. A missing or broken cap never warns. */
export function spendWarning(used: unknown, cap: unknown): boolean {
  if (typeof used !== "number" || typeof cap !== "number" || !Number.isFinite(used) || !Number.isFinite(cap) || cap <= 0) return false;
  return used >= Math.ceil(cap * AI_SPEND_WARN_SHARE);
}

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

/** The day (India time) the last warning went out from this instance: at most one Sentry message per instance a day. */
let warnedDay = "";

/** Test hook: forget the last warning. */
export function resetSpendWarning(): void {
  warnedDay = "";
}

const indiaDay = (now: number) => new Date(now + 5.5 * 3_600_000).toISOString().slice(0, 10);

/**
 * Reads today's total (public.ai_total_today, service role only) and calls `report` once a day when it is at 70% or
 * more. Never throws and never blocks an AI call: callers run it in the background.
 */
export async function checkAiSpend(rpc: Rpc, report: (message: string, used: number, cap: number) => unknown, now = Date.now()): Promise<boolean> {
  try {
    const day = indiaDay(now);
    if (warnedDay === day) return false;
    const { data, error } = await rpc("ai_total_today", {});
    if (error || !data || typeof data !== "object") return false;
    const { used, cap } = data as { used?: unknown; cap?: unknown };
    if (!spendWarning(used, cap)) return false;
    warnedDay = day;
    await report(`AI calls at ${Math.round(AI_SPEND_WARN_SHARE * 100)}% of today's cap`, used as number, cap as number);
    return true;
  } catch {
    return false;
  }
}
