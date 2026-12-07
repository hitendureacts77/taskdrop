import type { ViewRow } from './taskRows.ts';

/**
 * "Offer results" on My work (plan 1.40 B): what came of the worker's offers, sorted into one place each.
 *
 *  - Offers received: a customer picked you and the work has not started yet, or a customer invited you and is
 *    waiting for your answer (invites first).
 *  - Not accepted: the customer picked someone else, declined your offer, or closed the task before picking.
 *  - Offers sent keeps only the offers still waiting for the customer.
 *  - A not-accepted row leaves Closed: it is never in both.
 *
 * A waiting invite comes marked by the server on the offer row (listMyBids, `invited`; migration 338 my_live_invites).
 * A declined offer has no row at all (it is deleted on the server), so it comes from the bell: the 'offer_declined'
 * notice (migration 328). No extra call.
 */

export type NoticeLite = { kind: string | null; title: string | null; body: string | null; task_id: string | null; created_at: string };

const DECLINE_TITLE = /did not pick your offer$/;
const DECLINE_BODY = /^"(.*)" · your (\S+) offer is closed/;

/** Offers the customer declined: the offer row is gone, so a row is made from the notice (title and price from its words). */
export function declinedRows(notices: readonly NoticeLite[], known: ReadonlySet<string>): ViewRow[] {
  const out: ViewRow[] = [];
  const seen = new Set(known);
  for (const n of [...notices].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))) {
    if (n.kind !== 'offer_declined' || !n.task_id || seen.has(n.task_id) || !DECLINE_TITLE.test(n.title ?? '')) continue;
    seen.add(n.task_id);
    const m = DECLINE_BODY.exec(n.body ?? '');
    const price = m?.[2] ?? '';
    out.push({
      taskId: n.task_id,
      bucket: 3,
      state: 'DECLINED',
      tone: 'neutral',
      title: m?.[1] || 'Task',
      priceLabel: price,
      priceMinor: 0,
      meta: 'The customer declined your offer',
      act: 'view',
      lost: true,
    });
  }
  return out;
}

/** A hire the worker has not started yet: picked by a customer, waiting to pay or to be started. */
export const isReceived = (row: ViewRow): boolean =>
  row.bucket === 1 && (row.state === 'WAITING ON PAYMENT' || row.state === 'ACCEPTED · SWIPE TO START');

export type WorkerLists = {
  active: ViewRow[];
  /** Offers still waiting for the customer. */
  sent: ViewRow[];
  /** Invites first, then picks. */
  received: ViewRow[];
  notAccepted: ViewRow[];
  closed: ViewRow[];
};

/**
 * The worker's rows split into the tab lists. `rows` is taskRows.workerRows. A picked task also stays in Active
 * (it is work to do); everything else is in exactly one list.
 */
export function workerLists(rows: readonly ViewRow[], notices: readonly NoticeLite[]): WorkerLists {
  const lists: WorkerLists = { active: [], sent: [], received: [], notAccepted: [], closed: [] };
  const invited: ViewRow[] = [];
  for (const row of rows) {
    if (row.bucket === 1) {
      lists.active.push(row);
      if (isReceived(row)) lists.received.push(row);
    } else if (row.bucket === 2) {
      if (row.invited) invited.push(row);
      else lists.sent.push(row);
    } else if (row.lost) lists.notAccepted.push(row);
    else lists.closed.push(row);
  }
  lists.received = [...invited, ...lists.received];
  // First: they come from the latest notices, so they are the newest, and the other rows are paged.
  lists.notAccepted.unshift(...declinedRows(notices, new Set(rows.map((r) => r.taskId).filter((x): x is string => !!x))));
  return lists;
}
