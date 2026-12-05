// node --experimental-strip-types --test apps/mobile/src/lib/lastKnownCore.test.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { KNOWN_MAX_AGE_MS, knownKey, parseKnown, serializeKnown } from './lastKnownCore.ts';

test('a value round-trips', () => {
  const raw = serializeKnown({ n: 39, live: 2 }, 1000);
  assert.deepEqual(parseKnown(raw, 2000)?.value, { n: 39, live: 2 });
});

test('broken, empty or week-old values are dropped', () => {
  assert.equal(parseKnown(null), null);
  assert.equal(parseKnown('{nope'), null);
  assert.equal(parseKnown('{"at":1}'), null);
  assert.equal(parseKnown(serializeKnown(5, 0), KNOWN_MAX_AGE_MS + 1), null);
});

test('each person has their own key', () => {
  assert.notEqual(knownKey('a', 'pulse'), knownKey('b', 'pulse'));
  assert.equal(knownKey(null, 'pulse'), 'td.known.guest.pulse');
});
