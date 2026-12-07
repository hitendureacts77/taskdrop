/**
 * The tab badge on My Tasks / My Work: how many things wait on the caller (account sweep, 2 Dec 2026).
 *
 * It counts the same items as the "Needs you" list on that tab (apps/mobile/src/lib/myTasksBoard.ts posterNeeds and
 * workerNeeds), so the badge and the list agree. Before, an unpaid hire showed in the poster's list but not the
 * badge, and a worker's unpaid job showed in the badge but not the list. Pure, so it is tested without a database.
 */

export type NeedTask = { id: string; status: string; funded_at: string | null; due_at: string | null; due_lapsed_at: string | null; hunt_until?: string | null };

/** What my_task_money (migration 334) says about a hire that is not paid yet. */
type UnpaidMoney = { payee?: string | null; by_invite?: boolean | null } | undefined;

/**
 * Poster: work to review, pay so the hired worker can start, offers to choose from, a date passed with no offers.
 * A Hunt's end is not a date to move. An unpaid hire is not theirs to act on while the worker's UPI is missing or an accepted invite is being collected.
 */
export function posterNeedCount(tasks: NeedTask[], hasOffers: (taskId: string) => boolean, now: number, money: Record<string, UnpaidMoney> = {}): number {
  let count = 0;
  for (const t of tasks) {
    if (t.status === "WORK_DONE") count += 1;
    else if (t.status === "LOCKED" && !t.funded_at) {
      const m = money[t.id];
      if (!m?.by_invite && m?.payee !== "missing" && m?.payee !== "checking") count += 1;
    }
    else if (t.status === "OPEN") {
      if (hasOffers(t.id)) count += 1;
      else if (t.hunt_until) continue;
      else if (t.due_at ? Date.parse(t.due_at) < now : Boolean(t.due_lapsed_at)) count += 1;
    }
  }
  return count;
}

export type NeedJob = { task_id: string; status: string; tasks: { status?: string; funded_at?: string | null } | null };
export type NeedBid = { task_id: string; tasks: { status?: string } | null };

/**
 * Worker: jobs to finish (under way), changes the customer asked for, paid jobs to start (an unpaid one is the
 * poster's move, unless it waits for this worker's UPI or bank), and the offers still waiting for an answer, which
 * are one line in the list and so one in the badge. A reported job waits on the TaskDrop team.
 */
export function workerNeedCount(jobs: NeedJob[], openBids: NeedBid[], money: Record<string, UnpaidMoney> = {}): number {
  let count = 0;
  for (const x of jobs) {
    const st = x.tasks?.status;
    if (st === "WORK_DONE" || st === "DISPUTED" || st === "COMPLETED" || st === "AUTO_COMPLETED") continue;
    if (st === "TASK_STARTED" || st === "OVERDUE" || st === "REVISION_REQUESTED" || x.status === "started") count += 1;
    else if (st === "LOCKED" && (x.tasks?.funded_at || (money[x.task_id]?.payee === "missing" && !money[x.task_id]?.by_invite))) count += 1;
  }
  const assigned = new Set(jobs.map((x) => x.task_id));
  const waiting = openBids.some((b) => b.tasks?.status === "OPEN" && !assigned.has(b.task_id));
  return count + (waiting ? 1 : 0);
}
