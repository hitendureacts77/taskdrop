import { ApiError } from '../../lib/errors';
import type { Enums } from '@taskdrop/db-types';
import { type Task, act } from './core';
import { moneySettle } from './payments';

/**
 * Choose an offer. `expectedPriceMinor` is the price the poster saw: the server refuses with
 * OFFER_CHANGED when the worker changed it since (isOfferChanged), so nobody is charged a price
 * they did not see. `expectedDueAt` is the offer's finish date the poster saw (null when it showed
 * none): the server refuses with OFFER_DUE_CHANGED when the worker changed it since (227).
 */
export const lockBid = (
  bidId: string,
  payoutMode: Enums<'payout_mode'> = 'one_time',
  expectedPriceMinor?: number,
  expectedDueAt?: string | null,
) =>
  act<Task>('lockBid', {
    bidId,
    payoutMode,
    ...(expectedPriceMinor == null ? null : { expectedPriceMinor }),
    ...(expectedDueAt === undefined ? null : { expectedDueAt }),
  });

/** The worker changed the offer's price or finish date after the poster looked; reload and show the new one. */
export const isOfferChanged = (e: unknown) =>
  e instanceof ApiError && (e.code === 'OFFER_CHANGED' || e.code === 'OFFER_DUE_CHANGED');
/** The message to show for a changed offer: which part changed. */
export const offerChangedMessage = (e: unknown) =>
  e instanceof ApiError && e.code === 'OFFER_DUE_CHANGED'
    ? 'The worker changed their finish time. Please look again.'
    : 'The offer changed. Please review the new price.';
export const startTask = (taskId: string) => act<Task>('startTask', { taskId });
export const markWorkDone = (taskId: string) => act<Task>('markWorkDone', { taskId });
export const confirmRelease = async (taskId: string) => {
  const task = await act<Task>('confirmRelease', { taskId });
  moneySettle(taskId); // release the worker's share at once (fire and forget)
  return task;
};
export const requestRevision = (taskId: string, note?: string) =>
  act<Task>('requestRevision', { taskId, note: note?.trim() || null });
export const cancelTask = async (taskId: string, reason?: string) => {
  const task = await act<Task>('cancelTask', { taskId, reason: reason?.trim() || null });
  moneySettle(taskId); // refund (or split) at once (fire and forget)
  return task;
};
export const dropUnpaidHire = (taskId: string) => act<Task>('dropUnpaidHire', { taskId });
export const openDispute = (taskId: string, reason?: string) =>
  act<Task>('openDispute', { taskId, reason: reason?.trim() || null });
export const submitReview = (taskId: string, rating: number, comment?: string) =>
  act<unknown>('submitReview', { taskId, rating, comment: comment?.trim() ? comment.trim() : null });

