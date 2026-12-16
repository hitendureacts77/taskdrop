/**
 * Presence, the way a chat app shows it: someone with TaskDrop open is
 * "Active now"; otherwise they are away, for however long it has been.
 *
 * The app writes profiles.last_seen_at every minute while it is open and in
 * front (see PresenceBeat), so "within the last few minutes" means open now.
 *
 * For anyone else the server sends the time rounded: to a quarter of an hour within the last hour, to the hour before
 * that (api/lastSeen.ts, H65). So past an hour only whole hours are said: the minutes would be made up.
 */

/** Seen this recently counts as active: two missed beats of slack. */
export const ACTIVE_WINDOW_MS = 3 * 60_000;

export type Presence = { online: boolean; label: string };

export function presenceOf(lastSeen: string | null | undefined, now = Date.now()): Presence {
  if (!lastSeen) return { online: false, label: 'Not active yet' };
  const ms = now - new Date(lastSeen).getTime();
  if (ms < ACTIVE_WINDOW_MS) return { online: true, label: 'Active now' };
  const min = Math.round(ms / 60_000);
  if (min < 60) return { online: false, label: `Away · ${min} min` };
  const h = Math.floor(min / 60);
  if (h < 24) return { online: false, label: `Away · ${h}h` };
  const d = Math.floor(h / 24);
  return { online: false, label: d === 1 ? 'Last seen yesterday' : `Last seen ${d} days ago` };
}

/** The most helpers one read returns (nearReads NEAR_PEOPLE_LIMIT): a full list shows as "50+", never an exact 50. */
export const PEOPLE_READ_CAP = 50;

/** A helper count as words: "12", or "50+" when the read was full. */
export const peopleCountText = (n: number): string => (n >= PEOPLE_READ_CAP ? `${PEOPLE_READ_CAP}+` : String(n));

/** How many people are in the list, and how many of them are active now. One way of counting for every Hire Home figure. */
export function peopleCounts(list: readonly { last_seen_at?: string | null }[], now: number): { n: number; live: number } {
  return { n: list.length, live: list.filter((w) => presenceOf(w.last_seen_at, now).online).length };
}

/**
 * Hire Home's area pill off the desktop (task 1.29 E): how many workers are registered near the area, never who is
 * online. "12 workers near you", "50+ workers near you" for a full read; no number while unknown or with nobody near.
 */
export function workersNearText(n: number | null): string {
  if (!n) return 'Workers near you';
  return `${peopleCountText(n)} ${n === 1 ? 'worker' : 'workers'} near you`;
}

/** The same count cut short for a phone, so the pill stays on the area row: "19 workers" (screen readers hear the full line). */
export function workersNearShort(n: number | null): string {
  if (!n) return 'Workers';
  return `${peopleCountText(n)} ${n === 1 ? 'worker' : 'workers'}`;
}

/**
 * The same words cut short for a phone, so the pill stays on the location row (full app review J4): "4 online",
 * "12 nearby", "3 done today", "Live". Words it does not know are left as they are.
 */
export function shortLiveText(full: string): string {
  return full
    .replace(/^(\d+\+?) (?:workers? online|helpers? active) now$/, '$1 online')
    .replace(/^(\d+\+?) workers? near you$/, '$1 nearby')
    .replace(/^(\d+) done near you today$/, '$1 done today')
    .replace(/^Live near you$/, 'Live');
}

/**
 * The live pill's words, one number (owner, 28 Nov): "3 workers online now", or "12 workers near you" when nobody is
 * online, so the pill never shows a 0. Null until the read is back, or with nobody near.
 */
export function helpersLiveText(list: readonly { last_seen_at?: string | null }[] | null, now: number): string | null {
  if (list === null) return null;
  const { n, live } = peopleCounts(list, now);
  if (n === 0) return null;
  if (live > 0) return `${live} ${live === 1 ? 'worker' : 'workers'} online now`;
  return `${peopleCountText(n)} ${n === 1 ? 'worker' : 'workers'} near you`;
}
