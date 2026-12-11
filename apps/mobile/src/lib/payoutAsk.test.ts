import test from 'node:test';
import assert from 'node:assert/strict';
import { needsPayoutAsk } from './payoutAsk.ts';

const payee = (status: 'pending' | 'active' | 'rejected' | 'suspended') => ({ status, method: 'upi' as const, hint: null, note: null });

test('asked after an offer only with nothing usable set up', () => {
  assert.equal(needsPayoutAsk({ payee: null }, false), true);
  assert.equal(needsPayoutAsk({ payee: payee('rejected') }, false), true);
  assert.equal(needsPayoutAsk({ payee: payee('active') }, false), false);
  assert.equal(needsPayoutAsk({ payee: payee('pending') }, false), false);
  assert.equal(needsPayoutAsk({ payee: payee('suspended') }, false), false);
});

test('never when the server gave no answer, or a second time', () => {
  assert.equal(needsPayoutAsk(null, false), false);
  assert.equal(needsPayoutAsk({ payee: null }, true), false);
});

test('M1: never while payments are off; paused false asks as before', () => {
  assert.equal(needsPayoutAsk({ payee: null, paused: true }, false), false);
  assert.equal(needsPayoutAsk({ payee: payee('rejected'), paused: true }, false), false);
  assert.equal(needsPayoutAsk({ payee: null, paused: false }, false), true);
  assert.equal(needsPayoutAsk({ payee: payee('rejected'), paused: false }, false), true);
});
