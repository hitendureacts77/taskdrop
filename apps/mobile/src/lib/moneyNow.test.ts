import test from 'node:test';
import assert from 'node:assert/strict';
import { onWayLine, posterHeldLine, moneyNow, workerHeldLine } from './moneyNow.ts';
import type { MoneyLedger } from '../data/api.ts';

const base: MoneyLedger = {
  totals: { paid_minor: 2_173_815, refunded_minor: 0, released_minor: 612_000 },
  on_hold_for_me_minor: 925_410,
  my_money_held_minor: 1_066_050,
  rows: [],
};

test('a server with 295: held now and on its way are kept apart', () => {
  const w = moneyNow({
    ...base,
    held_count: 2,
    held_tasks: [
      { task_id: 'a', task_title: 'Fix the tap', amount_minor: 66_050, paid_at: '2026-11-30T10:00:00Z' },
      { task_id: 'b', task_title: 'Move a sofa', amount_minor: 1_000_000, paid_at: null },
    ],
    held_for_me_now_minor: 625_410,
    held_for_me_count: 3,
    on_way_minor: 300_000,
    on_way_count: 1,
  });
  assert.equal(w.fresh, true);
  assert.equal(w.posterHeld, 1_066_050);
  assert.equal(w.posterHeldCount, 2);
  assert.equal(w.heldTasks?.length, 2);
  // Not the old figure, which also counts the approved 3,000 still being sent.
  assert.equal(w.workerHeld, 625_410);
  assert.equal(w.onWay, 300_000);
  assert.equal(w.workerHeld + w.onWay, base.on_hold_for_me_minor);
});

test('a server without 295 falls back to the old held figures and shows nothing on its way', () => {
  const w = moneyNow(base);
  assert.equal(w.fresh, false);
  assert.equal(w.heldTasks, null);
  assert.equal(w.posterHeldCount, null);
  assert.equal(w.workerHeld, 925_410);
  assert.equal(w.onWay, 0);
});

test('nothing loaded yet', () => {
  const w = moneyNow(null);
  assert.deepEqual([w.posterHeld, w.workerHeld, w.onWay, w.fresh], [0, 0, 0, false]);
});

test('the held count comes from the list when the server sent only the list', () => {
  const w = moneyNow({ ...base, held_tasks: [{ task_id: 'a', task_title: null, amount_minor: 5, paid_at: null }] });
  assert.equal(w.posterHeldCount, 1);
});

test('lines under the figures', () => {
  assert.match(posterHeldLine({ posterHeld: 0, posterHeldCount: 0 }), /Nothing held/);
  assert.equal(posterHeldLine({ posterHeld: 100, posterHeldCount: 1 }), 'For 1 task · will be released after you approve');
  assert.equal(posterHeldLine({ posterHeld: 100, posterHeldCount: 3 }), 'For 3 tasks · will be released after you approve');
  assert.equal(posterHeldLine({ posterHeld: 100, posterHeldCount: null }), 'Released only when you approve the work');
  assert.equal(workerHeldLine({ workerHeld: 100, workerHeldCount: 2 }), 'In 2 tasks you are doing');
  assert.equal(workerHeldLine({ workerHeld: 0, workerHeldCount: 0 }), 'Nothing held for you right now');
  assert.match(onWayLine({ onWay: 5, onWayCount: 1 }), /usually within one working day/);
  assert.match(onWayLine({ onWay: 0, onWayCount: 0 }), /approved/);
});
