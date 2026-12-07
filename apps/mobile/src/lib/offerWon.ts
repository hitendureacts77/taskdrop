import type { ViewRow } from './taskRows.ts';

/**
 * The "You won the offer!" moment (plan 1.40 B): which hire to celebrate, once, and in which words. Pure; the host
 * (components/OfferWonHost) reads the hires, remembers what was shown, and draws it.
 */

/** Older hires never pop: they are news no longer. */
export const WON_MAX_AGE_MS = 3 * 24 * 3600 * 1000;
/** How many shown hires one account remembers on a device. */
export const WON_REMEMBER = 60;

/** The one next step, from the real state of the hire. */
export type WonStep = 'upi' | 'checking' | 'confirming' | 'pay' | 'start';

export type WonHire = {
  taskId: string;
  /** When the worker was hired (the assignment's created_at). */
  hiredAt: string;
  /** The customer's first name, when known. */
  customer: string | null;
  title: string;
  priceMinor: number;
  step: WonStep;
  /** A City Hunt find that was chosen. */
  hunt: boolean;
};

/** The next step of a hire row, or null when the work already started or ended (nothing to celebrate). */
export function wonStepOf(row: ViewRow): WonStep | null {
  if (row.bucket !== 1) return null;
  if (row.state === 'ACCEPTED · SWIPE TO START') return 'start';
  if (row.state !== 'WAITING ON PAYMENT') return null;
  if (row.wait === 'upi') return 'upi';
  if (row.wait === 'checking') return 'checking';
  // The customer already paid (an accepted invite, or a payment on its way): not waiting for them.
  if (row.wait === 'confirming') return 'confirming';
  return 'pay';
}

export const WON_STEP_WORDS: Record<WonStep, string> = {
  upi: 'Add your UPI or bank so they can pay you.',
  checking: 'Your UPI or bank is being checked.',
  confirming: 'Payment is being confirmed. You can start right after.',
  pay: 'Waiting for the customer to pay.',
  start: 'Paid. You can start now.',
};

export const WON_STEP_BUTTON: Record<WonStep, string> = {
  upi: 'Add your UPI',
  checking: 'Open task',
  confirming: 'Open task',
  pay: 'Open task',
  start: 'Open task',
};

/** What is remembered per account: a hire is the task plus the moment of hiring (a re-hire is a new win). */
export const wonKey = (h: Pick<WonHire, 'taskId' | 'hiredAt'>): string => `${h.taskId}@${h.hiredAt}`;
export const wonStoreKey = (userId: string): string => `taskdrop.won.seen.v1.${userId}`;

export function parseSeen(raw: string | null): Set<string> {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Newest kept, so the list never grows without end. */
export function serializeSeen(seen: ReadonlySet<string>): string {
  return JSON.stringify([...seen].slice(-WON_REMEMBER));
}

/** The hires still to celebrate: new enough, not shown before, newest first. */
export function wonPending(hires: readonly WonHire[], seen: ReadonlySet<string>, now: number): WonHire[] {
  return hires
    .filter((h) => {
      const at = Date.parse(h.hiredAt);
      return Number.isFinite(at) && now - at <= WON_MAX_AGE_MS && at <= now + 5 * 60000 && !seen.has(wonKey(h));
    })
    .sort((a, b) => Date.parse(b.hiredAt) - Date.parse(a.hiredAt));
}

export type WonView = {
  hire: WonHire;
  /** "and 2 more", or null. */
  moreLine: string | null;
  more: number;
  headline: string;
  who: string;
  step: string;
  button: string;
};

/** What the popup says for the newest pending hire; null when there is nothing to show. */
export function wonView(pending: readonly WonHire[]): WonView | null {
  const hire = pending[0];
  if (!hire) return null;
  const more = pending.length - 1;
  return {
    hire,
    more,
    moreLine: more > 0 ? `and ${more} more` : null,
    headline: hire.hunt ? 'Your find was chosen!' : 'You won the offer!',
    who: `${hire.customer ?? 'The customer'} ${hire.hunt ? 'chose your find' : 'picked you'}`,
    step: WON_STEP_WORDS[hire.step],
    button: WON_STEP_BUTTON[hire.step],
  };
}

/** Screens where the popup must wait: signing in and setting up, the walkthrough, and anything about paying. */
const BLOCKED = new Set([
  'splash', 'intro', 'welcome', 'signup', 'setup', 'pickUsername', 'workerSetup',
  'escrow', 'invites', 'swipe', 'wallet', 'withdraw', 'promote', 'confirm', 'compare',
]);
/** A win that was missed waits for a main screen, so it never lands over a half-written offer or a chat. */
const CALM = new Set(['home', 'explore', 'myTasks', 'profile', 'notifications']);
/** Hired this recently, the win is live news and may show on any screen that is not blocked. */
export const WON_LIVE_MS = 2 * 60 * 1000;
export const wonMayShowOn = (screen: string, live: boolean): boolean => (live ? !BLOCKED.has(screen) : CALM.has(screen));

/** The hire notices that can carry the win: seeing one arrive is the cue to look for new hires now. */
export const WIN_KINDS = new Set(['picked', 'payee_needed', 'auto_locked', 'hunt_accepted', 'invite_accepted']);
