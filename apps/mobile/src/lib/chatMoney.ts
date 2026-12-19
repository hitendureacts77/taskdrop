/**
 * The money line under the task title in a chat (19 Dec, 1.19 row T). It said "held safely" before the
 * customer had paid. Now the words follow the real hold status (docs/design/plan-b-money/DESIGN.md):
 * "held safely" only while the money is held. One fact per line; no React Native imports.
 */
import type { TaskHoldStatus } from '../data/api';

const HELD: ReadonlySet<TaskHoldStatus> = new Set(['held', 'release_asked', 'refund_asked', 'split_asked']);

/** `amount` is what the poster pays (poster side) or what the worker earns (worker side), already formatted. */
export function chatMoneyLine(
  status: TaskHoldStatus | null | undefined,
  iAmPoster: boolean | null,
  amount: string | null,
): string | null {
  if (!status || !amount) return null;
  const worker = iAmPoster === false;
  const lead = worker ? `You earn ${amount}` : amount;
  if (HELD.has(status)) return `${lead} · held safely`;
  switch (status) {
    case 'awaiting_payment':
      return worker ? `${lead} · waiting for payment` : `${lead} · not paid yet`;
    case 'released':
      return worker ? `You earned ${amount} · paid` : `${amount} · paid out`;
    case 'refunded':
      return `${amount} · refunded`;
    case 'split':
      return `${amount} · split`;
    case 'expired':
      return `${amount} · not paid, hire ended`;
    default:
      return null;
  }
}
