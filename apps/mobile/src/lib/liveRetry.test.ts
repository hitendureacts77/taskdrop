// node --experimental-strip-types --test apps/mobile/src/lib/liveRetry.test.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { retrier, retryDelayMs } from './liveRetry.ts';

test('each wait is longer, up to half a minute (review C18)', () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 9].map((n) => retryDelayMs(n, 0.5)),
    [1000, 2000, 4000, 8000, 16000, 30000, 30000],
  );
  assert.equal(retryDelayMs(0, 0), 800);
  assert.equal(retryDelayMs(0, 1), 1200);
});

test('one retry at a time, and a good connection starts the waits over', () => {
  const planned: { run: () => void; ms: number }[] = [];
  let cleared = 0;
  let runs = 0;
  const r = retrier(() => runs++, {
    set: (run, ms) => planned.push({ run, ms }),
    clear: () => cleared++,
  });
  r.failed();
  r.failed();
  assert.equal(planned.length, 1);
  planned[0]!.run();
  assert.equal(runs, 1);
  r.failed();
  assert.equal(planned.length, 2);
  assert.ok(planned[1]!.ms > planned[0]!.ms);
  r.reset();
  assert.equal(cleared, 1);
  r.failed();
  assert.ok(planned[2]!.ms <= 1200);
});
