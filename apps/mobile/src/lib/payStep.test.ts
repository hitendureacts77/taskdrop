import test from 'node:test';
import assert from 'node:assert/strict';
import { canDropHire, canTapPay, listView, offerChosenToast, openPaidTask, PAY_WAIT_MS, payButtonMode, payOutcome, payWaitExpired, releaseReady } from './payStep.ts';

test('A7: Pay is not tappable while the payment page is open or starting', () => {
  assert.equal(canTapPay(payButtonMode({ busy: true, waiting: false, stale: false })), false);
  assert.equal(canTapPay(payButtonMode({ busy: false, waiting: true, stale: false })), false);
  assert.equal(canTapPay(payButtonMode({ busy: false, waiting: false, stale: false })), true);
});

test('A7: after the wait the screen says so instead of going back to a plain Pay', () => {
  assert.equal(payButtonMode({ busy: false, waiting: false, stale: true }), 'stale');
  assert.equal(canTapPay('stale'), false);
  assert.equal(payWaitExpired(0, PAY_WAIT_MS), false);
  assert.equal(payWaitExpired(0, PAY_WAIT_MS + 1), true);
});

test('332: Pick someone else needs an unpaid hire and no payment under way', () => {
  assert.equal(canDropHire({ unpaid: true, mode: 'ready', sheetOpen: false }), true);
  assert.equal(canDropHire({ unpaid: false, mode: 'ready', sheetOpen: false }), false);
  assert.equal(canDropHire({ unpaid: true, mode: 'ready', sheetOpen: true }), false);
  for (const mode of ['starting', 'waiting', 'stale'] as const) {
    assert.equal(canDropHire({ unpaid: true, mode, sheetOpen: false }), false);
  }
});

test('A10: nothing can be released while the amount is a dash', () => {
  assert.equal(releaseReady({ loading: true, failed: false, heldMinor: 10300 }), false);
  assert.equal(releaseReady({ loading: false, failed: true, heldMinor: 10300 }), false);
  assert.equal(releaseReady({ loading: false, failed: false, heldMinor: null }), false);
  assert.equal(releaseReady({ loading: false, failed: false, heldMinor: undefined }), false);
  assert.equal(releaseReady({ loading: false, failed: false, heldMinor: 0 }), false);
  assert.equal(releaseReady({ loading: false, failed: false, heldMinor: Number.NaN }), false);
  assert.equal(releaseReady({ loading: false, failed: false, heldMinor: 10300 }), true);
});

test('A8/A9: a failed list is an error, not an empty list', () => {
  assert.equal(listView(null, false), 'loading');
  assert.equal(listView(null, true), 'failed');
  assert.equal(listView([], true), 'failed');
  assert.equal(listView([], false), 'empty');
  // A later failure keeps rows that loaded before.
  assert.equal(listView([1], true), 'list');
});

test('A6: under Plan B nobody "is hired" before the money is held', () => {
  const planB = offerChosenToast('Maya', true);
  assert.doesNotMatch(planB, /hired/i);
  assert.match(planB, /Pay/);
  assert.match(offerChosenToast('Maya', false), /Maya is hired/);
});

test('poster sweep: the Pay screen understands every hold state, not only held', () => {
  assert.equal(payOutcome('held'), 'held');
  assert.equal(payOutcome('release_asked'), 'held');
  assert.equal(payOutcome('expired'), 'ended');
  assert.equal(payOutcome(null), 'ended');
  assert.equal(payOutcome('refund'), 'refunding');
  assert.equal(payOutcome('refund_asked'), 'refunding');
  assert.equal(payOutcome('refunded'), 'refunding');
  assert.equal(payOutcome('amount_mismatch'), 'checking');
  assert.equal(payOutcome('awaiting_payment'), 'open');
});

test('after a payment nothing from before it is left for Back (recordings, 4 Dec 2026)', () => {
  // Both navigators: reset starts over at that screen, go puts one on top.
  let stack = ['home', 'taskManage', 'compare', 'escrow'];
  openPaidTask(
    { reset: (screen) => void (stack = [screen]), go: (screen, params) => void stack.push(`${screen}:${params.taskId}`) },
    't1',
  );
  assert.deepEqual(stack, ['myTasks', 'taskManage:t1']);
});
