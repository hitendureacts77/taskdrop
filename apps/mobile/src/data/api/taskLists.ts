import type { ListPart } from '../../lib/pagedPast';
import { type Task, type Bid, type Assignment, type Profile, act, toMap } from './core';

/** What a post is: a poster's request for work, or a worker's listed service. */
export type TaskKind = 'request' | 'service';

/** The kind of post each mode browses. */
export const kindFor = (mode: 'worker' | 'poster'): TaskKind => (mode === 'worker' ? 'request' : 'service');

export const listOpenTasks = (limit = 30, kind: TaskKind = 'request') =>
  act<Task[]>('listOpenTasks', { limit, kind });

// With no `page`, the whole list. The My screens ask for the live rows and for history a page at a time (lib/pagedPast).
export const listMyTasks = (_userId: string, kind: TaskKind = 'request', page?: ListPart) =>
  act<Task[]>('listMyTasks', { kind, ...page });

/** `hired`: on a page of history, a hire of mine covers this offer. */
/** `invited`: a customer invited me on this offer and waits for my answer (invite_minor: the price they saw). */
export type MyBid = Bid & { tasks: Task | null; hired?: boolean; invited?: boolean; invite_minor?: number | null; invite_expires_at?: string | null };
export const listMyBids = (_userId: string, page?: ListPart) => act<MyBid[]>('listMyBids', { ...page });

/** `bids`: with a page asked for, my own offer's price. */
export type MyAssignment = Assignment & { tasks: Task | null; bids?: { price_minor: number } | null };
export const listMyAssignments = (_userId: string, page?: ListPart) => act<MyAssignment[]>('listMyAssignments', { ...page });

/** The numbers on the history tabs, before their pages are all loaded. */
export const myPastCounts = <S extends 'poster' | 'worker'>(side: S) =>
  act<S extends 'poster' ? { completed: number; closed: number } : { closed: number; saved: number | null }>('myPastCounts', { side });

/** An offer with its worker; `worker_jobs_done` is their finished, paid tasks (null when the count did not load). */
export type BidWithWorker = Bid & { profiles: Profile | null; worker_jobs_done?: number | null };

export const listBidsForTask = (taskId: string) =>
  act<BidWithWorker[]>('listBidsForTask', { taskId });

/**
 * One offer on an open task, as any signed-in worker may see it (migration 324, V08b): no message, no ids, no
 * contacts. `mine` marks the caller's own offer.
 */
export type TaskOfferPeek = {
  price_minor: number;
  created_at: string;
  time_limit_minutes: number;
  mine: boolean;
  display_name: string | null;
  worker_rating_avg: number | null;
  worker_rating_count: number | null;
};
/** `total` counts every offer the caller may see; `offers` is the cheapest 30 (plus the caller's own). */
export type TaskOfferBoard = { total: number; offers: TaskOfferPeek[] };
export const listTaskOffers = async (taskId: string): Promise<TaskOfferBoard> => {
  const r = await act<TaskOfferBoard | null>('listTaskOffers', { taskId });
  return { total: Number(r?.total ?? 0), offers: Array.isArray(r?.offers) ? r!.offers : [] };
};

export async function countBidsByTask(taskIds: string[]): Promise<Map<string, number>> {
  if (taskIds.length === 0) return new Map();
  return toMap(await act<Record<string, number>>('countBidsByTask', { taskIds }));
}

