/**
 * The Emergency button (docs/design/now-button; the code keeps the "Now" names). An emergency task has the
 * task flag `'emergency'`, set only by the Emergency sheet. It is drawn red and kept on top. An ordinary
 * `'urgent'` task (due soon) is NOT red and has no badge. Pure and free of React Native, so it is unit tested.
 */
import type { Pillar } from './taskBrief';

/** Anything that carries a task's flag. */
type Flagged = { flag?: string | null; created_at?: string | null };

/** Whether a task is an emergency task (flag 'emergency'). The one test for red, the badge and "stays on top". */
export function isNowTask(task: Flagged | null | undefined): boolean {
  return task?.flag === 'emergency';
}

/** Plain "urgent" meaning (due-soon and urgent lists): an emergency counts too, so it is never filtered out. */
export function isUrgentOrEmergency(task: Flagged | null | undefined): boolean {
  return task?.flag === 'urgent' || task?.flag === 'emergency';
}

/** How long an emergency task keeps its place on top. After a day it is still red, but no longer "now" (plan 1.42). */
export const NOW_TOP_MS = 24 * 60 * 60 * 1000;

/** An emergency task posted in the last day: the ones kept on top and counted as "needs help now". */
export function isFreshNow(task: Flagged | null | undefined, now: number = Date.now()): boolean {
  if (!isNowTask(task)) return false;
  const at = task?.created_at ? Date.parse(task.created_at) : NaN;
  return !Number.isFinite(at) || now - at < NOW_TOP_MS;
}

/** How many of these are emergency tasks posted in the last day. */
export function countNow(list: readonly Flagged[], at: number = Date.now()): number {
  let n = 0;
  for (const x of list) if (isFreshNow(x, at)) n++;
  return n;
}

/** Emergency tasks of the last day first, everything else after them; the order inside each group is kept (stable). */
export function nowFirst<T extends Flagged>(list: readonly T[], at: number = Date.now()): T[] {
  const now: T[] = [];
  const rest: T[] = [];
  for (const x of list) (isFreshNow(x, at) ? now : rest).push(x);
  return now.length === 0 ? [...list] : [...now, ...rest];
}

/** "1 needs help now" / "3 need help now": the tail of a map or list count line ("" when there are none). */
export function needsHelpNow(n: number): string {
  return n > 0 ? `${n} ${n === 1 ? 'needs' : 'need'} help now` : '';
}

/** A count line with the emergency tail added: "7 tasks near you · 1 needs help now". */
export function withNowTail(line: string, n: number): string {
  return n > 0 ? `${line} · ${needsHelpNow(n)}` : line;
}

/** The line under the Earn list heading, shown only while at least one emergency task is in the list. */
export const NOW_LIST_NOTE = 'Emergency tasks are red and stay on top.';

// ------------------------------------------------------------------ the sheet ---

export type NowChoice = { key: string; label: string; category: string };

/** The seven choices on the Emergency sheet. `category` is what the task is filed under. */
export const NOW_CHOICES: readonly NowChoice[] = [
  { key: 'puncture', label: 'Puncture', category: 'Repairs & Maintenance' },
  { key: 'locked', label: 'Locked out', category: 'Home Services' },
  { key: 'jump', label: 'Jump start', category: 'Repairs & Maintenance' },
  { key: 'breakdown', label: 'Vehicle breakdown', category: 'Repairs & Maintenance' },
  { key: 'leak', label: 'Water leak', category: 'Home Services' },
  { key: 'power', label: 'Power or wiring fault', category: 'Home Services' },
  { key: 'other', label: 'Other emergency', category: 'Errands & Delivery' },
];

const EMERGENCY_WORDS = [
  'emergency', 'urgent', 'urgently', 'asap', 'immediately', 'right now', 'stuck', 'stranded', 'locked', 'lockout',
  'lost key', 'lost keys', 'lost my key', 'puncture', 'punctured', 'flat tyre', 'flat tire', 'tyre', 'breakdown',
  'broke down', 'broken down', 'not starting', "won't start", 'wont start', 'will not start', 'not start', 'battery',
  'jump start', 'tow', 'towing', 'out of fuel', 'out of petrol', 'out of diesel', 'ran out',
  'hospital', 'clinic', 'doctor', 'ambulance', 'blood', 'oxygen',
  'injured', 'injury', 'accident', 'bleeding', 'sick', 'fever', 'leak', 'leaking', 'leakage', 'burst', 'flood',
  'flooded', 'flooding', 'overflow', 'overflowing', 'short circuit', 'sparking', 'sparks', 'power cut', 'no power',
  'no electricity', 'no current', 'wiring', 'gas', 'cylinder', 'smoke', 'snake', 'lift stuck', 'jaldi', 'turant',
  'fatafat', 'abhi', 'bimar', 'aspatal', 'ventane', 'tondaraga',
];

const EMERGENCY_RE = new RegExp(
  '\\b(?:' + EMERGENCY_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|') + ')\\b',
  'i',
);

/** Whether the words read as something that cannot wait (stops ordinary tasks being posted as emergencies). */
export function looksLikeEmergency(text: string): boolean {
  return EMERGENCY_RE.test(text.replace(/[\u2018\u2019]/g, "'"));
}

export const NOW_PRICE_DEFAULT = 250;
export const NOW_PRICE_STEP = 50;
export const NOW_PRICE_MIN = 50;
/** An emergency task is open for two hours. */
export const NOW_MINUTES = 120;
export const NOW_LINE_MAX = 140;

/** One step of the price stepper, never under the minimum or over `max`. */
export function stepNowPrice(price: number, dir: 1 | -1, max: number): number {
  return Math.min(max, Math.max(NOW_PRICE_MIN, price + dir * NOW_PRICE_STEP));
}

export type NowDraft = {
  title: string;
  description: string;
  category: string;
  pillar: Pillar;
};

/**
 * What the sheet posts: the title is the choice, or the typed line for "Other emergency";
 * the description is the typed line. Null when there is nothing to post yet (no choice, or "Other emergency"
 * with no words).
 */
export function nowDraft(choiceKey: string | null, line: string): NowDraft | null {
  const choice = NOW_CHOICES.find((c) => c.key === choiceKey);
  if (!choice) return null;
  const words = line.trim().replace(/\s+/g, ' ').slice(0, NOW_LINE_MAX);
  if (choice.key === 'other' && words.length < 3) return null;
  const title = choice.key === 'other' ? (words.length > 60 ? `${words.slice(0, 57).trimEnd()}...` : words) : choice.label;
  return { title, description: words, category: choice.category, pillar: 'services' /* every emergency choice is a service */ };
}
