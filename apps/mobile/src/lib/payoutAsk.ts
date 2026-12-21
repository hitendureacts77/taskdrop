import type { MoneyMode } from '../data/api';

/**
 * Whether to ask "where should your money go?" after an offer (review B2). Only when nothing
 * is set up (or the details were not accepted), and once. The offer is never held back by this: the server lets
 * it go out and only blocks the payment until the details are in.
 */
export function needsPayoutAsk(mode: (Pick<MoneyMode, 'payee'> & { paused?: boolean }) | null, asked: boolean): boolean {
  // M1: while payments are off there is nothing to set up, so nobody is asked (and the one ask is not used up).
  if (asked || !mode || mode.paused === true) return false;
  return !mode.payee || mode.payee.status === 'rejected';
}
