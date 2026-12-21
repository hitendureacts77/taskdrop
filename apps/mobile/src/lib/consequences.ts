import { TIMING } from '@taskdrop/rules';
import type { IconName } from '../components/Icon';

/**
 * Plan task 1.40 A (owner, 7 Dec 2026): after a tap that changes something and before it happens, the person sees
 * what it means for them: the money, the other person, their record, and whether it can be undone.
 *
 * Every line here is a rule the server really applies (named next to it). When a rule changes in SQL, change it here.
 * Written for pay per task. Pure, tested in Node (consequences.test.ts).
 */
export type Point = { icon: IconName; text: string };

/** Spread into ConfirmDialog. */
export type AlertWords = {
  title: string;
  message?: string;
  points: Point[];
  confirmLabel: string;
  cancelLabel: string;
  icon: IconName;
  danger?: boolean;
};

const DAYS = TIMING.REVIEW_WINDOW_DAYS;
const pct = (rate: number) => `${Math.round(rate * 1000) / 10}%`;
const STARTED = ['TASK_STARTED', 'OVERDUE'];

// ---------------------------------------------------------------- the worker ---

/**
 * A hired worker leaves (cancel_task by the worker: LOCKED, TASK_STARTED, OVERDUE). No fine and no review: the cost is
 * the pay and, once started, the count on their profile (migration 340). Their old offer (or find) stays, so only the customer can put them back.
 */
export function leaveJobWords(x: { paid: boolean; started?: boolean; late?: boolean; hunt?: boolean }): AlertWords {
  const points: Point[] = [
    {
      icon: 'card',
      text: x.paid
        ? `You are not paid${x.started ? ', even for work you have already done' : ''}. The customer gets all their money back.`
        : 'The customer has not paid yet, so you get nothing and they get nothing back.',
    },
    {
      icon: 'users',
      text: x.hunt
        ? 'The customer is told and can accept another find. Your find stays in their list.'
        : 'The customer is told and the task opens again for other workers. Only they can pick you again.',
    },
    {
      icon: 'star',
      text: x.started
        ? 'There is no fine, and your rating does not change. Your profile will show that you left a task after starting.'
        : 'There is no fine, and your rating does not change.',
    },
  ];
  if (x.late) points.push({ icon: 'clock', text: 'Just need longer? Message the customer. They can give you more time.' });
  return { title: 'Leave this task?', points, confirmLabel: 'Yes, leave it', cancelLabel: 'Keep the task', icon: 'close', danger: true };
}

/** On the start page, above the swipe (start_task; the fine is cancel_task's, migration 335). */
export function startPoints(cancelRate: number): Point[] {
  return [
    { icon: 'phone', text: 'You and the customer see each other’s phone number.' },
    { icon: 'clock', text: 'The timer starts. It cannot be paused.' },
    {
      icon: 'card',
      text: `If the customer cancels while you are on time, you get ${pct(cancelRate)} of the price. If you are late, you get nothing.`,
    },
    { icon: 'close', text: 'If you leave after this, you are not paid.' },
  ];
}

/** Mark work done (mark_work_done; auto approval after the review window; the streak counts work sent by the due date). */
export function sendWorkWords(x: { pastDue: boolean }): AlertWords {
  const points: Point[] = [
    { icon: 'clock', text: `The customer has ${DAYS} days to check it. If they do not answer, it is approved and you are paid.` },
    { icon: 'chat', text: 'They can also ask for changes or report a problem. Then you wait for your pay.' },
    { icon: 'lock', text: 'You cannot leave the task after this.' },
  ];
  if (x.pastDue) points.push({ icon: 'star', text: 'The agreed date has passed, so this task ends your on-time streak.' });
  return { title: 'Send your work?', points, confirmLabel: 'Yes, mark it done', cancelLabel: 'Not yet', icon: 'check' };
}

type OfferMoney = {
  /** What the worker is paid for this price, as text. */
  net: string;
  commission: number;
  /** Auto-hire and at or under the budget: the offer itself gets the job (auto_accept_bid). */
  auto: boolean;
};

/** What sending an offer means. The customer (or auto-hire) hires on it without asking the worker again (lock_bid). */
export function offerPoints(x: OfferMoney): Point[] {
  return [
    { icon: 'card', text: `You get ${x.net} after the ${pct(x.commission)} TaskDrop fee.` },
    x.auto
      ? { icon: 'bolt', text: 'This task is auto-hire: you can be hired the moment you send this.' }
      : { icon: 'briefcase', text: 'The customer can hire you at this price without asking you again.' },
  ];
}

export function sendOfferWords(x: OfferMoney & { message: string; counter?: boolean; sendLabel?: string }): AlertWords {
  return {
    title: x.counter ? 'Send this counteroffer?' : 'Send this offer?',
    message: x.message,
    points: [
      ...offerPoints(x),
      x.auto
        ? { icon: 'close', text: 'If you are hired and then leave, you are not paid.' }
        : { icon: 'edit', text: 'You can change it or withdraw it until they pick someone.' },
    ],
    confirmLabel: x.sendLabel ?? 'Send offer',
    cancelLabel: 'Not yet',
    icon: 'send',
  };
}

/** Shown with the offer points while the worker has no UPI or bank yet: hiring is allowed, paying waits for it (migration 282). */
export const NO_PAYEE_POINT: Point = {
  icon: 'card',
  text: 'You can be hired now, but the customer can pay only once your UPI or bank is added. Add it from Money.',
};

/** Editing an offer behind a live invite: accept_invite refuses when the price or the finish date changed. */
export const EDIT_ENDS_INVITE: Point = {
  icon: 'bell',
  text: 'You have an invite for this task. If you change your price or finish date, you can no longer accept it.',
};

export function withdrawOfferWords(customer: string): AlertWords {
  return {
    title: 'Withdraw your offer?',
    points: [
      { icon: 'eye', text: `${customer} will not see it any more, so they cannot hire you.` },
      { icon: 'refresh', text: 'You can send a new one while the task is open.' },
    ],
    confirmLabel: 'Withdraw',
    cancelLabel: 'Keep it',
    icon: 'close',
    danger: true,
  };
}

/** accept_invite: first to accept is hired, the held payment is taken. */
export function acceptInviteWords(net: string): AlertWords {
  return {
    title: 'Take this task?',
    points: [
      { icon: 'briefcase', text: 'You are hired right away, at the price and finish date in your offer.' },
      { icon: 'card', text: `TaskDrop takes the customer’s payment and holds it. You get ${net} when the work is approved.` },
      { icon: 'close', text: 'If you leave later, you are not paid and the customer gets all their money back.' },
    ],
    confirmLabel: 'Yes, take it',
    cancelLabel: 'Not yet',
    icon: 'briefcase',
  };
}

/** decline_invite. The customer's list says "Said no thanks"; the notice itself is hidden since migration 336. */
export function declineInviteWords(): AlertWords {
  return {
    title: 'Say no to this invite?',
    points: [
      { icon: 'users', text: 'The customer sees that you said no.' },
      { icon: 'lock', text: 'You cannot accept later, unless they invite you again.' },
      { icon: 'tag', text: 'Your offer stays on the task.' },
    ],
    confirmLabel: 'Say no',
    cancelLabel: 'Go back',
    icon: 'close',
  };
}

/** remove_listing cancels the listing for good; a paid promotion is never refunded. */
export function takeDownServiceWords(): AlertWords {
  return {
    title: 'Take this service down?',
    points: [
      { icon: 'eye', text: 'Customers can no longer find it or hire you from it.' },
      { icon: 'briefcase', text: 'Tasks you already have go on as normal.' },
      { icon: 'megaphone', text: 'If you paid to promote it, that money is not refunded.' },
      { icon: 'lock', text: 'You cannot put it back. You can make a new one.' },
    ],
    confirmLabel: 'Yes, take it down',
    cancelLabel: 'Keep it',
    icon: 'close',
    danger: true,
  };
}

/** Under "Send find" (hunt finds: no edit, no withdraw, three per finder). */
export function sendFindNote(net: string, commission: number): string {
  return `The customer sees it locked until they accept. If yours is the one, you get ${net} after the ${pct(commission)} TaskDrop fee. You cannot change or take back a find.`;
}

// ---------------------------------------------------------------- the poster ---

/** In the post review page, after "nothing is paid now": what posting this kind of task sets going. */
export function postPoints(x: { auto: boolean; hunt: boolean; repeats: boolean; cancelRate: number }): Point[] {
  const out: Point[] = [];
  if (x.hunt) {
    out.push({ icon: 'lock', text: 'Once it is posted, the reward, the time and what you asked for cannot be changed.' });
    out.push({ icon: 'close', text: 'You can delete it for free until you pay for a find.' });
    return out;
  }
  if (x.auto) out.push({ icon: 'bolt', text: 'Auto-hire: the first offer that fits your budget and date is hired without asking you. You then have 3 days to pay.' });
  if (x.repeats) out.push({ icon: 'repeat', text: 'Each time it is done, the next one is posted by itself.' });
  out.push({ icon: 'close', text: cancelCostLine(x.cancelRate) });
  return out;
}

/** cancel_task by the poster, in one line. */
export function cancelCostLine(cancelRate: number): string {
  return `You can delete it for free until the worker starts. After that it costs ${pct(cancelRate)} of the price, unless they are late.`;
}

/** Under the steps in the hire question (an unpaid hire ends after 3 days: settings.plan_b_unpaid_hours, migration 408). */
export const UNPAID_HIRE_LINE = 'If you do not pay within 3 days, the hire ends and your task takes offers again.';

/** decline_offer deletes the offer and blocks a new one from that worker on this task (migration 328). */
export function declineOfferWords(name: string): AlertWords {
  return {
    title: 'Decline this offer?',
    points: [
      { icon: 'users', text: `${name} is told.` },
      { icon: 'lock', text: 'They can never send another offer on this task.' },
      { icon: 'refresh', text: 'You have 5 seconds to undo it.' },
    ],
    confirmLabel: 'Decline',
    cancelLabel: 'Keep it',
    icon: 'close',
    danger: true,
  };
}

/** "Pick someone else" while a hire is unpaid (plan_b_drop_unpaid_hire). */
export function dropHireWords(x: { name: string; hunt: boolean; label: string; keepLabel: string }): AlertWords {
  return {
    title: `${x.label}?`,
    points: [
      { icon: 'users', text: `${x.name} is told you are choosing again. Their ${x.hunt ? 'find' : 'offer'} stays in the list.` },
      { icon: 'refresh', text: x.hunt ? 'You can accept another find.' : 'Your task goes back to taking offers.' },
      { icon: 'card', text: 'Nothing is charged.' },
    ],
    confirmLabel: x.label,
    cancelLabel: x.keepLabel,
    icon: 'close',
  };
}

/** Cancel one invite (`last`: no other live invite, so the round ends) or all of them. `paid`: the money is held. */
export function cancelInviteWords(x: { name?: string; last: boolean; paid: boolean }): AlertWords {
  const one = Boolean(x.name);
  const ends = !one || x.last;
  return {
    title: one ? `Cancel the invite to ${x.name}?` : 'Cancel all invites?',
    points: [
      { icon: 'users', text: one ? 'They can no longer accept. Their offer stays in the list.' : 'No one can accept any more. Their offers stay in the list.' },
      !ends
        ? { icon: 'bell', text: 'Your other invites stay open.' }
        : { icon: 'card', text: x.paid ? 'The held money is released back to you in full.' : 'You have not paid, so nothing is charged.' },
    ],
    confirmLabel: one ? 'Cancel invite' : 'Cancel all invites',
    cancelLabel: one ? 'Keep it' : 'Keep them',
    icon: 'close',
  };
}

/** confirm_release: final, and no report is possible after it. */
export function releaseWords(x: { held: string; hunt: boolean; canAskChanges: boolean; repeats?: boolean }): AlertWords {
  const points: Point[] = [
    { icon: 'card', text: `${x.held} is held. The ${x.hunt ? 'finder' : 'worker'} is paid from it now, less the TaskDrop fee.` },
    { icon: 'lock', text: 'This is final. After it you cannot get the money back or report a problem.' },
    { icon: 'flag', text: x.canAskChanges ? 'Something wrong? Ask for changes or report a problem instead.' : 'Something wrong? Report a problem instead.' },
  ];
  if (x.repeats) points.push({ icon: 'repeat', text: 'This task repeats, so the next one is posted by itself.' });
  return { title: 'Release the payment?', points, confirmLabel: 'Yes, release payment', cancelLabel: 'Not yet', icon: 'shield' };
}

/** request_revision stops the automatic approval until the work is sent again. */
export function askChangesWords(): AlertWords {
  return {
    title: 'Send it back for changes?',
    points: [
      { icon: 'users', text: 'The worker is told and works on it again.' },
      { icon: 'card', text: `The money stays held. The ${DAYS} days to approve start again when they send the work back.` },
      { icon: 'check', text: 'You can still approve it as it is, or report a problem.' },
    ],
    confirmLabel: 'Yes, send it back',
    cancelLabel: 'Not yet',
    icon: 'refresh',
  };
}

export type DeleteTaskInput = {
  title: string;
  status: string;
  funded: boolean;
  /** What cancelling costs now, in paise (closeTaskText cancelFineNow); used only once work has started. */
  fineMinor: number;
  /** The fine as a whole percent, for the words ("5%"). */
  finePct: number;
  /** "₹47.50": how money is written on screen. */
  money: (minor: number) => string;
  /** A paid promotion is running on this post: closing stops it and its money is not refunded (owner, 3 Dec). */
  promotionRunning?: boolean;
  /** "Repeat when done" is on: the next one is posted only when this one is completed. */
  repeats?: boolean;
};

/** cancel_task by the poster, by state: open, hired and unpaid, paid, started (the fine), started and late (no fine). */
export function deleteTaskWords(x: DeleteTaskInput): AlertWords {
  const back = 'goes back to the card or UPI you paid with';
  const started = STARTED.includes(x.status);
  const points: Point[] = [];
  if (!x.funded) {
    points.push({ icon: 'card', text: 'Nothing is charged.' });
    points.push({
      icon: 'users',
      text: x.status === 'OPEN' ? 'Workers who sent an offer are told. No one can send a new one.' : 'The worker you picked is told and taken off it.',
    });
  } else {
    points.push({
      icon: 'card',
      text:
        started && x.fineMinor > 0
          ? `The worker has started, so ${x.money(x.fineMinor)} (${x.finePct}% of the price) goes to them. The rest of what you paid, service fee included, ${back}.`
          : `Everything you paid, service fee included, ${back}.`,
    });
    points.push({
      icon: 'users',
      text: started && x.fineMinor <= 0 && x.finePct > 0 ? 'The worker is told and taken off it. They are late, so they get nothing.' : 'The worker is told and taken off it.',
    });
  }
  if (x.promotionRunning) points.push({ icon: 'megaphone', text: 'Your promotion stops and its money isn’t refunded.' });
  points.push({ icon: 'lock', text: x.repeats ? 'It stops repeating, and this can’t be undone.' : 'This can’t be undone.' });
  return {
    title: 'Delete this task?',
    message: `“${x.title}”`,
    points,
    confirmLabel: 'Yes, delete',
    cancelLabel: 'Keep it',
    icon: 'close',
    danger: true,
  };
}

/** Under the date picker of an open task (set_task_due tells the workers whose offer has no finish date of its own). */
export const OPEN_DATE_NOTE = 'Workers see this date on your post. Workers who agreed to the old date are told.';

/** Under "Give more time" (set_task_due after a hire: later only; free_cancel_at moves with the date). */
export function moreTimeNote(status: string, cancelRate: number): string {
  const base = 'The worker is told the new date. You cannot move it back to an earlier one.';
  return STARTED.includes(status) ? `${base} Until then, cancelling costs ${pct(cancelRate)} of the price.` : base;
}

/** "Repeat when done" switched on. Off needs no question: nothing is lost and it can go back on. */
export function repeatOnWords(): AlertWords {
  return {
    title: 'Repeat this task?',
    points: [
      { icon: 'repeat', text: 'When it is done, the same task is posted by itself for a week later.' },
      { icon: 'card', text: 'You hire and pay for each one separately.' },
      { icon: 'refresh', text: 'You can switch it off before this one is done.' },
    ],
    confirmLabel: 'Yes, repeat it',
    cancelLabel: 'Not now',
    icon: 'repeat',
  };
}

/** "This is it" on a find: hunt accept, then the pay page (migration 337). */
export function acceptFindWords(x: { total: string; posterFee: number }): AlertWords {
  return {
    title: 'This is it?',
    points: [
      { icon: 'card', text: `You pay ${x.total} (the reward plus the ${pct(x.posterFee)} service fee). TaskDrop holds it until you approve the find.` },
      { icon: 'eye', text: 'Once it is paid, the photo, the place and the pin open and the other finds close.' },
      { icon: 'clock', text: `Then you have ${DAYS} days to approve it or report a problem. If you do neither, the finder is paid.` },
    ],
    confirmLabel: 'Yes, go to payment',
    cancelLabel: 'Go back',
    icon: 'check',
  };
}

/** The "Not it" sheet: a reason sends it at once. */
export const DECLINE_FIND_NOTE = 'Tell the finder why. You cannot change this later. They can send another find while the Hunt is on.';

// ---------------------------------------------------------------------- both ---

/** In the "Report a problem" sheet (open_dispute); its subtitle already says the payment stays on hold. */
export const REPORT_POINTS: Point[] = [
  { icon: 'users', text: 'The other person is told that a problem was reported.' },
  { icon: 'gavel', text: 'TaskDrop can pay the worker, refund the customer, or split the money.' },
  { icon: 'lock', text: 'You cannot take a report back.' },
];
