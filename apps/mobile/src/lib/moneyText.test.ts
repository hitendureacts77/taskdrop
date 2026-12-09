import test from 'node:test';
import assert from 'node:assert/strict';
import { EARNED_LINE, afterWorkNote, holdLine, ledgerSide, hireRefusal, waitingOnWorkerPayee } from './moneyText.ts';

test('B1: pay per task never promises a wallet, a withdraw or clearing days', () => {
  for (const words of [EARNED_LINE, afterWorkNote(3)]) {
    assert.match(words, /UPI or bank/);
    assert.doesNotMatch(words, /wallet|withdraw|clear/i);
  }
});

test('hireRefusal: the waiting message and the older refusal read in plain words', () => {
  assert.match(hireRefusal('Waiting for the worker to add their UPI or bank. You can pay as soon as they do.'), /^Waiting for the worker/);
  assert.equal(hireRefusal('This worker has not set up payments yet'), 'They need to add their UPI or bank before you can pay.');
  assert.equal(hireRefusal('Something else'), 'Something else');
});

test('waitingOnWorkerPayee: only an unpaid hire whose worker is not payable', () => {
  assert.equal(waitingOnWorkerPayee({ status: 'awaiting_payment', payee_ready: false }), true);
  assert.equal(waitingOnWorkerPayee({ status: 'awaiting_payment', payee_ready: true }), false);
  assert.equal(waitingOnWorkerPayee({ status: 'awaiting_payment' }), false);
  assert.equal(waitingOnWorkerPayee({ status: 'held', payee_ready: false }), false);
  assert.equal(waitingOnWorkerPayee(null), false);
});

test('ledgerSide: the poster pays and is refunded; everything else is the worker side (poster sweep)', () => {
  assert.equal(ledgerSide('paid'), 'poster');
  assert.equal(ledgerSide('refunded'), 'poster');
  for (const k of ['on_hold', 'released', 'fine_paid', 'hold_cancelled'] as const) assert.equal(ledgerSide(k), 'worker');
});

test('plan 1.36: a split or refund is said from the reader’s side, with the recorded amounts', () => {
  const split = { worker: '₹40', back: '₹63' };
  assert.equal(holdLine('split_asked', false, 'worker', split), '₹40 is being sent to your UPI or bank by TaskDrop');
  assert.equal(holdLine('split', false, 'poster', split), '₹63 refunded to you · ₹40 to the worker');
  assert.equal(holdLine('refunded', false, 'worker'), 'The customer was refunded');
  // A hire dropped or cancelled before paying is not "not paid in time".
  assert.doesNotMatch(holdLine('expired', false, 'poster'), /in time/);
});
