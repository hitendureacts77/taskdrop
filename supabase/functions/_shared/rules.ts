/**
 * The money and distance rules the server needs, copied from
 * packages/rules/src/index.ts.
 *
 * A copy, because an Edge Function is bundled from supabase/functions alone
 * and cannot import the workspace package. The api function's tests assert
 * that every value and formula here still equals the package's, so the two
 * cannot drift without a failing test.
 */

export const FEES = {
  WORKER_COMMISSION_PCT: 0.1,
  POSTER_SERVICE_FEE_PCT: 0.03,
  POST_START_CANCEL_PENALTY_PCT: 0.05,
} as const;

/** One crore at most (owner, 5 Dec 2026, task 1.31 E); the database checks the same (migration 326). */
export const PRICE_LIMITS = {
  MIN_MINOR: 2000,
  MAX_MINOR: 1_000_000_000,
} as const;

export const MAX_PRICE_RUPEES = PRICE_LIMITS.MAX_MINOR / 100;

/** Whole rupees in Indian digit grouping ("1,00,00,000"); see packages/rules. */
export function indianDigits(n: number): string {
  const s = String(Math.trunc(Math.abs(n)));
  const sign = n < 0 ? "-" : "";
  if (s.length <= 3) return sign + s;
  const head = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${sign}${head},${s.slice(-3)}`;
}

export const MAX_PRICE_MESSAGE = `The most a task can be is ₹${indianDigits(MAX_PRICE_RUPEES)}`;

/** What a proof of work may hold: the same numbers as the task_proofs table constraints (B98). */
export const PROOF_LIMITS = {
  SUMMARY_MIN: 10,
  SUMMARY_MAX: 2000,
  FILES_MAX: 10,
} as const;

export const TOP_UP_PCTS = [0, 2, 3, 5, 10, 15, 20, 25] as const;

/** How a request is priced (owner, 2 Dec 2026): see packages/rules. benchmark_minor is always the total. */
export const PRICE_UNITS = ["task", "hour", "day", "month"] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];
export const PRICE_UNIT_QTY_MAX = { hour: 200, day: 90, month: 12 } as const;

export function priceUnitProblem(p: { unit: unknown; qty: unknown; rateMinor: unknown; totalMinor: number }): string | null {
  if (p.unit === "task") return p.qty == null ? null : "A whole-task price has no count";
  if (p.unit !== "hour" && p.unit !== "day" && p.unit !== "month") return "Pick how the price is counted";
  const max = PRICE_UNIT_QTY_MAX[p.unit];
  if (typeof p.qty !== "number" || !Number.isInteger(p.qty) || p.qty < 1 || p.qty > max) {
    return `Say how many ${p.unit}s, from 1 to ${max}`;
  }
  if (typeof p.rateMinor !== "number" || !Number.isInteger(p.rateMinor) || p.rateMinor < 100 || p.rateMinor % 100 !== 0) {
    return `Say the price per ${p.unit} in whole rupees`;
  }
  if (p.rateMinor * p.qty !== p.totalMinor) return `The price must be the rate per ${p.unit} times the ${p.unit}s`;
  return null;
}

export function workerNetPayout(lockedMinor: number): number {
  return Math.round(lockedMinor * (1 - FEES.WORKER_COMMISSION_PCT));
}

export function distanceKm(
  a: { lat: number | null; lng: number | null },
  b: { lat: number | null; lng: number | null },
): number | null {
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null;
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Timing windows (copy of packages/rules TIMING). */
export const TIMING = {
  REVIEW_WINDOW_DAYS: 3,
  CLEARING_PERIOD_DAYS: 7,
} as const;

/** Media constraints (copy of packages/rules MEDIA). */
export const MEDIA = {
  MAX_VIDEO_SECONDS: 60,
} as const;

/** What an offer may carry (copy of packages/rules OFFER_LIMITS). */
export const OFFER_LIMITS = {
  PITCH_MIN: 10,
  MIN_MINUTES: 1,
  MAX_MINUTES: 43_200,
} as const;

/** What a profile may list (copy of packages/rules PROFILE_LIMITS). */
export const PROFILE_LIMITS = {
  MAX_SKILLS: 8,
  MAX_LANGUAGES: 6,
} as const;
