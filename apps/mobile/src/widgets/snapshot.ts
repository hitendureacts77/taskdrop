/**
 * Android home-screen widgets (docs/design/home-widgets): what the four widgets show, worked out from the app's own
 * reads. Pure, so it is unit tested (snapshot.test.ts) and shared by the app (which writes a fresh snapshot while it
 * is open) and the widget task handler (which redraws from the last snapshot, or refreshes it every 30 minutes).
 *
 * A snapshot never holds a token or anything about the session: only what the widget draws (names are first name
 * and last initial only).
 */

/** How far the Earn widgets look: the smallest reach on the Earn map (lib/mapReach.ts REACH_PRESETS). */
export const WIDGET_RADIUS_KM = 5;
/** How many open tasks the Earn widgets read (the server caps a read at 200). Hitting it is written "50+", never "50". */
export const WIDGET_TASK_LIMIT = 50;
/**
 * Rows a medium widget shows. The content area is about 110 dp high: the small grey header takes about 19, so about
 * 91 are left, and a row (title 13 + second line 11 + gap) needs about 33 even before its divider. Three rows would
 * not fully fit, so two are shown, each with room to spare.
 */
export const WIDGET_ROWS = 2;
/** Older than this, the task handler reads again before drawing (the platform's 30-minute minimum). */
export const WIDGET_STALE_MS = 25 * 60 * 1000;
/** Bump when the shape changes: parseSnapshot throws an older stored snapshot away instead of misreading it. */
export const SNAPSHOT_VERSION = 2;

export type EarnRow = { id: string; title: string; km: number | null; priceMinor: number; urgent: boolean };

export type EarnSnapshot =
  | { state: 'signedOut' }
  | { state: 'noLocation' }
  | { state: 'empty'; radiusKm: number }
  | {
      state: 'ok';
      radiusKm: number;
      /** Open tasks read near the person (at most WIDGET_TASK_LIMIT). */
      count: number;
      /** True when the read hit its cap, so the real number is higher: written "50+". */
      capped: boolean;
      urgentCount: number;
      /** The highest-paying open task read ("Top pay"; the nearest of equals). */
      top: EarnRow;
      /** Distance to the nearest open task, null when unknown. */
      nearestKm: number | null;
      /** Nearest first, urgent ones before the rest, at most WIDGET_ROWS. */
      rows: EarnRow[];
    };

/** One offer row: first name + last initial, its price, how much more than the lowest, and whether it is the lowest. */
export type OfferRow = { name: string; priceMinor: number; gapMinor: number; best: boolean };

export type HireSnapshot =
  | { state: 'signedOut' }
  | { state: 'noOffers'; taskId: string | null; taskTitle: string | null }
  | { state: 'ok'; taskId: string; taskTitle: string; count: number; lowestMinor: number; offers: OfferRow[] };

export type WidgetSnapshot = { v: typeof SNAPSHOT_VERSION; at: number; earn: EarnSnapshot; hire: HireSnapshot };

export const SIGNED_OUT: WidgetSnapshot = { v: SNAPSHOT_VERSION, at: 0, earn: { state: 'signedOut' }, hire: { state: 'signedOut' } };

// ------------------------------------------------------------------ formatting --

/** "₹2,350" from paise, in Indian grouping (12,34,567), whole rupees. Written out so it is the same on every engine. */
export function rupeesText(minor: number): string {
  const whole = Math.max(0, Math.round((Number.isFinite(minor) ? minor : 0) / 100));
  const s = String(whole);
  if (s.length <= 3) return `₹${s}`;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `₹${rest},${last3}`;
}

/** "800 m" under a kilometre (to the nearest 100 m), "1.1 km" under ten, "12 km" beyond. Empty when unknown. */
export function distanceText(km: number | null | undefined): string {
  if (km == null || !Number.isFinite(km) || km < 0) return '';
  if (km < 0.95) return `${Math.max(100, Math.round(km * 10) * 100)} m`;
  if (km < 9.95) return `${String(Math.round(km * 10) / 10)} km`;
  return `${Math.round(km)} km`;
}

/** First name and last initial only ("Ravi Kumar" -> "Ravi K."), so a widget on a shared screen names no one in full. */
export function shortName(displayName: string | null | undefined): string {
  const parts = String(displayName ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Someone';
  const first = parts[0]!.length > 14 ? `${parts[0]!.slice(0, 13)}…` : parts[0]!;
  if (parts.length === 1) return first;
  const initial = parts[parts.length - 1]!.charAt(0).toUpperCase();
  return /\p{L}/u.test(initial) ? `${first} ${initial}.` : first;
}

/** "12 tasks", "1 task", or "50+ tasks" when the read hit its cap. */
export function tasksText(count: number, capped: boolean): string {
  if (capped) return `${count}+ tasks`;
  return count === 1 ? '1 task' : `${count} tasks`;
}

/**
 * Under the Earn small widget's top-pay task: "50+ tasks nearby". Kept this short so it stays on one line in the
 * small widget (about 110 dp wide); the medium widget's rows already show what is nearest.
 */
export function earnSmallSub(s: { count: number; capped: boolean }): string {
  return `${tasksText(s.count, s.capped)} nearby`;
}

/** Under the Earn medium widget's top-pay task: "50+ tasks within 5 km". */
export const earnMediumSub = (s: { count: number; capped: boolean; radiusKm: number }) =>
  `${tasksText(s.count, s.capped)} within ${s.radiusKm} km`;

/** A row's second line: "Now · 800 m" for an urgent task, the distance for the rest. */
export function earnRowSub(row: EarnRow): string {
  const d = distanceText(row.km);
  if (!row.urgent) return d;
  return d ? `Now · ${d}` : 'Now';
}

/** The number and its word for the Hire count: 3 + "offers", 1 + "offer". */
export const offersCount = (n: number) => ({ num: String(n), word: n === 1 ? 'offer' : 'offers' });
/** "3 offers" / "1 offer" as one phrase (accessibility text). */
export const offersText = (n: number) => `${n} ${offersCount(n).word}`;
/** The Hire accent line: "Lowest offer ₹300". */
export const lowestText = (minor: number) => `Lowest offer ${rupeesText(minor)}`;
/** An offer row's second line: "Lowest price" for the cheapest, else how much more: "₹20 more". */
export function offerSub(o: OfferRow): string {
  if (o.best) return 'Lowest price';
  return o.gapMinor > 0 ? `${rupeesText(o.gapMinor)} more` : 'Same price';
}

/** The fixed words on the widgets. */
export const WIDGET_TEXT = {
  earnLabel: 'Top pay near you',
  earnRows: 'Nearest tasks',
  hireLabel: 'Offers on your task',
  hireRows: 'Lowest first',
  noOffersSub: 'Workers can still send one',
} as const;

/** The plain words for each empty state (simple English, no emoji). */
export const EMPTY_TEXT = {
  signedOut: 'Open TaskDrop to sign in',
  noLocation: 'Open TaskDrop to set your area',
  noTasks: 'No tasks near you right now',
  noOffers: 'No offers yet',
} as const;

// -------------------------------------------------------------------- fitting --

/**
 * Rough width of a text in em for Plus Jakarta Sans (digits, the rupee sign and "+" 0.6 em, comma, dot and the
 * middle dot 0.3, narrow letters 0.32, wide ones 0.85, capitals 0.68, the rest 0.56). Deliberately a little generous:
 * a widget is a picture, so a figure that does not fit is cut, and it is better to be a size smaller.
 */
export function textEm(text: string): number {
  let em = 0;
  for (const ch of text) {
    if (/[0-9₹+]/.test(ch)) em += 0.6;
    else if (ch === ',' || ch === '.' || ch === '·') em += 0.3;
    else if (ch === ' ') em += 0.28;
    else if (/[iljtfr]/.test(ch)) em += 0.32;
    else if (/[mwMW]/.test(ch)) em += 0.85;
    else if (/[A-Z]/.test(ch)) em += 0.68;
    else em += 0.56;
  }
  return em;
}

/** Estimated width in dp of a one-line text at a font size, with a 10% safety margin; spacingEm tightens (negative). */
export function textWidth(text: string, fontSize: number, spacingEm = 0): number {
  return (textEm(text) + [...text].length * spacingEm) * fontSize * 1.1;
}

/** The big figure's tracking as drawn: -1.2 at 36, about -0.033 em. */
export const BIG_SPACING_EM = -0.033;
/** Content width of a small widget and of a medium widget's left column, in dp (about 110 on the owner's phone). */
export const SMALL_TEXT_WIDTH = 110;
export const MEDIUM_LEFT_WIDTH = 132;
/** Largest and smallest size of the big figure: it is chosen from the text length so it always fits. */
export const BIG_MAX = 28;
export const BIG_MIN = 16;

/**
 * The font size for a text that must fit one line `avail` dp wide: the largest whole size from `max` down to `min`
 * whose estimated width fits, `min` when none does. For the big figure: fitSize(text, width, BIG_MAX, BIG_MIN,
 * BIG_SPACING_EM). Nothing on a widget goes under 11.
 */
export function fitSize(text: string, avail: number, max: number, min = 11, spacingEm = 0): number {
  for (let fs = Math.floor(max); fs > min; fs--) {
    if (textWidth(text, fs, spacingEm) <= avail) return fs;
  }
  return min;
}

/** Whether the text fits one line at that size. */
export const fits = (text: string, fontSize: number, avail: number, spacingEm = 0) =>
  textWidth(text, fontSize, spacingEm) <= avail;

// ------------------------------------------------------------------- building --

type NearTask = {
  id: string;
  title: string;
  benchmark_minor: number | null;
  flag?: string | null;
  km?: number | null;
};

/** Urgent first, then nearest. */
export function urgentFirst<T extends { urgent: boolean; km: number | null }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.urgent !== b.urgent) return a.urgent ? -1 : 1;
    return (a.km ?? Infinity) - (b.km ?? Infinity);
  });
}

const clip = (t: string, n = 60) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** The Earn widgets from the open tasks near the person's saved area (tasksNear). */
export function buildEarn(
  area: { lat: number; lng: number } | null,
  tasks: readonly NearTask[] | null,
  radiusKm = WIDGET_RADIUS_KM,
  limit = WIDGET_TASK_LIMIT,
): EarnSnapshot {
  if (!area) return { state: 'noLocation' };
  const list = (tasks ?? []).filter((t) => t && typeof t.id === 'string');
  if (list.length === 0) return { state: 'empty', radiusKm };
  const rows: EarnRow[] = list.map((t) => ({
    id: t.id,
    title: clip(String(t.title ?? '').trim() || 'Task'),
    km: typeof t.km === 'number' && Number.isFinite(t.km) ? t.km : null,
    priceMinor: Math.max(0, Number(t.benchmark_minor) || 0),
    urgent: t.flag === 'emergency',
  }));
  // Top pay: the highest price, the nearest of equals ("best" means highest here).
  const top = rows.reduce((best, r) =>
    r.priceMinor > best.priceMinor || (r.priceMinor === best.priceMinor && (r.km ?? Infinity) < (best.km ?? Infinity)) ? r : best,
  );
  const kms = rows.map((r) => r.km).filter((k): k is number => k != null);
  return {
    state: 'ok',
    radiusKm,
    count: rows.length,
    capped: rows.length >= limit,
    urgentCount: rows.filter((r) => r.urgent).length,
    top,
    nearestKm: kms.length ? Math.min(...kms) : null,
    rows: urgentFirst(rows).slice(0, WIDGET_ROWS),
  };
}

type MyTask = { id: string; title: string; status: string; created_at: string };

/**
 * Which of the poster's tasks the Hire widgets follow: the newest open task that has offers, else the newest open
 * task (it shows "No offers yet"), else none.
 */
export function pickHireTask(tasks: readonly MyTask[] | null, counts: ReadonlyMap<string, number>): MyTask | null {
  const open = (tasks ?? [])
    .filter((t) => t && t.status === 'OPEN')
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  return open.find((t) => (counts.get(t.id) ?? 0) > 0) ?? open[0] ?? null;
}

type Offer = { price_minor: number | null; profiles?: { display_name?: string | null } | null };

/** The Hire widgets from the followed task and its offers (listBidsForTask), lowest price first ("best" = lowest). */
export function buildHire(task: MyTask | null, offers: readonly Offer[] | null): HireSnapshot {
  if (!task) return { state: 'noOffers', taskId: null, taskTitle: null };
  const title = clip(String(task.title ?? '').trim() || 'Your task');
  const list = (offers ?? [])
    .map((o) => ({ name: shortName(o.profiles?.display_name), priceMinor: Math.max(0, Number(o.price_minor) || 0) }))
    .sort((a, b) => a.priceMinor - b.priceMinor);
  if (list.length === 0) return { state: 'noOffers', taskId: task.id, taskTitle: title };
  const lowest = list[0]!.priceMinor;
  return {
    state: 'ok',
    taskId: task.id,
    taskTitle: title,
    count: list.length,
    lowestMinor: lowest,
    offers: list.slice(0, WIDGET_ROWS).map((o, i) => ({ ...o, gapMinor: o.priceMinor - lowest, best: i === 0 })),
  };
}

/** A stored snapshot read back: anything unexpected (or from an older shape) is thrown away, so a widget never shows half a shape. */
export function parseSnapshot(raw: string | null | undefined): WidgetSnapshot | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<WidgetSnapshot> | null;
    if (!s || s.v !== SNAPSHOT_VERSION || typeof s.at !== 'number' || !s.earn || !s.hire) return null;
    if (typeof s.earn.state !== 'string' || typeof s.hire.state !== 'string') return null;
    return s as WidgetSnapshot;
  } catch {
    return null;
  }
}

export const isStale = (s: WidgetSnapshot | null, now = Date.now()) => !s || now - s.at > WIDGET_STALE_MS;

// ---------------------------------------------------------------------- links --

export type WidgetTarget =
  | { side: 'worker'; taskId: null }
  | { side: 'worker'; taskId: string }
  | { side: 'poster'; taskId: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The link a widget tap opens: <scheme>://widget/earn[/task/<id>] or <scheme>://widget/hire[/task/<id>]. */
export function widgetUri(scheme: string, target: WidgetTarget): string {
  const side = target.side === 'worker' ? 'earn' : 'hire';
  return target.taskId ? `${scheme}://widget/${side}/task/${target.taskId}` : `${scheme}://widget/${side}`;
}

/** Reads a widget link back (any app scheme: the staging app has its own). Null for every other link. */
export function parseWidgetLink(url: string | null | undefined): WidgetTarget | null {
  const m = /^[a-z][a-z0-9+.-]*:\/\/widget\/(earn|hire)(?:\/task\/([^/?#]+))?\/?(?:[?#].*)?$/i.exec(String(url ?? ''));
  if (!m) return null;
  const side = m[1]!.toLowerCase() === 'earn' ? 'worker' : 'poster';
  const id = m[2] && UUID.test(m[2]) ? m[2].toLowerCase() : null;
  if (m[2] && !id) return null;
  return side === 'worker' ? (id ? { side, taskId: id } : { side, taskId: null }) : { side, taskId: id };
}
