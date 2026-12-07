import type { MoneyLedgerRow } from '../data/api';

/**
 * What a customer spent: each payment for a task, less what was refunded for that task (a full refund leaves
 * nothing). Newest first, like the money record it is read from. Pure, tested in Node (spending.test.ts).
 */
export function spentRows(rows: MoneyLedgerRow[]): MoneyLedgerRow[] {
  const back = new Map<string, number>();
  for (const r of rows) {
    if (r.kind === 'refunded' && r.task_id) back.set(r.task_id, (back.get(r.task_id) ?? 0) + r.amount_minor);
  }
  const out: MoneyLedgerRow[] = [];
  for (const r of rows) {
    if (r.kind !== 'paid') continue;
    const refund = r.task_id ? Math.min(back.get(r.task_id) ?? 0, r.amount_minor) : 0;
    if (r.task_id && refund > 0) back.set(r.task_id, (back.get(r.task_id) ?? 0) - refund);
    if (r.amount_minor > refund) out.push({ ...r, amount_minor: r.amount_minor - refund });
  }
  return out;
}
