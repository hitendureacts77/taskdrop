import test from 'node:test';
import assert from 'node:assert/strict';
import { deliveryIn, fromRate, jobsDoneText, sendTaskParams, serviceDistance, serviceFactRows } from './serviceFacts.ts';

const inr = (m: number) => '₹' + Math.round(m / 100);

// Owner, 2 Dec 2026: the worker's service page showed a place in the jobs row, a poster stat, "Complete by", and "Not shared".
test('a listing\'s delivery reads as the list card says it', () => {
  assert.equal(deliveryIn(2880), '~2 days');
  assert.equal(deliveryIn(1440), '~1 day');
  assert.equal(deliveryIn(60), '~1 day');
  assert.equal(deliveryIn(0), null);
  assert.equal(deliveryIn(null), null);
});

test('a service\'s rate reads "From ₹450", and none reads nothing', () => {
  assert.equal(fromRate(45000, inr), 'From ₹450');
  assert.equal(fromRate(0, inr), null);
  assert.equal(fromRate(undefined, inr), null);
});

test('jobs done carries the worker\'s own record, never a request count', () => {
  assert.equal(jobsDoneText(12, 4.8, 9), '12 tasks · ★ 4.8 (9)');
  assert.equal(jobsDoneText(1, 0, 0), '1 task · no reviews yet');
  assert.equal(jobsDoneText(3, 4.5, 0), '3 tasks · no reviews yet');
  assert.equal(jobsDoneText(0, 0, 0), 'No tasks yet');
  assert.equal(jobsDoneText(null, 4.8, 9), null);
});

test('distance is one wording for the same two places, and nothing when either has none', () => {
  const me = { lat: 17.4486, lng: 78.3908 };
  const there = { lat: 17.4486, lng: 78.3912 };
  assert.equal(serviceDistance(me, there), 'Within 1 km');
  assert.equal(serviceDistance(me, there), serviceDistance(me, there));
  assert.match(serviceDistance(me, { lat: 17.46, lng: 78.4 })!, /^\d+\.\d km$/);
  assert.match(serviceDistance(me, { lat: 18.5, lng: 79.5 })!, /^\d+ km$/);
  assert.equal(serviceDistance({ lat: null, lng: null }, there), null);
  assert.equal(serviceDistance(me, { lat: null, lng: null }), null);
});

const base = {
  priceMinor: 45000,
  minutes: 2880,
  area: 'Madhapur, Hyderabad',
  remote: false,
  distance: '1.5 km',
  jobsDone: 4,
  ratingAvg: 4.8,
  ratingCount: 3,
  lastSeenLabel: 'Active now',
};

test('a service page lists jobs, delivery, area, distance and last seen, in that order', () => {
  const rows = serviceFactRows(base);
  assert.deepEqual(rows.map((r) => r.label), ['Tasks done', 'Delivers in', 'Area', 'Distance', 'Last seen']);
  assert.equal(rows[0]!.value, '4 tasks · ★ 4.8 (3)');
  assert.equal(rows[1]!.value, '~2 days');
  assert.equal(rows[2]!.value, 'Madhapur, Hyderabad');
  assert.equal(rows[4]!.value, 'Active now');
});

test('the place is never in the jobs row, and there is no "Complete by" or "Not shared"', () => {
  const rows = serviceFactRows({ ...base, jobsDone: null, distance: null });
  assert.ok(!rows.some((r) => r.label === 'Jobs done'));
  assert.ok(!rows.some((r) => /complete by|not shared/i.test(r.label + r.value)));
  assert.ok(!rows.some((r) => r.label === 'Distance'));
});

test('a remote service says so and has no distance', () => {
  const rows = serviceFactRows({ ...base, remote: true, area: null, distance: '1.5 km' });
  assert.deepEqual(rows.map((r) => r.label), ['Tasks done', 'Delivers in', 'Where', 'Last seen']);
  assert.equal(rows[2]!.value, 'Remote / online');
});

test('a worker that could not be read has no last-seen row', () => {
  const rows = serviceFactRows({ ...base, lastSeenLabel: null });
  assert.ok(!rows.some((r) => r.label === 'Last seen'));
});

test('"Send <worker> a task" opens empty: no listing text, the worker named, the category carried', () => {
  const p = sendTaskParams({ id: 'w1', name: 'Lakshmi Chowdary' }, { service: 'Maths tutor', category: 'Tutoring & Education' });
  assert.deepEqual(p.preferWorker, { id: 'w1', name: 'Lakshmi Chowdary' });
  assert.ok(!('prompt' in p));
  assert.match(p.placeholder, /^What do you need Lakshmi to do\?/);
  assert.ok(!p.placeholder.includes('I will tutor'));
  assert.equal(p.placeholder, 'What do you need Lakshmi to do? E.g. maths tutor needed this week');
  assert.equal(p.category, 'Tutoring & Education');
});

test('a group name is not a category to pre-select, and a listing with no title still has a placeholder', () => {
  const p = sendTaskParams({ id: 'w2', name: 'Venkat Rao' }, { service: '', category: 'Services' });
  assert.ok(!('category' in p));
  assert.equal(p.placeholder, 'What do you need Venkat to do? Say it in your own words');
});
