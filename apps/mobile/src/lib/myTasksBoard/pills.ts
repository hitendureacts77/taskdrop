// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { liveRound } from '../taskMoney.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { type BoardTask, PAY_WAITS, payWaitWords, statusBadge } from './status.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { openDatePassed, lapsedDay } from './posterStages.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { DAYS, MONTHS, dayMonth, dueShort, firstName } from './timeWords.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { orElse } from './posterNeeds.ts';
import type { BoardRow } from './workerNeeds.ts';

/** How a status pill is drawn: moving = soft, you = ringed (waiting on you), problem = coral, wait / closed = grey. */
export type PillTone = 'moving' | 'you' | 'problem' | 'wait' | 'closed';

/** A line made of plain and bold parts ("Posted **2 h ago** · due **Sun 30 Nov**"). */
export type Bit = { t: string; b?: boolean };

/** "Sun 30 Nov". */
export function dayDate(iso: string): string {
  const d = new Date(iso);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** The meta line beside the pill: "Home Services · Nearby · Kondapur" or "Home Services · Remote". */
export function whereLine(category: string, area: string | null): string {
  if (area === 'Remote') return `${category} · Remote`;
  if (area) return `${category} · Nearby · ${area}`;
  return category;
}

/** The pill of a posted task: words from statusBadge(), except an open post says how its offers stand. */
export function posterPill(
  task: Pick<BoardTask, 'status' | 'funded_at' | 'due_at' | 'due_lapsed_at' | 'money' | 'hunt_until'>,
  offers: number,
  now: number,
): { label: string; tone: PillTone } {
  if (task.status === 'OPEN') {
    if (task.hunt_until) return { label: Date.parse(task.hunt_until) > now ? 'Hunt is on' : 'Hunt has ended', tone: 'wait' };
    const round = liveRound(task);
    if (round) return round === 'authorized' ? { label: 'Invites sent', tone: 'wait' } : { label: 'Invites not paid yet', tone: 'you' };
    if (offers > 0) return { label: `${offers} ${offers === 1 ? 'offer' : 'offers'} in`, tone: 'you' };
    // A passed date switches the post to no fixed date (plan 1.19 J): still open, waiting for offers.
    return { label: openDatePassed(task, now) ? 'No fixed date' : 'Waiting for offers', tone: 'wait' };
  }
  const b = statusBadge(task);
  if (b.tone === 'neutral') return { label: b.label, tone: task.status === 'REVISION_REQUESTED' || task.status === 'LOCKED' ? 'wait' : 'closed' };
  return { label: b.label, tone: b.tone === 'you' ? 'you' : b.tone === 'signal' ? 'problem' : 'moving' };
}

/** The date line of a posted task's card; `postedAgo` is the "2h ago" words for an open post. */
export function posterDateBits(task: BoardTask, now: number, postedAgo = ''): Bit[] {
  const due = task.due_at ? dueShort(task.due_at, now) : null;
  switch (task.status) {
    case 'OPEN': {
      const bits: Bit[] = [{ t: 'Posted ' }, { b: true, t: postedAgo || 'just now' }];
      if (task.hunt_until) return Date.parse(task.hunt_until) > now ? [...bits, { t: ' · ends ' }, { t: dueShort(task.hunt_until, now), b: true }] : bits;
      if (task.due_at && !openDatePassed(task, now)) bits.push({ t: ' · due ' }, { t: dayDate(task.due_at), b: true });
      else bits.push({ t: ' · ' }, { t: 'No fixed date', b: true });
      return bits;
    }
    case 'WORK_DONE':
      return task.auto_complete_at
        ? [{ t: 'Approve or report by ' }, { t: dayDate(task.auto_complete_at), b: true }]
        : [{ t: `Approve it, or ${orElse(task)}` }];
    case 'COMPLETED':
    case 'AUTO_COMPLETED':
      return task.completed_at ? [{ t: 'Finished ' }, { t: dayMonth(task.completed_at), b: true }] : [{ t: 'Finished' }];
    // The pill says Overdue or Problem reported; the line adds only the date it was due (else nothing).
    case 'OVERDUE':
      return due ? [{ t: 'Was due ' }, { t: due, b: true }] : [];
    case 'DISPUTED':
      return [];
    case 'LOCKED':
    case 'TASK_STARTED':
    case 'REVISION_REQUESTED': {
      if (task.hunt_until) return [{ t: task.funded_at ? 'Paid' : 'Find accepted' }];
      const bits: Bit[] = [];
      if (task.started_at) bits.push({ t: 'Started ' }, { t: dueShort(task.started_at, now), b: true });
      if (due) bits.push({ t: bits.length ? ' · due ' : 'Due ' }, { t: due, b: true });
      return bits.length ? bits : [{ t: task.funded_at ? 'Paid' : 'Hired' }];
    }
    default:
      return [{ t: 'Closed' }];
  }
}

export type CardHint = { tone: 'acc' | 'mut' | 'coral'; text: string };

/** The optional hint line of a posted task's card. */
export function posterHint(task: BoardTask, x: { offers: number; name: string | null; now: number }): CardHint | null {
  const who = firstName(x.name) ?? 'The worker';
  const wait = payWaitWords(task);
  if (wait) return { tone: 'mut', text: wait.hint(firstName(x.name) ?? 'the worker') };
  switch (task.status) {
    case 'OPEN':
      return openDatePassed(task, x.now) ? { tone: 'mut', text: datePassedNote(task, x.offers) } : null;
    case 'LOCKED':
      if (task.hunt_until) return task.funded_at ? null : { tone: 'acc', text: 'The find opens once you pay. TaskDrop holds the money until you approve.' };
      return task.funded_at ? null : { tone: 'acc', text: `${who} starts once you pay. TaskDrop holds the money until you approve.` };
    case 'WORK_DONE':
      return { tone: 'acc', text: `If you say nothing by then, it completes and ${who} is paid.` };
    case 'REVISION_REQUESTED':
      return { tone: 'mut', text: `You asked for changes. ${who} is fixing it.` };
    case 'OVERDUE':
      return { tone: 'coral', text: `${who} is still on it.` };
    case 'DISPUTED':
      return { tone: 'coral', text: 'Money stays held until TaskDrop decides.' };
    default:
      return null;
  }
}

/** The pill of a worker's row (My work): words from the row's state. */
export function workerPill(state: string, taskStatus?: string | null, wait?: BoardRow['wait']): { label: string; tone: PillTone } {
  switch (state) {
    case 'PENDING':
      return { label: 'Offer sent', tone: 'wait' };
    case 'WAITING ON PAYMENT':
      if (wait === 'upi') return { label: 'Your UPI is needed', tone: 'you' };
      if (wait === 'checking') return { label: 'Your UPI is being checked', tone: 'wait' };
      return { label: wait === 'confirming' ? PAY_WAITS.confirming.label : 'Waiting for payment', tone: 'wait' };
    case 'ACCEPTED · SWIPE TO START':
      return { label: 'You’re picked', tone: 'moving' };
    case 'ACTIVE · TIMER RUNNING':
      return taskStatus === 'OVERDUE' ? { label: 'Overdue', tone: 'problem' } : { label: 'Working', tone: 'moving' };
    case 'WORK DONE · WAITING FOR CUSTOMER':
      return taskStatus === 'REVISION_REQUESTED' ? { label: 'Changes asked', tone: 'you' } : { label: 'Waiting for approval', tone: 'wait' };
    case 'DONE · PAID':
      return { label: '✓ Paid', tone: 'moving' };
    // A reported problem is live, not closed: the same words and coral as the customer's card (1.31 row F; it read
    // "In review · taskdrop team" in closed grey).
    case 'IN REVIEW · TASKDROP TEAM':
      return { label: 'Problem reported', tone: 'problem' };
    case 'NOT SELECTED':
      return { label: 'Not picked', tone: 'closed' };
    case 'OFFER ACCEPTED':
      return { label: 'Offer accepted', tone: 'closed' };
    default: {
      const s = state.toLowerCase();
      return { label: s.charAt(0).toUpperCase() + s.slice(1), tone: 'closed' };
    }
  }
}

// ------------------------------------------------------ poster card rules -----
// One set of rules for the phone card (PosterCard) and the desktop row (PosterDeskRow), so the two cannot drift
// (owner's staging video, 2 Dec 2026).

/**
 * The note on an open post whose date passed: always names the old date and always says it is open with no fixed
 * date now, whether or not offers came in (the card's date line says "No fixed date", so the note must agree).
 */
export function datePassedNote(task: Pick<BoardTask, 'due_at' | 'due_lapsed_at'>, offers: number): string {
  const day = lapsedDay(task);
  const base = `Your date${day ? ` (${day})` : ''} passed, so it is open with no fixed date.`;
  return offers > 0 ? `${base} Each offer says when the worker can finish.` : `${base} Workers can still offer.`;
}

/** "You rated ★5": a finished task I already reviewed (one review per task, migration 284). */
export function ratedLabel(rating: number): string {
  return `You rated ★${rating}`;
}

