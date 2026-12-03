// The "My" lists a page at a time (full app review F17 / C15).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIST_CAP, PAGE, hasMore, mergeById, nearEnd, nextWanted } from './pagedPast.ts';

test('a page more each time, up to the server cap', () => {
  assert.equal(nextWanted(PAGE), PAGE * 2);
  assert.equal(nextWanted(LIST_CAP - 1), LIST_CAP);
  assert.equal(hasMore(PAGE, PAGE), true);
  assert.equal(hasMore(PAGE - 1, PAGE), false);
  assert.equal(hasMore(LIST_CAP, LIST_CAP), false);
});

test('two reads of one list are one list, newest first, no row twice', () => {
  const live = [{ id: 'c', created_at: '2026-10-03' }, { id: 'a', created_at: '2026-10-01' }];
  const past = [{ id: 'b', created_at: '2026-10-02' }, { id: 'a', created_at: '2026-10-01' }];
  assert.deepEqual(mergeById(live, past).map((x) => x.id), ['c', 'b', 'a']);
});

test('near the end means less than the gap left below the screen', () => {
  const at = (y: number) => ({ nativeEvent: { contentOffset: { y }, contentSize: { height: 3000 }, layoutMeasurement: { height: 800 } } });
  assert.equal(nearEnd(at(0)), false);
  assert.equal(nearEnd(at(1700)), true);
});
