import assert from 'node:assert/strict';
import { test } from 'node:test';
import { experienceLine } from './experience.ts';

test('the rating and the finished tasks, in that order', () => {
  assert.equal(experienceLine('4.80', 12, 14), '★ 4.8 (12) · 14 tasks done');
  assert.equal(experienceLine(5, 1, 1), '★ 5.0 (1) · 1 task done');
});

test('a number that is missing is left out, never shown as 0', () => {
  assert.equal(experienceLine(4.5, 2, null), '★ 4.5 (2)');
  assert.equal(experienceLine(0, 0, 3), '3 tasks done');
  assert.equal(experienceLine(null, null, 0), 'New worker');
  assert.equal(experienceLine(undefined, 0, undefined), 'New worker');
});
