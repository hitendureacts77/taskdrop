import test from 'node:test';
import assert from 'node:assert/strict';
import { spentRows } from './spending.ts';
import type { MoneyLedgerRow } from '../data/api.ts';

const row = (kind: MoneyLedgerRow['kind'], task_id: string | null, amount_minor: number) =>
  ({ kind, task_id, task_title: null, amount_minor, created_at: '2026-12-01T10:00:00Z' }) as MoneyLedgerRow;

test('spending is what was paid, less what came back for the same task', () => {
  const out = spentRows([
    row('refunded', 'a', 5000),
    row('refunded', 'b', 2000),
    row('paid', 'a', 5000),
    row('paid', 'b', 9000),
    row('paid', 'c', 100),
    row('released', 'd', 700),
  ]);
  assert.deepEqual(out.map((r) => [r.task_id, r.amount_minor]), [['b', 7000], ['c', 100]]);
});

test('a task hired again after a refund counts the second payment only', () => {
  const out = spentRows([row('paid', 'a', 6000), row('refunded', 'a', 5000), row('paid', 'a', 5000)]);
  assert.equal(out.reduce((n, r) => n + r.amount_minor, 0), 6000);
});
