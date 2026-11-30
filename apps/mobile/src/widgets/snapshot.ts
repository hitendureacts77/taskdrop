/**
 * Android home-screen widgets (docs/design/home-widgets): what the four widgets show, worked out from the app's own
 * reads. Pure, so it is unit tested (snapshot.test.ts) and shared by the app (which writes a fresh snapshot while it
 * is open) and the widget task handler (which redraws from the last snapshot, or refreshes it every 30 minutes).
 *
 * A snapshot never holds a token or anything about the session: only what the widget draws.
 */

/** How far the Earn widgets look: the smallest reach on the Earn map (lib/mapReach.ts REACH_PRESETS). */
export const WIDGET_RADIUS_KM = 5;
/** How many open tasks the Earn total counts (the server caps a read at 200). */
export const WIDGET_TASK_LIMIT = 50;
/** Rows a medium widget has room for. */
export const WIDGET_ROWS = 3;
/** Older than this, the task handler reads again before drawing (the platform's 30-minute minimum). */
export const WIDGET_STALE_MS = 25 * 60 * 1000;

export type EarnRow = { id: string; title: string; km: number | null; priceMinor: number; urgent: boolean };

export type EarnSnapshot =
  | { state: 'signedOut' }
  | { state: 'noLocation' }
  | { state: 'empty'; radiusKm: number }
  | { state: 'ok'; radiusKm: number; count: number; urgentCount: number; totalMinor: number; rows: EarnRow[] };

export type OfferRow = { name: string; priceMinor: number; best: boolean };

export type HireSnapshot =
  | { state: 'signedOut' }
  | { state: 'noOffers'; taskId: string | null; taskTitle: string | null }
  | { state: 'ok'; taskId: string; taskTitle: string; count: number; bestMinor: number; offers: OfferRow[] };

export type WidgetSnapshot = { v: 1; at: number; earn: EarnSnapshot; hire: HireSnapshot };

export const SIGNED_OUT: WidgetSnapshot = { v: 1, at: 0, earn: { state: 'signedOut' }, hire: { state: 'signedOut' } };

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

const tasksWord = (n: number) => (n === 1 ? '1 task' : `${n} tasks`);

/**
 * The line under the Earn total: "6 tasks · 5 km", or "7 tasks · 1 urgent" when any is urgent. `urgent` is the part
 * drawn in the urgent colour (null when there is none).
 */
export function earnSubLine(s: { count: number; urgentCount: number; radiusKm: number }): { lead: string; urgent: string | null } {
  if (s.urgentCount > 0) return { lead: `${tasksWord(s.count)} · `, urgent: `${s.urgentCount} urgent` };
  return { lead: `${tasksWord(s.count)} · ${s.radiusKm} km`, urgent: null };
}

/** A row's second line: "Now · 800 m" for an urgent task, the distance for the rest. */
export function earnRowSub(row: EarnRow): string {
  const d = distanceText(row.km);
  if (!row.urgent) return d;
  return d ? `Now · ${d}` : 'Now';
}

/** "offer received" / "offers received" under the Hire count. */
export const offersWord = (n: number) => (n === 1 ? 'offer received' : 'offers received');

/** The plain words for each empty state (simple English, no emoji). */
export const EMPTY_TEXT = {
  signedOut: 'Open TaskDrop to sign in',
  noLocation: 'Open TaskDrop to set your area',
  noTasks: 'No tasks near you right now',
  noOffers: 'No offers yet',
} as const;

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

/** The Earn widgets from the open tasks near the person's saved area (tasksNear). */
export function buildEarn(
  area: { lat: number; lng: number } | null,
  tasks: readonly NearTask[] | null,
  radiusKm = WIDGET_RADIUS_KM,
): EarnSnapshot {
  if (!area) return { state: 'noLocation' };
  const list = (tasks ?? []).filter((t) => t && typeof t.id === 'string');
  if (list.length === 0) return { state: 'empty', radiusKm };
  const rows: EarnRow[] = list.map((t) => ({
    id: t.id,
    title: String(t.title ?? '').trim() || 'Task',
    km: typeof t.km === 'number' && Number.isFinite(t.km) ? t.km : null,
    priceMinor: Math.max(0, Number(t.benchmark_minor) || 0),
    urgent: t.flag === 'urgent',
  }));
  return {
    state: 'ok',
    radiusKm,
    count: rows.length,
    urgentCount: rows.filter((r) => r.urgent).length,
    totalMinor: rows.reduce((sum, r) => sum + r.priceMinor, 0),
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

/** The Hire widgets from the followed task and its offers (listBidsForTask), cheapest first. */
export function buildHire(task: MyTask | null, offers: readonly Offer[] | null): HireSnapshot {
  if (!task) return { state: 'noOffers', taskId: null, taskTitle: null };
  const title = String(task.title ?? '').trim() || 'Your task';
  const list = (offers ?? [])
    .map((o) => ({ name: shortName(o.profiles?.display_name), priceMinor: Math.max(0, Number(o.price_minor) || 0) }))
    .sort((a, b) => a.priceMinor - b.priceMinor);
  if (list.length === 0) return { state: 'noOffers', taskId: task.id, taskTitle: title };
  return {
    state: 'ok',
    taskId: task.id,
    taskTitle: title,
    count: list.length,
    bestMinor: list[0]!.priceMinor,
    offers: list.slice(0, WIDGET_ROWS).map((o, i) => ({ ...o, best: i === 0 })),
  };
}

/** A stored snapshot read back: anything unexpected counts as signed out, so a widget never shows half a shape. */
export function parseSnapshot(raw: string | null | undefined): WidgetSnapshot | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<WidgetSnapshot> | null;
    if (!s || s.v !== 1 || typeof s.at !== 'number' || !s.earn || !s.hire) return null;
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
