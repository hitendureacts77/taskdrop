import test from 'node:test';
import assert from 'node:assert/strict';
import { PRICE_LIMITS } from '@taskdrop/rules';
import { createTaskSchema, createBidSchema, reviewSchema, submitProofSchema, taskMediaSchema } from './index.ts';

test('createTaskSchema accepts a valid task', () => {
  const r = createTaskSchema.safeParse({
    pillar: 'services',
    title: 'Fix my leaking tap',
    benchmarkMinor: 50_000,
    timeLimitMinutes: 120,
  });
  assert.equal(r.success, true);
});

test('createTaskSchema rejects a missing time limit', () => {
  const r = createTaskSchema.safeParse({
    pillar: 'services',
    title: 'No time limit given',
    benchmarkMinor: 50_000,
  });
  assert.equal(r.success, false);
});

test('createTaskSchema caps the price at PRICE_LIMITS.MAX_MINOR (B90)', () => {
  const base = { pillar: 'services', title: 'A big job', timeLimitMinutes: 60 };
  assert.equal(createTaskSchema.safeParse({ ...base, benchmarkMinor: PRICE_LIMITS.MAX_MINOR }).success, true);
  assert.equal(createTaskSchema.safeParse({ ...base, benchmarkMinor: PRICE_LIMITS.MAX_MINOR + 1 }).success, false);
  assert.equal(createTaskSchema.safeParse({ ...base, benchmarkMinor: 99_999_999_999 }).success, false);
});

test('1.31 E: the most is one crore; exactly ₹1,00,00,000 passes, one rupee more fails', () => {
  assert.equal(PRICE_LIMITS.MAX_MINOR, 1_00_00_000 * 100);
  const task = { pillar: 'services', title: 'A big job', timeLimitMinutes: 60 };
  const bid = { taskId: '11111111-1111-4111-8111-111111111111', timeLimitMinutes: 60 };
  assert.equal(createTaskSchema.safeParse({ ...task, benchmarkMinor: 1_00_00_000 * 100 }).success, true);
  assert.equal(createTaskSchema.safeParse({ ...task, benchmarkMinor: 1_00_00_001 * 100 }).success, false);
  assert.equal(createBidSchema.safeParse({ ...bid, priceMinor: 1_00_00_000 * 100 }).success, true);
  assert.equal(createBidSchema.safeParse({ ...bid, priceMinor: 1_00_00_001 * 100 }).success, false);
});

test('createBidSchema caps the offer at PRICE_LIMITS.MAX_MINOR (B90)', () => {
  const base = { taskId: '11111111-1111-4111-8111-111111111111', timeLimitMinutes: 60 };
  assert.equal(createBidSchema.safeParse({ ...base, priceMinor: PRICE_LIMITS.MAX_MINOR }).success, true);
  assert.equal(createBidSchema.safeParse({ ...base, priceMinor: PRICE_LIMITS.MAX_MINOR + 1 }).success, false);
});

test('createTaskSchema rejects a negative price', () => {
  const r = createTaskSchema.safeParse({
    pillar: 'procurement',
    title: 'Bad price',
    benchmarkMinor: -1,
    timeLimitMinutes: 60,
  });
  assert.equal(r.success, false);
});

test('taskMediaSchema requires duration for video and caps at 60s', () => {
  assert.equal(taskMediaSchema.safeParse({ kind: 'video', storagePath: 'x' }).success, false);
  assert.equal(
    taskMediaSchema.safeParse({ kind: 'video', storagePath: 'x', durationSeconds: 45 }).success,
    true,
  );
  assert.equal(
    taskMediaSchema.safeParse({ kind: 'video', storagePath: 'x', durationSeconds: 61 }).success,
    false,
  );
});

test('taskMediaSchema says why a video without a duration is refused', () => {
  const r = taskMediaSchema.safeParse({ kind: 'video', storagePath: 'x' });
  assert.equal(r.success, false);
  assert.match(r.error?.issues[0]?.message ?? '', /requires durationSeconds/);
});

test('ids keep the plain uuid shape check (nil and non-v4 ids still pass)', () => {
  const bid = { priceMinor: 100, timeLimitMinutes: 30 };
  for (const taskId of ['00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111']) {
    assert.equal(createBidSchema.safeParse({ ...bid, taskId }).success, true, taskId);
  }
  assert.equal(createBidSchema.safeParse({ ...bid, taskId: '1111111-1111-1111-1111-111111111111' }).success, false);
});

test('createBidSchema requires a uuid task id', () => {
  assert.equal(
    createBidSchema.safeParse({ taskId: 'not-a-uuid', priceMinor: 100, timeLimitMinutes: 30 })
      .success,
    false,
  );
});

test('reviewSchema enforces a 1–5 rating', () => {
  const base = { taskId: '00000000-0000-0000-0000-000000000000', aboutRole: 'worker' as const };
  assert.equal(reviewSchema.safeParse({ ...base, rating: 5 }).success, true);
  assert.equal(reviewSchema.safeParse({ ...base, rating: 6 }).success, false);
  assert.equal(reviewSchema.safeParse({ ...base, rating: 0 }).success, false);
});

test('a Hunt find needs at least one proof, and a pin needs both coordinates', async () => {
  const { huntFindSchema, huntOptionsSchema } = await import('./index.ts');
  const id = '22222222-2222-4222-8222-222222222222';
  assert.equal(huntFindSchema.safeParse({ taskId: id, placeName: 'Apollo Pharmacy' }).success, true);
  assert.equal(huntFindSchema.safeParse({ taskId: id }).success, false);
  assert.equal(huntFindSchema.safeParse({ taskId: id, lat: 17.4 }).success, false);
  assert.equal(huntFindSchema.safeParse({ taskId: id, lat: 17.4, lng: 78.3 }).success, true);
  assert.equal(huntOptionsSchema.safeParse({ huntWindow: '2h', huntNeeds: ['photo', 'place'] }).success, true);
  assert.equal(huntOptionsSchema.safeParse({ huntWindow: '1w', huntNeeds: ['photo'] }).success, false);
  assert.equal(huntOptionsSchema.safeParse({ huntWindow: 'today', huntNeeds: [] }).success, false);
});

test('submitProofSchema holds the proof table limits: 2000 characters, 10 files (B98)', () => {
  const base = { taskId: '11111111-1111-4111-8111-111111111111', summary: 'Finished the work' };
  const files = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `u/${i}.jpg` }));
  assert.equal(submitProofSchema.safeParse({ ...base, files: files(10) }).success, true);
  assert.equal(submitProofSchema.safeParse({ ...base, files: files(11) }).success, false);
  assert.equal(submitProofSchema.safeParse({ ...base, summary: 'x'.repeat(2000) }).success, true);
  assert.equal(submitProofSchema.safeParse({ ...base, summary: 'x'.repeat(2001) }).success, false);
  assert.equal(submitProofSchema.safeParse({ ...base, summary: 'short' }).success, false);
});
