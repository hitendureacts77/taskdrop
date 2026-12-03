import test from 'node:test';
import assert from 'node:assert/strict';
import { cityOf, liveCells, liveNumber, liveTitle, roughPoint, updatedAgo } from './liveStrip.ts';

test('live strip: every number below 3 is hidden, the rest keep their order', () => {
  assert.deepEqual(liveCells(null), []);
  assert.deepEqual(liveCells({ openTasks: 2, activeNow: 0, topPayTodayMinor: null }), []);
  const all = liveCells({ openTasks: 127, activeNow: 39, topPayTodayMinor: 475_000 });
  assert.deepEqual(all.map((c) => [c.key, c.value, c.label]), [
    ['open', 127, 'open tasks'],
    ['active', 39, 'workers active'],
    ['top', 4750, 'top pay today'],
  ]);
  assert.deepEqual(liveCells({ openTasks: 3, activeNow: 2, topPayTodayMinor: 50_000 }).map((c) => c.key), ['open', 'top']);
  // Nonsense from the wire is treated as missing.
  assert.deepEqual(liveCells({ openTasks: Number.NaN, activeNow: '9' as unknown as number, topPayTodayMinor: 250 }), []);
});

test('live strip: numbers are grouped the Indian way, money with the rupee sign', () => {
  assert.equal(liveNumber(127, false), '127');
  assert.equal(liveNumber(4750, true), '₹4,750');
  assert.equal(liveNumber(125000, true), '₹1,25,000');
});

test('live strip: the title names the launch area, else the device city, else India', () => {
  assert.equal(liveTitle({ area: 'Hyderabad' }, null, true), 'Live in Hyderabad');
  assert.equal(liveTitle({ area: null }, 'Madhapur, Hyderabad', true), 'Live in Hyderabad');
  assert.equal(liveTitle({ area: null }, 'Indiranagar, Bengaluru, Karnataka', true), 'Live in Bengaluru');
  assert.equal(liveTitle({ area: null }, 'Your area', true), 'Live near you');
  assert.equal(liveTitle({ area: null }, null, false), 'Live across India');
  assert.equal(cityOf(''), null);
});

test('live strip: how long ago it was counted', () => {
  const now = Date.parse('2026-12-03T10:00:00Z');
  assert.equal(updatedAgo('2026-12-03T09:59:30Z', now), 'updated just now');
  assert.equal(updatedAgo('2026-12-03T09:58:50Z', now), 'updated 1 min ago');
  assert.equal(updatedAgo('2026-12-03T09:55:00Z', now), 'updated 5 min ago');
  assert.equal(updatedAgo(null, now), 'updated just now');
  assert.equal(updatedAgo('2026-12-03T10:05:00Z', now), 'updated just now');
});

test('live strip: the point asked about is rounded to about 10 km', () => {
  assert.deepEqual(roughPoint({ lat: 17.44731, lng: 78.39112 }), { lat: 17.4, lng: 78.4 });
});
