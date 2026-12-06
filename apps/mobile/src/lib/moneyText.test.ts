import test from 'node:test';
import assert from 'node:assert/strict';
import { afterWorkNote, earningsNote, holdLine, ledgerSide, earningsStatusLine, hireRefusal, jobOnWallet, waitingOnWorkerPayee, withdrawalLine } from './moneyText.ts';

const day = (iso: string) => iso.slice(0, 10);
const base = {
  reference: null,
  failure_note: null,
  created_at: '2026-11-20T10:00:00Z',
  updated_at: '2026-11-22T10:00:00Z',
  sent_at: null,
};

test('withdrawalLine: waiting while requested or processing', () => {
  for (const status of ['requested', 'processing'] as const) {
    const w = withdrawalLine({ ...base, status }, day);
    assert.equal(w.tone, 'waiting');
    assert.equal(w.label, 'Waiting');
    assert.match(w.detail, /2026-11-20/);
  }
});

test('withdrawalLine: paid shows the day and the reference the admin typed', () => {
  const w = withdrawalLine({ ...base, status: 'paid', reference: 'UPI · 624100112233' }, day);
  assert.equal(w.label, 'Paid');
  assert.equal(w.detail, 'Sent 2026-11-22 · UPI · 624100112233');
  const bare = withdrawalLine({ ...base, status: 'paid', reference: '624100112233', sent_at: '2026-11-21T09:00:00Z' }, day);
  assert.equal(bare.detail, 'Sent 2026-11-21 · UTR 624100112233');
  assert.equal(withdrawalLine({ ...base, status: 'paid' }, day).detail, 'Sent 2026-11-22');
});

test('withdrawalLine: failed reads as Returned with the reason', () => {
  const w = withdrawalLine({ ...base, status: 'failed', failure_note: 'UPI id closed' }, day);
  assert.equal(w.tone, 'returned');
  assert.equal(w.label, 'Returned');
  assert.equal(w.detail, 'Given back 2026-11-22 · UPI id closed');
  assert.equal(withdrawalLine({ ...base, status: 'failed' }, day).detail, 'Given back 2026-11-22');
});

test('withdrawalLine: cancelled', () => {
  assert.equal(withdrawalLine({ ...base, status: 'cancelled' }, day).label, 'Cancelled');
});

test('B1: wallet words only for a job whose money goes through the old wallet', () => {
  const held = { status: 'held' as const };
  // A Plan B hold wins, whatever the setting says now.
  assert.equal(jobOnWallet('plan_b', held, true), false);
  assert.equal(jobOnWallet('wallet', held, true), false);
  // Paid before the switch (no hold): still the wallet.
  assert.equal(jobOnWallet('plan_b', null, true), true);
  assert.equal(jobOnWallet('wallet', null, false), true);
  // Not paid yet, or the hold not read: the flow in force.
  assert.equal(jobOnWallet('plan_b', null, false), false);
  assert.equal(jobOnWallet('plan_b', undefined, true), false);
  assert.equal(jobOnWallet(null, undefined, false), false);
});

test('B1: pay per task never promises a wallet, a withdraw or clearing days', () => {
  for (const words of [earningsNote(false), afterWorkNote(false, 3, 7)]) {
    assert.match(words, /bank or UPI/);
    assert.doesNotMatch(words, /wallet|withdraw|clear/i);
  }
  assert.match(earningsNote(true), /wallet/);
  assert.match(afterWorkNote(true, 3, 7), /clear after 7 days, then withdraw/);
});

test('earnings line: pay per task names no withdraw, but never hides money left in the old wallet', () => {
  const money = (n: number) => `₹${n / 100}`;
  assert.equal(earningsStatusLine(false, 0, 0, money), 'Released to your bank or UPI when each task is approved');
  assert.equal(
    earningsStatusLine(false, 500, 1000, money),
    'Released to your bank or UPI when each task is approved · ₹15 left in your old wallet',
  );
  assert.equal(earningsStatusLine(true, 500, 1000, money), '₹5 ready to withdraw · ₹10 still on the way');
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
  assert.equal(holdLine('split_asked', false, 'worker', split), '₹40 is being sent to your bank or UPI');
  assert.equal(holdLine('split', false, 'poster', split), '₹63 refunded to you · ₹40 to the worker');
  assert.equal(holdLine('refunded', false, 'worker'), 'The customer was refunded');
  // A hire dropped or cancelled before paying is not "not paid in time".
  assert.doesNotMatch(holdLine('expired', false, 'poster'), /in time/);
});
