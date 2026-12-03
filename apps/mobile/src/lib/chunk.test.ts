// node --experimental-strip-types --test apps/mobile/src/lib/chunk.test.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { chunk } from './chunk.ts';

test('a list is cut into lines of cards, none lost', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([1, 2], 1), [[1], [2]]);
  assert.deepEqual(chunk([], 2), []);
  assert.deepEqual(chunk([1], 0), [[1]]);
});
