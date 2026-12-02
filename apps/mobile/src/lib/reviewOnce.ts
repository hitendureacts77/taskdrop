/**
 * One review per person per task (owner, 2 Dec 2026; migration 284). The server refuses a second review with
 * these exact words; the review screen then shows the review that stands. Pure, tested in Node (reviewOnce.test.ts).
 */
export const ALREADY_REVIEWED = 'You already reviewed this task';

/**
 * The money words under the task on the review screen, the same figure the My tasks card shows: on the hiring
 * side it is what was paid (offer + service fee, "₹824 paid"), never the bare offer; on the earning side the
 * amount as given.
 */
export function reviewPriceLine(price: string, side: 'hire' | 'earn'): string {
  if (side === 'earn' || /\bpaid$/.test(price)) return price;
  return `${price} paid`;
}
