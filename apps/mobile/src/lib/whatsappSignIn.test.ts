import test from 'node:test';
import assert from 'node:assert/strict';
import { WA_EXPIRED_MESSAGE, WA_POLL_MS, maskedMobile, nextWaStep, shouldPoll } from './whatsappSignIn.ts';

test('S.6: waiting keeps waiting; the other answers each have one next step', () => {
  assert.deepEqual(nextWaStep({ status: 'waiting' }), { kind: 'keep-waiting' });
  assert.deepEqual(nextWaStep({ status: 'expired' }), { kind: 'expired', message: 'That took too long. Try again.' });
  assert.equal(WA_EXPIRED_MESSAGE, 'That took too long. Try again.');
  assert.deepEqual(nextWaStep({ status: 'needsAccount', phoneLast4: '4321' }), { kind: 'ask-birth', phoneLast4: '4321' });
  assert.deepEqual(nextWaStep({ status: 'signedIn', isNew: false }), { kind: 'signed-in', isNew: false });
});

test('S.6: polling runs only while the stage is open, nothing is in flight, and the screen is mounted', () => {
  assert.equal(WA_POLL_MS, 2500);
  assert.equal(shouldPoll({ stageOpen: true, inFlight: false, mounted: true }), true);
  assert.equal(shouldPoll({ stageOpen: false, inFlight: false, mounted: true }), false);
  assert.equal(shouldPoll({ stageOpen: true, inFlight: true, mounted: true }), false);
  assert.equal(shouldPoll({ stageOpen: true, inFlight: false, mounted: false }), false);
});

test('S.6: only the last four digits are shown, and a bad value falls back to words', () => {
  assert.equal(maskedMobile('4321'), '+91 ••••••4321');
  assert.equal(maskedMobile(null), '+91 your number');
  assert.equal(maskedMobile('43'), '+91 your number');
});
