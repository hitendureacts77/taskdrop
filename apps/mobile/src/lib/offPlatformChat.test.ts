import assert from 'node:assert/strict';
import test from 'node:test';
import { needsOffPlatformWarning, showReceiverNote } from './offPlatform.ts';

test('warns once per exact draft', () => {
  assert.equal(needsOffPlatformWarning('pay me directly', null, true), true);
  assert.equal(needsOffPlatformWarning('pay me directly', 'pay me directly', true), false);
  assert.equal(needsOffPlatformWarning('pay me directly please', 'pay me directly', true), true);
  assert.equal(needsOffPlatformWarning('see you at 5', null, false), false);
});

test('receiver note only on their text messages', () => {
  assert.equal(showReceiverNote({ who: 'them' }, true), true);
  assert.equal(showReceiverNote({ who: 'me' }, true), false);
  assert.equal(showReceiverNote({ who: 'them', kind: 'image' }, true), false);
  assert.equal(showReceiverNote({ who: 'them' }, false), false);
});
