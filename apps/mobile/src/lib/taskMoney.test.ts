import test from 'node:test';
import assert from 'node:assert/strict';
import { liveRound, payWait, settledMoney, workerGetsMinor } from './taskMoney.ts';

test('an unpaid hire says who it waits on', () => {
  const locked = { status: 'LOCKED', funded_at: null };
  assert.equal(payWait(locked), 'pay');
  assert.equal(payWait({ ...locked, money: { payee: 'ready' } }), 'pay');
  assert.equal(payWait({ ...locked, money: { payee: 'missing' } }), 'upi');
  assert.equal(payWait({ ...locked, money: { payee: 'checking' } }), 'checking');
  assert.equal(payWait({ ...locked, money: { payee: 'ready', by_invite: true } }), 'confirming');
  assert.equal(payWait({ ...locked, funded_at: '2026-12-06T00:00:00Z', money: { payee: 'missing' } }), null);
  assert.equal(payWait({ status: 'OPEN', funded_at: null }), null);
});

test('an invite round counts only while the task is open', () => {
  assert.equal(liveRound({ status: 'OPEN', money: { round: 'authorized' } }), 'authorized');
  assert.equal(liveRound({ status: 'OPEN', money: { round: null } }), null);
  assert.equal(liveRound({ status: 'LOCKED', money: { round: 'authorized' } }), null);
});

test('settled money is what was recorded, never worked out from the price', () => {
  const paid = { paid_at: '2026-12-06T00:00:00Z', charged_minor: 10300 };
  assert.deepEqual(settledMoney({ ...paid, status: 'split', release_minor: 4000, refund_minor: 6300 }), { backMinor: 6300, workerMinor: 4000, paidMinor: 4000, done: true });
  assert.equal(settledMoney({ ...paid, status: 'split_asked', release_minor: 4000, refund_minor: 6300 })?.done, false);
  assert.equal(settledMoney({ ...paid, status: 'held' }), null);
  assert.equal(settledMoney({ status: 'expired', paid_at: null }), null);
  assert.equal(workerGetsMinor({ ...paid, status: 'split', release_minor: 4000, refund_minor: 6300 }, 9700), 4000);
  assert.equal(workerGetsMinor(null, 9700), 9700);
});
