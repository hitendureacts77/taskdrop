import test from 'node:test';
import assert from 'node:assert/strict';
import { countOrDash, completeByDate, paymentLine, showAssignmentChip, datePassedLine, successPercent } from './taskStatusText.ts';

test('complete-by uses the target date first (B153)', () => {
  const d = completeByDate({ due_at: '2026-11-16T01:34:00Z', created_at: '2026-11-10T03:54:00Z', time_limit_minutes: 2880 });
  assert.equal(d?.toISOString(), '2026-11-16T01:34:00.000Z');
});

test('B153 / W2-6: with no target date there is no complete-by date (never created + time limit)', () => {
  assert.equal(completeByDate({ due_at: null, created_at: '2026-11-10T00:00:00Z', time_limit_minutes: 60 }), null);
  assert.equal(completeByDate({ created_at: '2026-11-10T00:00:00Z', time_limit_minutes: 60 }), null);
});

test('W2-18: counts read as a dash while loading', () => {
  assert.equal(countOrDash(0, true), '–');
  assert.equal(countOrDash(0, false), '0');
  assert.equal(countOrDash(3, false), '3');
});

test('payment line says paid once finished (B155)', () => {
  assert.equal(paymentLine({ status: 'AUTO_COMPLETED', funded_at: 'x' }, true, '₹5,047'), '₹5,047 paid');
  assert.equal(paymentLine({ status: 'COMPLETED', funded_at: 'x' }, true, '₹5,047'), '₹5,047 paid');
  assert.equal(paymentLine({ status: 'TASK_STARTED', funded_at: 'x' }, true, '₹950'), '₹950 held');
  // The work tracker already says "Paid and held": only the amount.
  assert.equal(paymentLine({ status: 'TASK_STARTED', funded_at: 'x' }, true, '₹950', true), '₹950');
  assert.equal(paymentLine({ status: 'CANCELLED', funded_at: 'x' }, true, '₹950'), '₹950 refunded');
  assert.equal(paymentLine({ status: 'LOCKED', funded_at: null }, true, '₹950'), '₹950 due');
  assert.equal(paymentLine({ status: 'OPEN', funded_at: null }, false, '₹0'), 'Paid when you accept an offer');
  assert.equal(paymentLine({ status: 'OPEN', funded_at: null, hunt_window: '2h' }, false, '₹0'), 'Paid when you accept a find');
});

test('assignment chip only while open (B158)', () => {
  assert.equal(showAssignmentChip('OPEN'), true);
  assert.equal(showAssignmentChip('COMPLETED'), false);
  assert.equal(showAssignmentChip('TASK_STARTED'), false);
});

test('an open post past its date reads "No fixed date" (plan 1.19 J); short enough for a narrow card (B165)', () => {
  for (const s of ['OPEN', 'OVERDUE']) for (const n of [0, 1, 3]) assert.ok(datePassedLine(s, n).length <= 24);
  assert.equal(datePassedLine('OPEN', 0), 'NO FIXED DATE');
  assert.equal(datePassedLine('OVERDUE', 0), 'DATE PASSED');
  assert.equal(datePassedLine('OPEN', 1), 'NO FIXED DATE · 1 OFFER');
  assert.equal(datePassedLine('OPEN', 3), 'NO FIXED DATE · 3 OFFERS');
});

test('success ignores offers still waiting (B159)', () => {
  assert.equal(successPercent(6, 1, 5), '100%');
  assert.equal(successPercent(6, 1, 0), '17%');
  assert.equal(successPercent(5, 0, 5), '–');
  assert.equal(successPercent(0, 0, 0), '–');
});

test('plan 1.36: the payment line says what was recorded', () => {
  const inr = (m: number) => `₹${m / 100}`;
  const ended = (status: string, refund_minor: number, release_minor: number) => ({ status, paid_at: 'x', charged_minor: 10300, refund_minor, release_minor });
  const line = (status: string, money: object | null, funded = true) => paymentLine({ status, funded_at: funded ? 'x' : null, money }, true, '₹103', false, inr);
  assert.equal(line('COMPLETED', ended('split', 6300, 4000)), '₹63 refunded · ₹40 to the worker');
  assert.equal(line('CANCELLED', ended('split_asked', 9800, 500)), '₹98 coming back · ₹5 to the worker');
  assert.equal(line('CANCELLED', ended('refunded', 10300, 0)), '₹103 refunded');
  assert.equal(line('COMPLETED', ended('released', 0, 9700)), '₹103 paid');
  assert.equal(line('CANCELLED', null, false), 'Nothing paid');
  // Open again after a worker left: nobody to pay.
  assert.equal(line('OPEN', ended('refunded', 10300, 0), false), 'Paid when you accept an offer');
});
