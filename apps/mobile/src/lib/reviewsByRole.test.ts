import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewsForRole, visibleForRole } from './reviewsByRole.ts';

const rows = [
  { id: 1, about_role: 'poster' },
  { id: 2, about_role: 'worker' },
  { id: 3, about_role: 'poster' },
];

test('reviewsForRole keeps only the asked side', () => {
  assert.deepEqual(reviewsForRole(rows, 'poster').map((r) => r.id), [1, 3]);
  assert.deepEqual(reviewsForRole(rows, 'worker').map((r) => r.id), [2]);
  assert.deepEqual(reviewsForRole([], 'worker'), []);
});

test('visibleForRole never shows the other side while loading', () => {
  assert.equal(visibleForRole(null, 'worker'), null);
  assert.equal(visibleForRole({ role: 'poster', rows: [1] }, 'worker'), null);
  assert.deepEqual(visibleForRole({ role: 'worker', rows: [2] }, 'worker'), [2]);
});
