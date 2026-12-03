// node --experimental-strip-types --test apps/mobile/src/lib/sentryRates.test.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { PROFILE_RATE, REPLAY_ERROR_RATE, REPLAY_SESSION_RATE, rateFrom, replayRates } from './sentryRates.ts';

test('only a small share of phone sessions is watched (review C12)', () => {
  assert.ok(REPLAY_SESSION_RATE <= 0.05);
  assert.ok(REPLAY_ERROR_RATE <= 0.25);
  assert.ok(PROFILE_RATE <= 0.1);
});

test('some sessions buffer for errors, the rest record nothing extra', () => {
  assert.deepEqual(replayRates(undefined, undefined, 0.1), { replaysSessionSampleRate: 0.05, replaysOnErrorSampleRate: 1 });
  assert.deepEqual(replayRates(undefined, undefined, 0.2), { replaysSessionSampleRate: 0.05, replaysOnErrorSampleRate: 0 });
  assert.equal(replayRates(undefined, undefined, 0.99).replaysOnErrorSampleRate, 0);
});

test('a build can choose the rates, and nonsense is ignored', () => {
  assert.deepEqual(replayRates('1', '1', 0.99), { replaysSessionSampleRate: 1, replaysOnErrorSampleRate: 1 });
  assert.deepEqual(replayRates('0', '0', 0), { replaysSessionSampleRate: 0, replaysOnErrorSampleRate: 0 });
  for (const bad of ['', 'yes', '2', '-1']) assert.equal(rateFrom(bad, 0.2), 0.2);
});
