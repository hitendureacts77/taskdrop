import { distanceKm } from '@taskdrop/rules';

/**
 * What a worker's service page says about the worker and the listing (owner, 2 Dec 2026): rate, delivery, area,
 * distance, jobs done and rating, last seen. A service is not a request, so nothing here is a poster stat
 * ("1 request posted") and nothing is a place put in a jobs row. Pure, tested in Node (serviceFacts.test.ts).
 */

/** "~1 day", "~2 days": the listing's delivery time, as the list card says it. Null when the listing sets none. */
export function deliveryIn(minutes: number | null | undefined): string | null {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) return null;
  const days = Math.max(1, Math.round(minutes / 1440));
  return days === 1 ? '~1 day' : `~${days} days`;
}

/**
 * How far a service is. A service's pin is rounded to about a kilometre, so "50 m" would claim more than is known:
 * anything under a kilometre reads "Within 1 km". Null when either side has no place (the row is then left out,
 * never "Not shared"); a remote service is told apart by the caller.
 */
export function serviceDistance(
  me: { lat: number | null | undefined; lng: number | null | undefined },
  there: { lat: number | null | undefined; lng: number | null | undefined },
): string | null {
  const km = distanceKm({ lat: me.lat ?? null, lng: me.lng ?? null }, { lat: there.lat ?? null, lng: there.lng ?? null });
  if (km == null || !Number.isFinite(km)) return null;
  if (km < 1) return 'Within 1 km';
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

/** "12 jobs · ★ 4.8 (9)", "3 jobs · no reviews yet", "No jobs yet". Null while the count is not known. */
export function jobsDoneText(jobsDone: number | null | undefined, ratingAvg: number | null | undefined, ratingCount: number | null | undefined): string | null {
  if (typeof jobsDone !== 'number' || !Number.isFinite(jobsDone)) return null;
  const rated = typeof ratingCount === 'number' && ratingCount > 0 && typeof ratingAvg === 'number' && ratingAvg > 0;
  const jobs = jobsDone <= 0 ? 'No tasks yet' : jobsDone === 1 ? '1 task' : `${jobsDone} tasks`;
  if (rated) return `${jobs} · ★ ${Number(ratingAvg).toFixed(1)} (${ratingCount})`;
  return jobsDone <= 0 ? jobs : `${jobs} · no reviews yet`;
}

export type ServiceFactsInput = {
  /** The listing's rate in paise, 0 or less when none was set. */
  priceMinor: number | null | undefined;
  minutes: number | null | undefined;
  /** The area name only (never the street), or null. */
  area: string | null | undefined;
  /** The listing is remote / online (no place at all). */
  remote: boolean;
  /** Already worded by serviceDistance, or null. */
  distance: string | null;
  jobsDone: number | null | undefined;
  ratingAvg: number | null | undefined;
  ratingCount: number | null | undefined;
  /** "Active now", "Away · 12 min" (lib/presence.presenceOf), or null when the worker's profile was not read: the row then stays out. */
  lastSeenLabel: string | null;
};

export type FactRow = { label: string; value: string };

/** The rows of a service page, in order; a row with nothing true to say is left out rather than filled with "Not shared". */
export function serviceFactRows(i: ServiceFactsInput): FactRow[] {
  const rows: FactRow[] = [];
  const jobs = jobsDoneText(i.jobsDone, i.ratingAvg, i.ratingCount);
  if (jobs) rows.push({ label: 'Tasks done', value: jobs });
  const delivers = deliveryIn(i.minutes);
  if (delivers) rows.push({ label: 'Delivers in', value: delivers });
  if (i.remote) rows.push({ label: 'Where', value: 'Remote / online' });
  else if (i.area) rows.push({ label: 'Area', value: i.area });
  if (!i.remote && i.distance) rows.push({ label: 'Distance', value: i.distance });
  if (i.lastSeenLabel) rows.push({ label: 'Last seen', value: i.lastSeenLabel });
  return rows;
}

/** "From ₹450" for a listing with a rate, null for one without ("Ask for a price" is worded by the caller). */
export function fromRate(priceMinor: number | null | undefined, format: (minor: number) => string): string | null {
  return typeof priceMinor === 'number' && Number.isFinite(priceMinor) && priceMinor > 0 ? `From ${format(priceMinor)}` : null;
}

/** The first word of a name: "Lakshmi Chowdary" -> "Lakshmi". */
function firstOf(name: string): string {
  return name.trim().split(/\s+/)[0] || name.trim();
}

const GENERIC_CATEGORY = /^(?:services?|products?|local\s+(?:intel|help)|other)$/i;

export type SendTaskParams = {
  preferWorker: { id: string; name: string };
  /** Hint for the New task box, which opens empty: names the worker and the service, never copies the listing. */
  placeholder: string;
  /** The listing's category, for the post wizard to pre-select; absent when the listing has none. */
  category?: string;
};

/**
 * What "Send <worker> a task" opens the New task box with (owner, 2 Dec 2026): nothing typed (the poster says what
 * they need, not what the worker offers), the worker kept as the one to notify, a placeholder naming them and
 * the service, and the listing's category.
 */
export function sendTaskParams(worker: { id: string; name: string }, listing: { service?: string | null; category?: string | null }): SendTaskParams {
  const first = firstOf(worker.name);
  const service = (listing.service ?? '').trim().toLowerCase();
  const example = service ? `E.g. ${service} needed this week` : 'Say it in your own words';
  const out: SendTaskParams = {
    preferWorker: { id: worker.id, name: worker.name },
    placeholder: `What do you need ${first} to do? ${example}`,
  };
  // "Services" and "Products" are the group a task falls in when it has no category, not a category to pre-select.
  const category = listing.category?.trim();
  if (category && !GENERIC_CATEGORY.test(category)) out.category = category;
  return out;
}
