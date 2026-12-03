/**
 * The live strip on the sign-in page (review I2, 3 Dec 2026): three real numbers instead of made-up proof.
 * The server already leaves out any number below 3 (migration 323); this hides them again, so a bad answer can
 * never show a 0, 1 or 2. Pure, so it is unit-tested; the strip itself is components/LiveStrip.tsx.
 */

/** What the server sends (data/extras.ts LiveCounts), loosely: anything odd is treated as missing. */
export type LiveCountsLike = {
  area?: string | null;
  openTasks?: number | null;
  activeNow?: number | null;
  topPayTodayMinor?: number | null;
  at?: string | null;
} | null;

export type LiveCell = { key: 'open' | 'active' | 'top'; value: number; money: boolean; label: string };

/** Below this a number is not shown (one task or one person must never be pointed at). */
export const LIVE_MIN = 3;

const shown = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= LIVE_MIN;

/** The numbers to show, in order; empty when there is nothing worth showing. */
export function liveCells(c: LiveCountsLike): LiveCell[] {
  if (!c) return [];
  const cells: LiveCell[] = [];
  if (shown(c.openTasks)) cells.push({ key: 'open', value: Math.round(c.openTasks), money: false, label: 'open tasks' });
  if (shown(c.activeNow)) cells.push({ key: 'active', value: Math.round(c.activeNow), money: false, label: 'workers active' });
  // In rupees; the server only sends it when at least 3 tasks were posted today.
  if (shown(c.topPayTodayMinor) && c.topPayTodayMinor >= 100 * LIVE_MIN) {
    cells.push({ key: 'top', value: Math.round(c.topPayTodayMinor / 100), money: true, label: 'top pay today' });
  }
  return cells;
}

/** "127", "₹4,750" (Indian grouping). */
export function liveNumber(value: number, money: boolean): string {
  const n = Math.max(0, Math.round(value)).toLocaleString('en-IN');
  return money ? `₹${n}` : n;
}

/** The city part of a device's area label: "Madhapur, Hyderabad, Telangana" gives "Hyderabad". */
export function cityOf(label: string | null | undefined): string | null {
  const parts = (label ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  // The last part is often the state or "India"; the one before it is the city.
  const tail = parts[parts.length - 1];
  const pick = parts.length >= 2 && /^(india|[a-z ]*pradesh|telangana|karnataka|maharashtra|tamil nadu|kerala|gujarat|rajasthan|west bengal|delhi ncr|punjab|haryana|bihar|odisha|assam|goa)$/i.test(tail)
    ? parts[parts.length - 2]
    : tail;
  return pick && pick !== 'Your area' ? pick.slice(0, 30) : null;
}

/** "Live in Hyderabad" (the launch area the server matched, else the device's city), or "Live across India". */
export function liveTitle(c: LiveCountsLike, deviceLabel: string | null | undefined, askedNear: boolean): string {
  const area = c?.area?.trim();
  if (area) return `Live in ${area}`;
  if (!askedNear) return 'Live across India';
  const city = cityOf(deviceLabel);
  return city ? `Live in ${city}` : 'Live near you';
}

/** "updated just now", "updated 1 min ago", "updated 5 min ago". A missing or future time reads "just now". */
export function updatedAgo(at: string | null | undefined, now = Date.now()): string {
  const t = at ? Date.parse(at) : NaN;
  const mins = Number.isFinite(t) ? Math.floor((now - t) / 60_000) : 0;
  if (mins < 1) return 'updated just now';
  if (mins < 60) return `updated ${mins} min ago`;
  return 'updated over an hour ago';
}

/** The rough point to ask about: about 10 km, never the exact spot. */
export const roughPoint = (p: { lat: number; lng: number }) => ({ lat: Math.round(p.lat * 10) / 10, lng: Math.round(p.lng * 10) / 10 });
