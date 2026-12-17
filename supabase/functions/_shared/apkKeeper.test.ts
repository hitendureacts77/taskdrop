import test from 'node:test';
import assert from 'node:assert/strict';
import { ApkKeeper, FRESH_MS, QUIET_MS, STALE_MS } from './apkKeeper.ts';
import type { LatestApk } from './latestApk.ts';

const APK: LatestApk = { url: 'https://expo.dev/artifacts/eas/a.apk', version: '1.1.0', builtAt: null };

function keeper(answer: () => LatestApk | null) {
  const s = { clock: 1_000_000, asked: 0, reported: 0 };
  const k = new ApkKeeper(async () => (s.asked++, answer()), () => void s.reported++, () => s.clock);
  return { k, s };
}
const down = (): never => {
  throw new Error('expo answered 503');
};

test('R11: while Expo fails, it is asked and reported once per 15 seconds, however many visits', async () => {
  const { k, s } = keeper(down);
  for (let i = 0; i < 20; i++) assert.equal(await k.newest(), null);
  assert.deepEqual([s.asked, s.reported], [1, 1]);
  s.clock += QUIET_MS;
  await k.newest();
  assert.deepEqual([s.asked, s.reported], [2, 2]);
});

test('R11: "no build" is remembered for 15 seconds too, and is not an error', async () => {
  const { k, s } = keeper(() => null);
  for (let i = 0; i < 5; i++) assert.equal(await k.newest(), null);
  assert.deepEqual([s.asked, s.reported], [1, 0]);
});

test('R11: visits at the same moment share one question', async () => {
  const { k, s } = keeper(() => APK);
  const got = await Promise.all(Array.from({ length: 10 }, () => k.newest()));
  assert.ok(got.every((a) => a === APK));
  assert.equal(s.asked, 1);
});

test('a good answer is kept a minute; while Expo fails the last good one serves for 10 minutes', async () => {
  let ok = true;
  const { k, s } = keeper(() => (ok ? APK : down()));
  assert.equal(await k.newest(), APK);
  s.clock += FRESH_MS - 1;
  assert.equal(await k.newest(), APK);
  assert.equal(s.asked, 1);
  ok = false;
  s.clock += 1;
  assert.equal(await k.newest(), APK);
  assert.equal(await k.newest(), APK);
  assert.equal(s.asked, 2);
  s.clock += STALE_MS;
  assert.equal(await k.newest(), null);
  // Expo is back: the next question after the quiet time finds the build again.
  ok = true;
  s.clock += QUIET_MS;
  assert.equal(await k.newest(), APK);
});
