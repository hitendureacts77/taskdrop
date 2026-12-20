/**
 * One card for a whole crew (owner decision, 3 Dec 2026: "one card for the whole crew").
 *
 * A crew post (migration 134) is one task row per helper slot, sharing crew_id. The poster's lists used to draw
 * one card per slot, so a 4-helper job was four cards. These pure helpers fold the slots of a crew into one unit:
 * the title, "Crew · 3 of 4 hired", and the most pressing state across the helpers ("2 need you"). Tapping the
 * card opens the crew page (CrewScreen), where each helper is listed with their own job page and actions.
 * Solo posts pass through untouched. No React Native imports, so this is tested from Node (crewCards.test.ts).
 */
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { payWait, type TaskMoney } from './taskMoney.ts';
import type { Need } from './myTasksBoard';

/** The fields of a posted task these words read. */
export type CrewTask = {
  id: string;
  status: string;
  title: string;
  funded_at?: string | null;
  crew_id?: string | null;
  crew_size?: number | null;
  crew_slot?: number | null;
  /** A finished slot the customer moved to the Closed tab (migration 325). */
  poster_closed_at?: string | null;
  money?: TaskMoney | null;
};

/** Same tones as the status pill (lib/myTasksBoard PillTone). */
export type CrewTone = 'moving' | 'you' | 'problem' | 'wait' | 'closed';

export type CrewSummary = {
  crewId: string;
  size: number;
  hired: number;
  /** Slots waiting on the poster: work to review, a payment to make, offers to choose from. */
  needYou: number;
  /** "Crew · 3 of 4 hired". */
  label: string;
  /** The combined state for the pill: "2 need you", "Working", "Waiting for offers", "Completed"... */
  state: string;
  tone: CrewTone;
  /** What the helpers need, most pressing first ("1 to review · 1 to pay"), or null when nothing waits on you. */
  detail: string | null;
  /** The poster's tab the whole crew sits in (0 Open, 1 In progress, 2 Completed, 3 Closed). */
  tab: number;
};

export type PostUnit<T extends CrewTask> =
  | { kind: 'solo'; key: string; task: T }
  | { kind: 'crew'; key: string; crewId: string; lead: T; tasks: T[]; summary: CrewSummary };

const IN_PROGRESS = ['LOCKED', 'TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED', 'DISPUTED'];
const DONE = ['COMPLETED', 'AUTO_COMPLETED'];

/** The poster's tab of one slot: the same split as lib/myTasksBoard posterTabOf. */
function tabOf(status: string): number {
  if (status === 'OPEN') return 0;
  if (IN_PROGRESS.includes(status)) return 1;
  if (DONE.includes(status)) return 2;
  return 3;
}

/** The list tab of one slot: a finished slot the customer moved to Closed sits under Closed (myTasksBoard posterListTab). */
function listTabOf(task: CrewTask): number {
  const tab = tabOf(task.status);
  return tab === 2 && task.poster_closed_at ? 3 : tab;
}

type SlotNeed = 'review' | 'pay' | 'choose' | null;

function slotNeed(task: CrewTask, offers: number): SlotNeed {
  if (task.status === 'WORK_DONE') return 'review';
  if (payWait(task) === 'pay') return 'pay';
  if (task.status === 'OPEN' && offers > 0) return 'choose';
  return null;
}

/**
 * The combined card of one crew's slots. Hired = a helper was picked (in progress or done). The state is the
 * most pressing across the helpers: something waiting on you, then a problem, then work under way, then open
 * slots, then done, then closed.
 */
export function crewSummary(tasks: readonly CrewTask[], offersOf: (id: string) => number = () => 0): CrewSummary {
  const crewId = tasks.find((x) => x.crew_id)?.crew_id ?? tasks[0]?.id ?? '';
  const size = Math.max(tasks.length, ...tasks.map((x) => x.crew_size ?? 0));
  const tabs = tasks.map((x) => tabOf(x.status));
  const hired = tabs.filter((x) => x === 1 || x === 2).length;
  const counts = { review: 0, pay: 0, choose: 0 };
  for (const x of tasks) {
    const n = slotNeed(x, offersOf(x.id));
    if (n) counts[n] += 1;
  }
  const needYou = counts.review + counts.pay + counts.choose;
  const parts = [
    counts.review ? `${counts.review} to review` : null,
    counts.pay ? `${counts.pay} to pay` : null,
    counts.choose ? `${counts.choose} with offers to choose from` : null,
  ].filter((x): x is string => Boolean(x));

  const has = (s: string) => tasks.some((x) => x.status === s);
  let state: string;
  let tone: CrewTone;
  if (needYou > 0) {
    state = `${needYou} need${needYou === 1 ? 's' : ''} you`;
    tone = 'you';
  } else if (has('DISPUTED')) {
    state = 'Problem reported';
    tone = 'problem';
  } else if (has('OVERDUE')) {
    state = 'Overdue';
    tone = 'problem';
  } else if (tabs.includes(1)) {
    state = 'Working';
    tone = 'moving';
  } else if (tabs.includes(0)) {
    state = 'Waiting for offers';
    tone = 'wait';
  } else if (tabs.includes(2)) {
    state = 'Completed';
    tone = 'moving';
  } else {
    state = 'Closed';
    tone = 'closed';
  }

  // The crew sits where its most live slot is: any hired slot still going makes it In progress. Finished slots the
  // customer moved to Closed count as closed here only (the state above still says Completed).
  const listTabs = tasks.map(listTabOf);
  const tab = listTabs.includes(1) ? 1 : listTabs.includes(0) ? 0 : listTabs.includes(2) ? 2 : 3;

  return { crewId, size, hired, needYou, label: `Crew · ${hired} of ${size} hired`, state, tone, detail: parts.length ? parts.join(' · ') : null, tab };
}

/**
 * The poster's list as cards: solo posts as they are, each crew once (at the place of its first slot, its slots
 * in slot order). Order is otherwise kept.
 */
export function groupPosts<T extends CrewTask>(tasks: readonly T[], offersOf: (id: string) => number = () => 0): PostUnit<T>[] {
  const crews = new Map<string, T[]>();
  for (const x of tasks) {
    if (!x.crew_id) continue;
    const list = crews.get(x.crew_id);
    if (list) list.push(x);
    else crews.set(x.crew_id, [x]);
  }
  const out: PostUnit<T>[] = [];
  const placed = new Set<string>();
  for (const x of tasks) {
    const list = x.crew_id ? crews.get(x.crew_id) : undefined;
    if (!x.crew_id || !list) {
      out.push({ kind: 'solo', key: x.id, task: x });
      continue;
    }
    if (placed.has(x.crew_id)) continue;
    placed.add(x.crew_id);
    const slots = [...list].sort((a, b) => (a.crew_slot ?? 0) - (b.crew_slot ?? 0));
    out.push({ kind: 'crew', key: 'crew-' + x.crew_id, crewId: x.crew_id, lead: slots[0]!, tasks: slots, summary: crewSummary(slots, offersOf) });
  }
  return out;
}

/** The tab a card belongs in. */
export function unitTab(unit: PostUnit<CrewTask>): number {
  return unit.kind === 'crew' ? unit.summary.tab : listTabOf(unit.task);
}

/** Every task row a card stands for. */
export function unitTasks<T extends CrewTask>(unit: PostUnit<T>): T[] {
  return unit.kind === 'crew' ? unit.tasks : [unit.task];
}

/**
 * "Needs you now" with one row per crew: when two or more helpers of one crew need the poster, their rows become
 * one ("2 helpers need you"), placed where the most pressing of them was, opening the crew page. A crew with one
 * row keeps it as it is (it already names the step), with the crew id so it can open the crew page too.
 */
export function mergeCrewNeeds(needs: readonly Need[], crewOf: (taskId: string) => string | null | undefined): Need[] {
  const byCrew = new Map<string, Need[]>();
  for (const n of needs) {
    const c = n.taskId ? crewOf(n.taskId) : null;
    if (!c) continue;
    const list = byCrew.get(c);
    if (list) list.push(n);
    else byCrew.set(c, [n]);
  }
  const out: Need[] = [];
  const placed = new Set<string>();
  for (const n of needs) {
    const c = n.taskId ? crewOf(n.taskId) : null;
    const list = c ? byCrew.get(c) : undefined;
    if (!c || !list) {
      out.push(n);
      continue;
    }
    if (placed.has(c)) continue;
    placed.add(c);
    if (list.length === 1) {
      out.push({ ...n, crewId: c });
      continue;
    }
    const kinds = new Map<string, number>();
    for (const x of list) kinds.set(x.kind, (kinds.get(x.kind) ?? 0) + 1);
    const words: Record<string, string> = { review: 'to review', pay: 'to pay', choose: 'with offers' };
    const hint = [...kinds].map(([k, v]) => `${v} ${words[k] ?? 'waiting'}`).join(' · ');
    out.push({
      ...n,
      key: 'crew-' + c,
      crewId: c,
      lead: `${list.length} crew ${list.length === 1 ? 'worker needs' : 'workers need'} you`,
      hint: `Crew · ${hint}`,
      action: 'Open the crew',
    });
  }
  return out;
}

/** One helper's line on the crew page: where their part of the job stands, in the poster's words. */
export function slotStateLabel(status: string): string {
  switch (status) {
    case 'OPEN':
      return 'Open';
    case 'LOCKED':
      return 'Hired';
    case 'TASK_STARTED':
      return 'Working';
    case 'OVERDUE':
      return 'Overdue';
    case 'WORK_DONE':
      return 'Work sent: review it';
    case 'REVISION_REQUESTED':
      return 'Changes asked';
    case 'DISPUTED':
      return 'Problem reported';
    case 'COMPLETED':
    case 'AUTO_COMPLETED':
      return 'Done';
    default:
      return 'Closed';
  }
}
