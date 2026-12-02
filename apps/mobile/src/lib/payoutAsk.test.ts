import test from 'node:test';
import assert from 'node:assert/strict';
import { needsPayoutAsk } from './payoutAsk.ts';

const payee = (status: 'pending' | 'active' | 'rejected' | 'suspended') => ({ status, method: 'upi' as const, hint: null, note: null });

test('asked after an offer only under Plan B with nothing usable set up', () => {
  assert.equal(needsPayoutAsk({ flow: 'plan_b', payee: null }, false), true);
  assert.equal(needsPayoutAsk({ flow: 'plan_b', payee: payee('rejected') }, false), true);
  assert.equal(needsPayoutAsk({ flow: 'plan_b', payee: payee('active') }, false), false);
  assert.equal(needsPayoutAsk({ flow: 'plan_b', payee: payee('pending') }, false), false);
  assert.equal(needsPayoutAsk({ flow: 'plan_b', payee: payee('suspended') }, false), false);
});

test('never on the wallet flow, signed out, or a second time', () => {
  assert.equal(needsPayoutAsk({ flow: 'wallet', payee: null }, false), false);
  assert.equal(needsPayoutAsk(null, false), false);
  assert.equal(needsPayoutAsk({ flow: 'plan_b', payee: null }, true), false);
});
