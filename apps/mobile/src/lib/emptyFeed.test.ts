import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyFeedNext } from './emptyFeed.ts';

test('I14: a quiet area offers a wider search when one is possible', () => {
  const n = emptyFeedNext({ km: 10, widerKm: 25, located: true });
  assert.equal(n.title, 'No open tasks near you yet');
  assert.deepEqual(n.action, { label: 'Look within 25 km', km: 25 });
  assert.doesNotMatch(n.title + n.body, /match these filters/);
});

test('I14: no wider step when already wide or no location; never promises an alert', () => {
  for (const s of [{ km: 25, widerKm: 25, located: true }, { km: 10, widerKm: 25, located: false }]) {
    const n = emptyFeedNext(s);
    assert.equal(n.action, null);
    assert.doesNotMatch(n.body, /we.ll tell you|notify/i);
  }
});
