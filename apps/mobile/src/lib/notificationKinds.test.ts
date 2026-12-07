import test from 'node:test';
import assert from 'node:assert/strict';
import { KIND_CHIPS, chipOf, foldAlerts, foldBody, foldTitle, foldWhen, popsUp, type Foldable } from './notificationKinds.ts';

const NOW = Date.parse('2026-12-03T12:00:00Z');
const ago = (min: number) => new Date(NOW - min * 60000).toISOString();
let seq = 0;
const n = (kind: string, min: number, body: string | null = null, read = true): Foldable => ({
  id: `n${++seq}`, kind, title: kind === 'cancelled' ? 'Task cancelled' : `A ${kind}`, body, created_at: ago(min), read_at: read ? ago(0) : null,
});

test('what pops up: not a read receipt, not a bell-only kind', () => {
  assert.equal(popsUp({ kind: 'quote', read_at: null }), true);
  assert.equal(popsUp({ kind: 'cancelled', read_at: '2026-12-07T10:00:00Z' }), false);
  assert.equal(popsUp({ kind: 'offer_not_picked', read_at: null }), false);
});

test('chips: offers, money, and everything else under updates', () => {
  assert.equal(chipOf('quote'), 'offers');
  assert.equal(chipOf('task_alert'), 'offers');
  assert.deepEqual(KIND_CHIPS.map((c) => c.key), ['all', 'offers', 'money', 'updates']);
  assert.equal(chipOf('question'), 'updates');
  assert.equal(chipOf('support'), 'updates');
  assert.equal(chipOf('released'), 'money');
  assert.equal(chipOf('payout_failed'), 'money');
  assert.equal(chipOf('cancelled'), 'updates');
  assert.equal(chipOf('offer_declined'), 'offers');
  assert.equal(chipOf('offer_not_picked'), 'offers');
  assert.equal(chipOf('some_new_kind'), 'updates');
});

test('same-kind alerts within an hour fold into one row, in place of the newest', () => {
  const list = [
    n('quote', 1),
    n('cancelled', 2, '"Notify helper" was cancelled.'),
    n('cancelled', 4, '"Bell test" was cancelled.'),
    n('cancelled', 6, '"A" was cancelled.'),
    n('message', 7),
    n('cancelled', 8, '"B" was cancelled.'),
    n('cancelled', 10, '"C" was cancelled.'),
    n('cancelled', 12, '"D" was cancelled.'),
    n('cancelled', 90, '"Old" was cancelled.'),
  ];
  const rows = foldAlerts(list);
  assert.deepEqual(rows.map((r) => r.items.length), [1, 6, 1, 1]);
  assert.equal(rows[1].items[0].kind, 'cancelled');
  assert.equal(foldTitle(rows[1].items), '6 tasks cancelled');
  assert.equal(foldBody(rows[1].items), '"Notify helper", "Bell test" and 4 more');
  assert.equal(foldWhen(rows[1].items, () => 'x', NOW), '2 to 12 min ago');
  // Nothing lost; inside a row, newest first.
  assert.deepEqual(rows.flatMap((r) => r.items.map((i) => i.id)).sort(), list.map((i) => i.id).sort());
  assert.deepEqual(rows[1].items.map((i) => i.created_at), [...rows[1].items.map((i) => i.created_at)].sort().reverse());
});

test('an unread alert is not folded into read ones, so its dot still shows', () => {
  const rows = foldAlerts([n('cancelled', 2), n('cancelled', 3, null, false), n('cancelled', 4)]);
  assert.deepEqual(rows.map((r) => r.items.length), [2, 1]);
  assert.equal(rows[1].items[0].read_at, null);
});

test('a single alert stays a single row, and an older group starts a new row', () => {
  assert.equal(foldAlerts([n('quote', 1)]).length, 1);
  assert.deepEqual(foldAlerts([n('quote', 1), n('quote', 50), n('quote', 70)]).map((r) => r.items.length), [2, 1]);
});

test('fold text for kinds without a plural, without quotes, and over an hour', () => {
  const items = [n('reopened', 1, 'It is open again.'), n('reopened', 3, 'Also open.')];
  assert.equal(foldTitle(items), 'A reopened and 1 more');
  assert.equal(foldBody(items), 'It is open again.');
  assert.equal(foldWhen([n('quote', 0), n('quote', 1)], () => 'just now', NOW), 'just now');
  assert.equal(foldWhen([n('quote', 70), n('quote', 100)], () => '1h 10m ago', NOW), '1h 10m ago');
  assert.equal(foldBody([n('quote', 1, 'To do "Tap"'), n('quote', 2, 'To do "Fan"')]), '"Tap" and "Fan"');
});
