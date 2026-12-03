import test from 'node:test';
import assert from 'node:assert/strict';
import { dueFor, pickedHasPassed, postingDue } from './taskBrief.ts';

// Poster bug hunt: the date a post goes out with is worked out when Post is tapped, not when "when" was picked.

test('"Right now" picked two hours ago still posts a date two hours ahead of the tap', () => {
  const picked = new Date('2026-12-04T10:00:00+05:30');
  const tapped = new Date('2026-12-04T12:30:00+05:30');
  const stale = dueFor('now', picked);
  assert.ok(stale.getTime() < tapped.getTime(), 'the old date is already past at the tap');
  const fresh = postingDue('now', null, tapped)!;
  assert.equal(fresh.getTime(), tapped.getTime() + 2 * 3600_000);
});

test('an open task posts no date; a hand-picked date is sent exactly as picked', () => {
  const now = new Date('2026-12-04T10:00:00+05:30');
  assert.equal(postingDue('open', null, now), null);
  const mine = new Date('2026-12-06T18:00:00+05:30');
  assert.equal(postingDue('custom', mine, now), mine);
  // "A date" chosen but none picked yet: a week, as the screen shows.
  assert.equal(postingDue('custom', null, now)!.getTime(), dueFor('week', now).getTime());
});

test('a hand-picked date that has passed is caught before the post is sent', () => {
  const now = new Date('2026-12-04T10:00:00+05:30');
  assert.equal(pickedHasPassed(new Date('2026-12-04T09:59:00+05:30'), now), true);
  assert.equal(pickedHasPassed(new Date('2026-12-04T10:01:00+05:30'), now), false);
  assert.equal(pickedHasPassed(null, now), false);
});
