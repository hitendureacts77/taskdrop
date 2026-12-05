import test from 'node:test';
import assert from 'node:assert/strict';
import { PRICE_LIMITS, priceUnitProblem, unitTotalMinor } from '@taskdrop/rules';
import { PRICE_UNIT_CHOICES, cleanQty, countShort, postedPrice, priceUnitFromLabel, priceUnitLabel, unitLine, unitSum } from './priceUnit.ts';

test('the posted price is the rate times the count; a whole task is the amount, as before', () => {
  assert.deepEqual(postedPrice({ unit: 'task', rate: 600, qty: null, topUpPct: 0 }), { rate: 600, total: 600 });
  assert.deepEqual(postedPrice({ unit: 'hour', rate: 200, qty: 3, topUpPct: 0 }), { rate: 200, total: 600 });
  assert.deepEqual(postedPrice({ unit: 'day', rate: 800, qty: 5, topUpPct: 0 }), { rate: 800, total: 4000 });
  assert.deepEqual(postedPrice({ unit: 'month', rate: 15000, qty: 2, topUpPct: 0 }), { rate: 15000, total: 30000 });
  // No count yet: nothing to post.
  assert.equal(postedPrice({ unit: 'hour', rate: 200, qty: null, topUpPct: 0 }).total, 0);
});

test('the top-up goes on the rate in whole rupees, so the total stays an exact multiple', () => {
  const p = postedPrice({ unit: 'hour', rate: 199, qty: 3, topUpPct: 5 });
  assert.equal(p.rate, 209); // 208.95 rounds to 209
  assert.equal(p.total, 627);
  assert.equal(p.total * 100, unitTotalMinor(199, 3, 5), 'the app and the rules agree');
  assert.equal(priceUnitProblem({ unit: 'hour', qty: 3, rateMinor: p.rate * 100, totalMinor: p.total * 100 }), null);
});

test('the server rule: unit, count range, whole rupees, and total = rate x count', () => {
  const ok = { unit: 'hour', qty: 3, rateMinor: 20000, totalMinor: 60000 };
  assert.equal(priceUnitProblem(ok), null);
  assert.equal(priceUnitProblem({ unit: 'task', qty: null, rateMinor: undefined, totalMinor: 60000 }), null, 'old builds send no unit');
  assert.match(priceUnitProblem({ ...ok, unit: 'week' })!, /how the price is counted/);
  assert.match(priceUnitProblem({ ...ok, qty: 0 })!, /from 1 to 200/);
  assert.match(priceUnitProblem({ ...ok, qty: 201 })!, /from 1 to 200/);
  assert.match(priceUnitProblem({ ...ok, unit: 'day', qty: 91, totalMinor: 20000 * 91 })!, /from 1 to 90/);
  assert.match(priceUnitProblem({ ...ok, unit: 'month', qty: 13, totalMinor: 20000 * 13 })!, /from 1 to 12/);
  assert.match(priceUnitProblem({ ...ok, qty: 2.5 })!, /how many/);
  assert.match(priceUnitProblem({ ...ok, qty: '3' })!, /how many/);
  assert.match(priceUnitProblem({ ...ok, rateMinor: 20050, totalMinor: 60150 })!, /whole rupees/);
  assert.match(priceUnitProblem({ ...ok, rateMinor: undefined })!, /whole rupees/);
  assert.match(priceUnitProblem({ ...ok, totalMinor: 70000 })!, /times the/);
  assert.match(priceUnitProblem({ unit: 'task', qty: 3, rateMinor: 20000, totalMinor: 60000 })!, /no count/);
  // The total's own limits are checked where the total is: a valid unit can still make too big a total.
  assert.ok(unitTotalMinor(1000, 200) <= PRICE_LIMITS.MAX_MINOR);
  assert.ok(unitTotalMinor(1_000_000, 12) > PRICE_LIMITS.MAX_MINOR);
});

test('the count box keeps a whole number within the unit', () => {
  assert.equal(cleanQty('', 'hour'), null);
  assert.equal(cleanQty('3', 'hour'), 3);
  assert.equal(cleanQty('0', 'hour'), 1);
  assert.equal(cleanQty('2.5', 'day'), 25, 'the point is dropped, like the rupee boxes');
  assert.equal(cleanQty('999', 'day'), 90);
  assert.equal(cleanQty('40', 'month'), 12);
  assert.equal(cleanQty('abc', 'hour'), null);
});

test('workers see the rate and the count compactly; old and whole-task prices show nothing extra', () => {
  assert.equal(unitLine({ benchmark_minor: 60000, price_unit: 'hour', price_qty: 3 }), '₹200/hr · 3 hrs');
  assert.equal(unitLine({ benchmark_minor: 80000, price_unit: 'day', price_qty: 1 }), '₹800/day · 1 day');
  assert.equal(unitLine({ benchmark_minor: 3000000, price_unit: 'month', price_qty: 2 }), '₹15,000/month · 2 months');
  assert.equal(unitLine({ benchmark_minor: 60000, price_unit: 'task', price_qty: null }), null);
  assert.equal(unitLine({ benchmark_minor: 60000 }), null, 'a task from before the columns');
  assert.equal(unitLine({ benchmark_minor: 60000, price_unit: 'hour', price_qty: null }), null);
  // After a later top-up raise the total may not divide evenly: the rate is rounded.
  assert.equal(unitLine({ benchmark_minor: 63000, price_unit: 'hour', price_qty: 4 }), '₹158/hr · 4 hrs');
  assert.equal(countShort('hour', 1), '1 hr');
});

test('the Budget sum line', () => {
  assert.equal(unitSum('hour', 200, 3), '₹200 / hour × 3 hours = ₹600');
  assert.equal(unitSum('month', 15000, 1), '₹15,000 / month × 1 month = ₹15,000');
  assert.equal(unitSum('task', 600, null), null);
  assert.equal(unitSum('hour', 200, null), null);
});

test('"Price is for" is a drop-down of labels that starts on the whole task (owner video, 4 Dec 2026)', () => {
  assert.equal(PRICE_UNIT_CHOICES[0]!.key, 'task', 'the first choice, and so the default, is the whole task');
  assert.deepEqual(PRICE_UNIT_CHOICES.map((c) => c.label), ['Whole task', 'Per hour', 'Per day', 'Per month']);
  for (const c of PRICE_UNIT_CHOICES) {
    assert.equal(priceUnitFromLabel(priceUnitLabel(c.key)), c.key, c.label);
  }
  // The web <select> has an empty "Choose" row: picking it (or anything unknown) is the whole task.
  assert.equal(priceUnitFromLabel(''), 'task');
  assert.equal(priceUnitFromLabel('Per fortnight'), 'task');
});
