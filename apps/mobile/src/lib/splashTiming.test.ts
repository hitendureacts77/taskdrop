import test from 'node:test';
import assert from 'node:assert/strict';
import { leaveDelay, skipSplash, splashMs, splashScale } from './splashTiming.ts';

test('the splash is about a second on the website and at most 1.6 seconds in the app', () => {
  assert.equal(splashMs('web'), 1000);
  assert.ok(splashMs('android') <= 1600);
  assert.ok(splashMs('ios') <= 1600);
  assert.ok(splashScale('web') < splashScale('android') && splashScale('android') < 1);
});

test('the website skips the splash after the first visit of a session; the app never does', () => {
  assert.equal(skipSplash('web', true), true);
  assert.equal(skipSplash('web', false), false);
  assert.equal(skipSplash('android', true), false);
});

test('leave when ready and the splash has run; wait while not ready; never past the cap', () => {
  assert.equal(leaveDelay('web', 200, true), 800);
  assert.equal(leaveDelay('web', 1200, true), 0);
  assert.equal(leaveDelay('web', 400, false), null);
  assert.equal(leaveDelay('web', 2600, false), 0);
});
