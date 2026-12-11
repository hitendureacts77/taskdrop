import { ApiError } from '../../lib/errors';
import { callApi } from '../../lib/gateway';
import { ACCOUNT_WRITES, NeedsAccountError, isGuestOp, needAccount } from '../../lib/guest';
import { currentUserId } from '../../lib/supabase';
import type { Tables } from '@taskdrop/db-types';
import type { TaskMoney } from '../../lib/taskMoney';

/** `money`: the recorded money of my own posts and jobs, on the My lists and the task page (migration 334). */
export type Task = Tables<'tasks'> & { money?: TaskMoney | null };
/** `once_hired`: this worker was hired on the task before, so the offer can no longer be declined or withdrawn. */
export type Bid = Tables<'bids'> & { once_hired?: boolean };
export type Assignment = Tables<'assignments'>;
export type Profile = Tables<'profiles'>;

export const myId = currentUserId;

/**
 * Signed out: a guest may make the public reads (lib/guest.ts). A write opens the
 * "Make your account" pop-up and throws; any other read fails as it always did.
 */
export async function guestGate(op: string, signedOutRead = 'Sign in first'): Promise<void> {
  if (await myId()) return;
  if (isGuestOp(op)) return;
  if (!ACCOUNT_WRITES.has(op)) throw new Error(signedOutRead);
  needAccount();
  throw new NeedsAccountError();
}

/** Ask the server to do something by name. */
export async function act<T>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  await guestGate(op);
  try {
    return await callApi<T>(op, args);
  } catch (e) {
    if (e instanceof ApiError && e.code === 'NEEDS_ACCOUNT') {
      needAccount();
      throw new NeedsAccountError();
    }
    throw e;
  }
}

/**
 * Smart search hints (chips, suggestions, next steps): never the account pop-up and never an error. A server that
 * does not know the op yet, or refuses it, just means no hints; the search itself still runs.
 */
export async function hint<T>(op: string, args: Record<string, unknown>, fallback: T): Promise<T> {
  if (!(await myId()) && !isGuestOp(op)) return fallback;
  try {
    return await callApi<T>(op, args);
  } catch {
    return fallback;
  }
}

/** Same, but signed out simply means "nothing" rather than an error. */
export async function ask<T>(op: string, args: Record<string, unknown>, signedOut: T): Promise<T> {
  if (!(await myId()) && !isGuestOp(op)) return signedOut;
  return act<T>(op, args);
}

/** Same, but any failure means "nothing": for counts, badges and other niceties. */
export async function quietly<T>(op: string, args: Record<string, unknown>, fallback: T): Promise<T> {
  try {
    return await ask<T>(op, args, fallback);
  } catch {
    return fallback;
  }
}

export const toMap = <V>(o: Record<string, V> | null | undefined) => new Map(Object.entries(o ?? {}));

// ---------------------------------------------------------------- reads ----

