import { PRICE_UNIT_QTY_MAX, type PriceUnit } from '@taskdrop/rules';

/**
 * A request priced per hour, day or month (owner, 2 Dec 2026), app side. The task's price (benchmark_minor) is
 * always the total; the rate is the total over the count. Pure, so it is unit tested (priceUnit.test.ts).
 * The server checks the same rules (packages/rules priceUnitProblem, migration 285).
 */

export type { PriceUnit };
export type CountedUnit = Exclude<PriceUnit, 'task'>;

/** The Budget step's choices, in order. */
export const PRICE_UNIT_CHOICES: { key: PriceUnit; label: string }[] = [
  { key: 'task', label: 'Whole task' },
  { key: 'hour', label: 'Per hour' },
  { key: 'day', label: 'Per day' },
  { key: 'month', label: 'Per month' },
];

/** The drop-down shows labels (owner video, 4 Dec 2026: "this should be a drop down"); back to the unit.
 *  Anything unknown is the whole task, the default. */
export const priceUnitLabel = (u: PriceUnit): string => PRICE_UNIT_CHOICES.find((c) => c.key === u)?.label ?? PRICE_UNIT_CHOICES[0]!.label;
export const priceUnitFromLabel = (label: string): PriceUnit => PRICE_UNIT_CHOICES.find((c) => c.label === label)?.key ?? 'task';

const SHORT: Record<CountedUnit, [string, string]> = { hour: ['hr', 'hrs'], day: ['day', 'days'], month: ['month', 'months'] };
const LONG: Record<CountedUnit, [string, string]> = { hour: ['hour', 'hours'], day: ['day', 'days'], month: ['month', 'months'] };

export const isCounted = (u: unknown): u is CountedUnit => u === 'hour' || u === 'day' || u === 'month';

/** "3 hrs", "1 day", "2 months". */
export function countShort(unit: CountedUnit, qty: number): string {
  return `${qty} ${SHORT[unit][qty === 1 ? 0 : 1]}`;
}

/** "3 hours", "1 day". */
export function countLong(unit: CountedUnit, qty: number): string {
  return `${qty} ${LONG[unit][qty === 1 ? 0 : 1]}`;
}

/** "/hr", "/day", "/month". */
export const perShort = (unit: CountedUnit) => `/${SHORT[unit][0]}`;

/** The most hours, days or months a task may be priced for. */
export const qtyMax = (unit: CountedUnit) => PRICE_UNIT_QTY_MAX[unit];

/** A typed count as the whole number it means, kept within 1 and the unit's most; null when empty. */
export function cleanQty(text: string, unit: CountedUnit): number | null {
  const digits = text.replace(/[^0-9]/g, '').slice(0, 4);
  if (!digits) return null;
  return Math.min(Math.max(Number(digits), 1), qtyMax(unit));
}

const inr = (rupees: number) => `₹${rupees.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

/**
 * The poster's own rate and count as the posted price: the rate with the top-up (whole rupees), times the count.
 * A whole-task price is the amount with the top-up, as before.
 */
export function postedPrice(p: { unit: PriceUnit; rate: number | null; qty: number | null; topUpPct: number }): {
  /** What workers see as the rate, top-up included (whole rupees); the amount itself for a whole task. */
  rate: number;
  /** The task's price in rupees: what offers, the held money and auto-hire use. */
  total: number;
} {
  const base = p.rate ?? 0;
  const rate = Math.round(base * (1 + p.topUpPct / 100));
  if (p.unit === 'task') return { rate, total: rate };
  return { rate, total: rate * (p.qty ?? 0) };
}

/** "₹200 / hour × 3 hours = ₹600", or null for a whole-task price. */
export function unitSum(unit: PriceUnit, rate: number, qty: number | null): string | null {
  if (!isCounted(unit) || !qty) return null;
  return `${inr(rate)} / ${LONG[unit][0]} × ${countLong(unit, qty)} = ${inr(rate * qty)}`;
}

/**
 * How a task's price reads to a worker, compactly: "₹200/hr · 3 hrs" for a counted price (the rate is the total
 * over the count, rounded to whole rupees), or null for a whole-task price, an old task, or anything unexpected.
 */
export function unitLine(task: { benchmark_minor: number; price_unit?: string | null; price_qty?: number | null }): string | null {
  const unit = task.price_unit;
  const qty = task.price_qty;
  if (!isCounted(unit) || typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1) return null;
  return `${inr(Math.round(task.benchmark_minor / 100 / qty))}${perShort(unit)} · ${countShort(unit, qty)}`;
}
