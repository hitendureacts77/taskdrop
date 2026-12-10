import test from 'node:test';
import assert from 'node:assert/strict';
import { EARNED_LINE, PAYMENTS_OFF_REFUSAL, afterWorkNote, holdLine, isPaymentsOff, ledgerSide, hireRefusal, paymentsOff, paymentsOffCard, waitingOnWorkerPayee } from './moneyText.ts';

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

test('M1: paymentsOff is true only for paused === true', () => {
  assert.equal(paymentsOff({ paused: true }), true);
  assert.equal(paymentsOff({ paused: false }), false);
  assert.equal(paymentsOff(null), false);
  assert.equal(paymentsOff(undefined), false);
  assert.equal(paymentsOff({}), false);
});

test('M1: the paused answers read as "switched off", never "a few minutes"', () => {
  for (const msg of [
    'Payments are paused for a few minutes. Nothing was charged. Please try again soon.',
    'Payments are paused for a few minutes. Please try again soon.',
    'Payments are switched off on TaskDrop right now. Nothing was charged or saved.',
    'MONEY_PAUSED',
  ]) {
    const out = hireRefusal(msg);
    assert.equal(out, PAYMENTS_OFF_REFUSAL);
    assert.doesNotMatch(out, /few minutes|try again/i);
  }
  // Paused false: the other answers are unchanged.
  assert.equal(hireRefusal('Something else'), 'Something else');
  assert.equal(isPaymentsOff('Withdrawals are paused for a few minutes.'), false);
});

test('M1: the off card says each fact once and never points to paying outside the app', () => {
  for (const kind of ['hire', 'invites', 'payee'] as const) {
    const { title, body } = paymentsOffCard(kind);
    assert.equal(title, 'Payments aren’t open yet');
    assert.doesNotMatch(body, /cash|outside|directly|try again|few minutes/i);
    assert.equal((body.match(/switched off/g) ?? []).length, 1);
  }
  assert.equal(
    paymentsOffCard('hire').body,
    'Paying in the app is switched off for now, so this task can’t start yet. Nothing was charged. Your hire is kept for 24 hours.',
  );
});
