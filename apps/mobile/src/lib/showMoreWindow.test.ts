import test from 'node:test';
import assert from 'node:assert/strict';
import { REVIEWS_FIRST, REVIEWS_STEP, showWindow } from './showMoreWindow.ts';

test('10 reviews: the 3 newest show, Show more is offered, Show less is not', () => {
  const w = showWindow(10, REVIEWS_FIRST, REVIEWS_FIRST, REVIEWS_STEP);
  assert.deepEqual([w.shown, w.left, w.canMore, w.canLess], [3, 7, true, false]);
});

test('Show more opens 5 more, then Show less appears', () => {
  const w = showWindow(10, REVIEWS_FIRST + REVIEWS_STEP, REVIEWS_FIRST, REVIEWS_STEP);
  assert.deepEqual([w.shown, w.left, w.canMore, w.canLess], [8, 2, true, true]);
  assert.equal(showWindow(10, 3, 3, 5).moreCount, 8);
});

test('everything open: only Show less, and it goes back to the first 3', () => {
  const w = showWindow(10, 13, 3, 5);
  assert.deepEqual([w.shown, w.left, w.canMore, w.canLess, w.lessCount], [10, 0, false, true, 3]);
});

test('3 or fewer reviews: no buttons at all', () => {
  for (const n of [0, 1, 3]) {
    const w = showWindow(n, 3, 3, 5);
    assert.equal(w.canMore, false);
    assert.equal(w.canLess, false);
  }
});

test('4 reviews: Show more, then Show less', () => {
  assert.equal(showWindow(4, 3, 3, 5).canMore, true);
  const open = showWindow(4, 8, 3, 5);
  assert.deepEqual([open.shown, open.canMore, open.canLess], [4, false, true]);
});

test('a list that shrinks while open never shows a negative left', () => {
  const w = showWindow(2, 8, 3, 5);
  assert.deepEqual([w.shown, w.left, w.canLess], [2, 0, false]);
});
