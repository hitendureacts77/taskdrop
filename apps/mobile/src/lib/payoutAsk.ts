import type { MoneyMode } from '../data/api';

/**
 * Whether to ask "where should your money go?" after an offer (review B2). Only under Plan B, only when nothing
 * is set up (or the details were not accepted), and once. The offer is never held back by this: the server lets
 * it go out and only blocks the hire until the details are in.
 */
export function needsPayoutAsk(mode: Pick<MoneyMode, 'flow' | 'payee'> | null, asked: boolean): boolean {
  if (asked || mode?.flow !== 'plan_b') return false;
  return !mode.payee || mode.payee.status === 'rejected';
}
