// node --experimental-strip-types --test apps/mobile/src/lib/fabScroll.test.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { nextHidden } from './fabScroll.ts';

test('scrolling down hides the pill, scrolling up brings it back', () => {
  assert.equal(nextHidden(false, 100, 140), true);
  assert.equal(nextHidden(true, 140, 100), false);
});

test('a tiny wobble changes nothing', () => {
  assert.equal(nextHidden(true, 140, 142), true);
  assert.equal(nextHidden(false, 140, 138), false);
});

test('the pill stays near the top of the page', () => {
  assert.equal(nextHidden(true, 10, 30), false);
  assert.equal(nextHidden(false, 0, 40), false);
});
