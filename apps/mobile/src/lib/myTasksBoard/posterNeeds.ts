// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { liveRound, payWait } from '../taskMoney.ts';
import type { BoardTask } from './status.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { openDatePassed, lapsedDay } from './posterStages.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { deadline, firstName } from './timeWords.ts';

export type NeedKind = 'review' | 'pay' | 'choose' | 'repost' | 'start' | 'finish' | 'offers' | 'accepted' | 'waiting';

/**
 * One row of "Needs you now": `lead` is the bold part ("Review Ravi's work"), `rest` the task's title, `hint`
 * the small line under it (a deadline in gold, a warning in coral), `action` the live button it stands for.
 */
export type Need = {
  key: string;
  kind: NeedKind;
  taskId?: string;
  lead: string;
  rest?: string;
  hint: string;
  tone: 'accent' | 'gold' | 'signal';
  action: string;
  /** The filled button (the one thing to do); the others are outlined. */
  primary: boolean;
  /** A crew post's row (lib/crewCards mergeCrewNeeds): a tap opens the crew page, where each helper is listed. */
  crewId?: string;
};

/**
 * The poster's list, most pressing first: work to review (it releases by itself), payments that hold a hired
 * worker back, offers to choose from, and posts whose date passed with no offers. Only these live states.
 */
export function posterNeeds(
  tasks: BoardTask[],
  x: {
    offersOf: (id: string) => number;
    /** The hired person's name once the app has it, else null. */
    nameOf: (id: string) => string | null;
    /** "₹463.50": what paying would cost (offer + service fee). */
    payText: (task: BoardTask) => string;
    now: number;
  },
): Need[] {
  const review: Need[] = [];
  const pay: Need[] = [];
  const choose: Need[] = [];
  const repost: Need[] = [];
  for (const task of tasks) {
    const who = firstName(x.nameOf(task.id));
    if (task.status === 'WORK_DONE') {
      review.push({
        key: 'review-' + task.id,
        kind: 'review',
        taskId: task.id,
        lead: task.hunt_until ? 'Check your find' : who ? `Review ${who}’s work` : 'Review the work',
        rest: task.title,
        hint: task.auto_complete_at ? `Auto-releases ${deadline(task.auto_complete_at)}` : `Approve it, or ${orElse(task)}`,
        tone: 'gold',
        action: task.hunt_until ? 'See the find' : 'Review the work',
        primary: true,
      });
    } else if (payWait(task) === 'pay') {
      pay.push({
        key: 'pay-' + task.id,
        kind: 'pay',
        taskId: task.id,
        lead: task.hunt_until ? `Pay ${x.payText(task)} to open the find` : `Pay ${x.payText(task)} so ${who ?? 'the worker'} can start`,
        rest: task.title,
        hint: task.hunt_until ? 'TaskDrop holds the money until you approve' : 'Contacts are shared once work starts',
        tone: 'signal',
        action: task.hunt_until ? 'Pay' : 'Pay to start',
        primary: true,
      });
    } else if (task.status === 'OPEN') {
      const n = x.offersOf(task.id);
      const passed = openDatePassed(task, x.now);
      const round = liveRound(task);
      if (round && n > 0) {
        // While invites are live the server takes no other choice: the invites page is where it goes on.
        choose.push({
          key: 'choose-' + task.id,
          kind: 'choose',
          taskId: task.id,
          lead: round === 'awaiting_payment' ? 'Pay to send your invites' : 'Your invites are out',
          rest: task.title,
          hint: round === 'awaiting_payment' ? 'Workers are told once you pay' : 'The first worker to accept gets the task',
          tone: 'accent',
          action: 'See invites',
          primary: round === 'awaiting_payment',
        });
      } else if (n > 0) {
        choose.push({
          key: 'choose-' + task.id,
          kind: 'choose',
          taskId: task.id,
          lead: `${n} ${n === 1 ? 'offer' : 'offers'} to choose from`,
          rest: task.title,
          hint: passed ? `No fixed date now${lapsedDay(task) ? ` (yours was ${lapsedDay(task)})` : ''} · each offer says when they can finish` : 'Compare and pick one',
          tone: 'accent',
          action: 'Choose an offer',
          primary: true,
        });
      } else if (passed) {
        repost.push({
          key: 'repost-' + task.id,
          kind: 'repost',
          taskId: task.id,
          lead: `Your date${lapsedDay(task) ? ` (${lapsedDay(task)})` : ''} passed: still open`,
          rest: task.title,
          hint: 'No fixed date now. Workers can still offer',
          tone: 'gold',
          action: 'Set a new date',
          primary: false,
        });
      }
    }
  }
  return [...review, ...pay, ...choose, ...repost];
}

/** What else the customer can do with sent work: a find cannot be sent back (337). */
export function orElse(task: Pick<BoardTask, 'hunt_until'>): string {
  return task.hunt_until ? 'report a problem' : 'ask for changes';
}

/** The box over a single card would only repeat it: that task's row is left out. */
export function needsBesides(items: Need[], onlyCardTaskId: string | undefined): Need[] {
  return onlyCardTaskId ? items.filter((n) => n.taskId !== onlyCardTaskId) : items;
}

