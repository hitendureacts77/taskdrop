import test from 'node:test';
import assert from 'node:assert/strict';
import { cancelFineNow, closeTaskText, hireFineNote, runningPromotionTaskIds } from './closeTaskText.ts';

const money = (m: number) => `₹${(m / 100).toFixed(m % 100 ? 2 : 0)}`;
const said = (r: ReturnType<typeof closeTaskText>) => r.alert.points.map((x) => x.text).join(' ');
const base = { title: 'GST invoice', funded: true, fineMinor: 4750, finePct: 5, money, refundTo: 'wallet' as const };

test('W2-3: once work has started the dialog names the 5% fine', () => {
  for (const status of ['TASK_STARTED', 'OVERDUE']) {
    const r = closeTaskText({ ...base, status });
    assert.match(said(r), /5% of the price/);
    assert.match(said(r), /₹47\.50/);
    assert.doesNotMatch(said(r), /Everything you paid/);
    assert.match(r.sub, /5% fine/);
  }
});

test('a late worker gets no fine (owner, 6 Dec): same rule as private.worker_is_late', () => {
  const now = Date.parse('2026-12-06T12:00:00Z');
  const task = { locked_minor: 100_000, funded_at: '2026-12-01T00:00:00Z', free_cancel_at: '2026-12-06T11:00:00Z' };
  for (const status of ['TASK_STARTED', 'OVERDUE']) assert.equal(cancelFineNow({ ...task, status }, 0.05, now), 0);
  // On time, or no date: the fine stays.
  assert.equal(cancelFineNow({ ...task, status: 'TASK_STARTED', free_cancel_at: '2026-12-07T00:00:00Z' }, 0.05, now), 5_000);
  assert.equal(cancelFineNow({ ...task, status: 'TASK_STARTED', free_cancel_at: null }, 0.05, now), 5_000);
  // Not started, or not paid: nothing to fine.
  assert.equal(cancelFineNow({ ...task, status: 'LOCKED' }, 0.05, now), 0);
  assert.equal(cancelFineNow({ ...task, status: 'TASK_STARTED', free_cancel_at: null, funded_at: null }, 0.05, now), 0);
  const r = closeTaskText({ ...base, status: 'OVERDUE', fineMinor: 0 });
  assert.match(said(r), /Everything you paid, service fee included/);
});

test('before work starts everything comes back', () => {
  const r = closeTaskText({ ...base, status: 'LOCKED' });
  assert.match(said(r), /Everything you paid, service fee included/);
  assert.doesNotMatch(said(r), /fine/);
});

test('an unpaid post is only taken down', () => {
  const r = closeTaskText({ ...base, funded: false, status: 'OPEN' });
  assert.match(said(r), /Nothing is charged/);
  assert.match(r.sub, /Take it down/);
  assert.doesNotMatch(r.sub, /comes back/);
});

test('W3-6: the hire note names the fine in rupees and says it applies only once work has started', () => {
  const n = hireFineNote({ fineMinor: 500, finePct: 5, money });
  assert.match(n, /before the worker starts, all of it comes back/);
  assert.match(n, /Once they have started/);
  assert.match(n, /5% fine \(₹5 on this offer\)/);
});

test('W3-6: with no fine to name the note is only the free-cancel line', () => {
  const n = hireFineNote({ fineMinor: 0, finePct: 5, money });
  assert.doesNotMatch(n, /fine/);
});

test('refund destination: source names the card or UPI, an old wallet payment names no place', () => {
  for (const status of ['TASK_STARTED', 'LOCKED']) {
    const w = closeTaskText({ ...base, status });
    assert.match(said(w), /comes back to you/);
    const s = closeTaskText({ ...base, status, refundTo: 'source' });
    assert.match(said(s), /back to the card or UPI you paid with/);
    assert.doesNotMatch(said(s), /wallet/);
  }
});

test('a running paid promotion: the dialog says it stops and its money is not refunded', () => {
  for (const x of [{ funded: false, status: 'OPEN' }, { funded: true, status: 'LOCKED' }, { funded: true, status: 'TASK_STARTED' }]) {
    const r = closeTaskText({ ...base, ...x, promotionRunning: true });
    assert.match(said(r), /Your promotion stops and its money isn’t refunded\. This can’t be undone\.$/);
  }
  assert.doesNotMatch(said(closeTaskText({ ...base, funded: false, status: 'OPEN' })), /promotion/);
  assert.equal(closeTaskText({ ...base, status: 'LOCKED', promotionRunning: true }).sub, 'Everything you paid for the task comes back, fee included');
});

test('only an active (paid, switched on) promotion counts as running', () => {
  const ids = runningPromotionTaskIds([
    { task_id: 'a', status: 'active' },
    { task_id: 'b', status: 'pending' },
    { task_id: 'c', status: 'cancelled' },
    { task_id: 'd', status: 'expired' },
  ]);
  assert.deepEqual([...ids], ['a']);
});
