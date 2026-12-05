import test from 'node:test';
import assert from 'node:assert/strict';
import { helpersLiveText, peopleCounts, shortLiveText, workersNearShort, workersNearText } from './presence.ts';

const now = Date.parse('2026-11-28T10:00:00Z');
const online = { last_seen_at: new Date(now - 30_000).toISOString() };
const away = { last_seen_at: new Date(now - 6 * 3600_000).toISOString() };

test('the Hire Home area pill counts registered workers near you, never who is online (task 1.29 E)', () => {
  assert.equal(workersNearText(1), '1 worker near you');
  assert.equal(workersNearText(19), '19 workers near you');
  assert.equal(workersNearText(50), '50+ workers near you');
  assert.equal(workersNearText(0), 'Workers near you');
  assert.equal(workersNearText(null), 'Workers near you');
  for (const n of [null, 0, 1, 7, 50]) assert.doesNotMatch(workersNearText(n), /online|active/i);
  assert.equal(workersNearShort(19), '19 workers');
  assert.equal(workersNearShort(1), '1 worker');
  assert.equal(workersNearShort(null), 'Workers');
});

test('one count of helpers and of those active now', () => {
  assert.deepEqual(peopleCounts([online, away, away], now), { n: 3, live: 1 });
  assert.deepEqual(peopleCounts([], now), { n: 0, live: 0 });
});

test('the live pill says one number: online now, or near you when nobody is online (never a 0)', () => {
  assert.equal(helpersLiveText([online, away, away], now), '1 worker online now');
  assert.equal(helpersLiveText([online, online, away], now), '2 workers online now');
  assert.equal(helpersLiveText([away, away, away], now), '3 workers near you');
  assert.equal(helpersLiveText([away], now), '1 worker near you');
  assert.equal(helpersLiveText(Array.from({ length: 50 }, () => away), now), '50+ workers near you');
  assert.equal(helpersLiveText([], now), null);
  assert.equal(helpersLiveText(null, now), null);
});

test('J4: the phone pill says the same in fewer words', () => {
  assert.equal(shortLiveText('4 workers online now'), '4 online');
  assert.equal(shortLiveText('1 worker online now'), '1 online');
  assert.equal(shortLiveText('50+ workers near you'), '50+ nearby');
  assert.equal(shortLiveText('2 helpers active now'), '2 online');
  assert.equal(shortLiveText('3 done near you today'), '3 done today');
  assert.equal(shortLiveText('Live near you'), 'Live');
  assert.equal(shortLiveText('Something new'), 'Something new');
});
