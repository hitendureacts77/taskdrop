/**
 * The Now button (docs/design/now-button). A "Now task" IS the existing urgent task (`flag: 'urgent'`):
 * no new flag, endpoint or migration. Every urgent task, old or new, is drawn red and kept on top.
 * Pure and free of React Native, so it is unit tested.
 */
import type { Pillar } from './taskBrief';

/** Anything that carries a task's flag. */
type Flagged = { flag?: string | null };

/** Whether a task is a Now task: marked urgent, by whoever posted it. */
export function isNowTask(task: Flagged | null | undefined): boolean {
  return task?.flag === 'urgent';
}

/** How many of these are Now tasks. */
export function countNow(list: readonly Flagged[]): number {
  let n = 0;
  for (const x of list) if (isNowTask(x)) n++;
  return n;
}

/** Now tasks first, everything else after them; the order inside each group is kept (stable). */
export function nowFirst<T extends Flagged>(list: readonly T[]): T[] {
  const now: T[] = [];
  const rest: T[] = [];
  for (const x of list) (isNowTask(x) ? now : rest).push(x);
  return now.length === 0 ? [...list] : [...now, ...rest];
}

/** "1 needs help now" / "3 need help now": the tail of a map or list count line ("" when there are none). */
export function needsHelpNow(n: number): string {
  return n > 0 ? `${n} ${n === 1 ? 'needs' : 'need'} help now` : '';
}

/** A count line with the Now tail added: "7 tasks near you · 1 needs help now". */
export function withNowTail(line: string, n: number): string {
  return n > 0 ? `${line} · ${needsHelpNow(n)}` : line;
}

/** The line under the Earn list heading, shown only while at least one Now task is in the list. */
export const NOW_LIST_NOTE = 'Now tasks are red and stay on top.';

// ------------------------------------------------------------------ the sheet ---

export type NowChoice = { key: string; label: string; category: string };

/** The six choices on the Now sheet, in the design's order. `category` is what the task is filed under. */
export const NOW_CHOICES: readonly NowChoice[] = [
  { key: 'puncture', label: 'Puncture', category: 'Repairs & Maintenance' },
  { key: 'locked', label: 'Locked out', category: 'Home Services' },
  { key: 'medicine', label: 'Urgent medicine', category: 'Errands & Delivery' },
  { key: 'jump', label: 'Jump start', category: 'Repairs & Maintenance' },
  { key: 'queue', label: 'Hold my place in a queue', category: 'Errands & Delivery' },
  { key: 'other', label: 'Something else', category: 'Errands & Delivery' },
];

/** The three chips on Hire Home (each pre-selects its choice). */
export const NOW_CHIPS: readonly string[] = ['puncture', 'locked', 'queue'];
/** Chip text, shorter than the choice where the choice is long. */
export const NOW_CHIP_LABELS: Record<string, string> = { puncture: 'Puncture', locked: 'Locked out', queue: 'Urgent pickup' };

export const NOW_PRICE_DEFAULT = 250;
export const NOW_PRICE_STEP = 50;
export const NOW_PRICE_MIN = 50;
/** A Now task is open for two hours. */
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
 * What the sheet posts: the title is the choice, or the typed line when no choice fits ("Something else");
 * the description is the typed line. Null when there is nothing to post yet (no choice, or "Something else"
 * with no words).
 */
export function nowDraft(choiceKey: string | null, line: string): NowDraft | null {
  const choice = NOW_CHOICES.find((c) => c.key === choiceKey);
  if (!choice) return null;
  const words = line.trim().replace(/\s+/g, ' ').slice(0, NOW_LINE_MAX);
  if (choice.key === 'other' && words.length < 3) return null;
  const title = choice.key === 'other' ? (words.length > 60 ? `${words.slice(0, 57).trimEnd()}...` : words) : choice.label;
  return { title, description: words, category: choice.category, pillar: 'services' /* every Now choice is a service */ };
}
