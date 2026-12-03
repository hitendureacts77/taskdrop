import { attachPosters, getTask, listMyAssignments } from '../data/api';
import { openPostedTask, openRow, workerAssignmentRow } from './taskRows';
import { taskToFeedRow } from './openTask';
import type { NavParams, ScreenName } from '../providers/NavProvider';
import type { TaskCtx } from '../providers/AppStateProvider';

/** Money alerts the server writes without a task (migrations 100, 128): a tap opens the money page. */
const WALLET_KINDS = new Set(['payout_paid', 'payout_failed', 'wallet_refund', 'wallet']);

/** A money alert with no task (or a referral) opens the money page. */
export function opensMoneyPage(n: NotificationTarget): boolean {
  return n.kind === 'referral' || (!n.task_id && WALLET_KINDS.has(n.kind ?? ''));
}

/** What a notification (a list row or a tapped push) needs to know to open its screen. */
export type NotificationTarget = { kind?: string | null; task_id?: string | null; ticket_id?: string | null };

export type OpenNotificationCtx = {
  userId: string | null;
  go: (s: ScreenName, p?: NavParams) => void;
  flash: (m: string) => void;
  setMode: (m: 'poster' | 'worker') => void;
  setOpenTask: (t: TaskCtx | null) => void;
  startedOf: (title: string) => boolean;
};

/** Opens the screen a notification is about. Shared by the Notifications list and push taps. */
export async function openNotification(n: NotificationTarget, ctx: OpenNotificationCtx): Promise<void> {
  const { userId, go, flash, setMode, setOpenTask, startedOf } = ctx;
  if (n.ticket_id) return go('ticket', { ticketId: n.ticket_id });
  // Money alerts with no task (a payout sent or failed, a refund to the wallet) open the money page.
  if (opensMoneyPage(n)) return go('wallet');
  if (n.kind === 'feedback') return go('ideas');
  if (!n.task_id || !userId) return;
  if (n.kind === 'message') return go('chat', { taskId: n.task_id });
  // The poster's promotion alerts open its results; the mode follows what was promoted (a service is Earn blue).
  if (n.kind === 'promotion_live' || n.kind === 'promotion_paused' || n.kind === 'promotion_ended') {
    const promoted = await getTask(n.task_id).catch(() => null);
    if (promoted) setMode(promoted.kind === 'service' ? 'worker' : 'poster');
    return go('promote', { taskId: n.task_id, results: true });
  }
  // The task and my assignments do not depend on each other, so they load together (one wait, not two).
  const [task, assignments] = await Promise.all([
    getTask(n.task_id).catch(() => null),
    listMyAssignments(userId).catch(() => []),
  ]);
  if (!task) return flash('That task is no longer available');
  // Your own request: its page, with quotes, progress and the worker.
  if (task.poster_id === userId) {
    setMode('poster');
    return openPostedTask(task, go, { offers: n.kind === 'quote' });
  }
  // Work you're doing: straight to where it stands (start, in progress, waiting on approval...).
  // Otherwise the post itself.
  setMode('worker');
  const mine = assignments.find((a) => a.task_id === task.id);
  if (mine) return openRow(workerAssignmentRow(mine), { go, flash, setOpenTask, startedOf });
  const [withPoster] = await attachPosters([task]);
  go('taskDetail', { row: taskToFeedRow(withPoster!) });
}
