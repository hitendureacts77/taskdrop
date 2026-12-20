import test from 'node:test';
import assert from 'node:assert/strict';
import { decideStart, expectSetup, setupDone, takeStart } from './nativeStart.ts';

// One module, one start-up: the tests run in order, as the app does.
test('the first start is decided once and used once', () => {
  decideStart('splash');
  decideStart(null);
  assert.equal(takeStart(null), 'splash');
  assert.equal(takeStart(null), null);
});

test('a new account still lands on setup after the birth-date page took the stack away', () => {
  expectSetup('new-person');
  assert.equal(takeStart('new-person'), 'setup');
  assert.equal(takeStart('new-person'), null, 'once only');
});

test('setup never opens for another account, for nobody, or once it is finished', () => {
  expectSetup('new-person');
  assert.equal(takeStart('someone-else'), null);
  assert.equal(takeStart('new-person'), null);
  expectSetup('new-person');
  assert.equal(takeStart(null), null);
  expectSetup('new-person');
  setupDone();
  assert.equal(takeStart('new-person'), null);
});
