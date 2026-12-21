import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FILTERS,
  changedFilters,
  cleanPrice,
  dropOptions,
  filterJobs,
  filterList,
  jobsSummary,
  mapPillText,
  matchesJob,
  narrowsJobs,
  parseSavedFilters,
  priceLabel,
  PRICE_PRESETS,
  taskKm,
  searchTail,
} from './mapFilters.ts';
import { matchesSearch } from './findWorkRead.ts';

const KONDAPUR = { lat: 17.4699, lng: 78.3578 };
const NOW = Date.parse('2026-11-11T08:00:00Z');
const BY_PAY = { ...DEFAULT_FILTERS, sort: 'pay' as const };
type Extra = { assignment_mode?: string | null; due_at?: string | null; flag?: string | null };
const job = (id: string, lat: number | null, lng: number | null, rupees: number, created = '2026-11-09T08:00:00Z', extra: Extra = {}) => ({
  id,
  loc_lat: lat,
  loc_lng: lng,
  benchmark_minor: rupees * 100,
  created_at: created,
  ...extra,
});
// About 2 km, 8 km and 40 km from Kondapur, then two remote jobs.
const near = job('near', 17.45, 78.36, 500, '2026-11-09T09:00:00Z', { assignment_mode: 'auto', flag: 'urgent' });
const mid = job('mid', 17.43, 78.42, 1200, '2026-11-09T08:00:00Z', { due_at: '2026-11-11T20:00:00Z' });
const far = job('far', 17.8, 78.4, 3000);
const home1 = job('home1', null, null, 800, '2026-11-09T10:00:00Z', { assignment_mode: 'auto', due_at: '2026-11-20T10:00:00Z' });
const home2 = job('home2', null, null, 300);
const pinned = [near, mid, far];
const remote = [home1, home2];
const ids = (rows: { id: string }[]) => rows.map((j) => j.id);

test('the distance is measured from the chosen place, and remote jobs ride along', () => {
  assert.deepEqual(ids(filterJobs(pinned, remote, KONDAPUR, { ...BY_PAY, km: 10 }, NOW)), ['mid', 'home1', 'near', 'home2']);
  assert.ok(ids(filterJobs(pinned, remote, KONDAPUR, { ...DEFAULT_FILTERS, km: 50 }, NOW)).includes('far'));
});

test('Nearby drops the remote jobs; Remote drops every pinned one', () => {
  assert.deepEqual(ids(filterJobs(pinned, remote, KONDAPUR, { ...BY_PAY, work: 'local' }, NOW)), ['mid', 'near']);
  assert.deepEqual(ids(filterJobs(pinned, remote, KONDAPUR, { ...BY_PAY, work: 'remote' }, NOW)), ['home1', 'home2']);
});

test('the price range is inclusive at both ends, and 0 leaves an end open', () => {
  assert.deepEqual(ids(filterJobs(pinned, remote, KONDAPUR, { ...BY_PAY, minPay: 1000 }, NOW)), ['mid']);
  assert.deepEqual(ids(filterJobs(pinned, remote, KONDAPUR, { ...BY_PAY, maxPay: 500 }, NOW)), ['near', 'home2']);
  assert.deepEqual(ids(filterJobs(pinned, remote, KONDAPUR, { ...BY_PAY, minPay: 300, maxPay: 800 }, NOW)), ['home1', 'near', 'home2']);
});

test('the three orders', () => {
  assert.deepEqual(ids(filterJobs(pinned, remote, KONDAPUR, { ...DEFAULT_FILTERS, sort: 'near' }, NOW)), ['near', 'mid', 'home1', 'home2']);
  assert.deepEqual(ids(filterJobs(pinned, remote, KONDAPUR, { ...DEFAULT_FILTERS, sort: 'new' }, NOW)), ['home1', 'near', 'mid', 'home2']);
});

test('Auto-hire and Open to counter offers: one on keeps that kind, both on keeps both', () => {
  const all = { ...DEFAULT_FILTERS, km: 50 };
  assert.deepEqual(ids(filterJobs(pinned, remote, KONDAPUR, { ...all, auto: true }, NOW)).sort(), ['home1', 'near']);
  assert.deepEqual(ids(filterJobs(pinned, remote, KONDAPUR, { ...all, offers: true }, NOW)).sort(), ['far', 'home2', 'mid']);
  assert.equal(filterJobs(pinned, remote, KONDAPUR, { ...all, auto: true, offers: true }, NOW).length, 5);
});

test('Due in 24 hours keeps urgent jobs and ones due by tomorrow', () => {
  assert.deepEqual(ids(filterJobs(pinned, remote, KONDAPUR, { ...DEFAULT_FILTERS, km: 50, dueSoon: true }, NOW)).sort(), ['mid', 'near']);
  assert.equal(matchesJob(home1, { ...DEFAULT_FILTERS, dueSoon: true }, NOW), false);
});

test('with no place the map shows only remote jobs, but the list still shows every job', () => {
  assert.deepEqual(ids(filterJobs(pinned, remote, null, BY_PAY, NOW)), ['home1', 'home2']);
  assert.equal(filterList([...pinned, ...remote], null, BY_PAY, NOW).length, 5);
  assert.deepEqual(ids(filterList([...pinned, ...remote], null, { ...BY_PAY, work: 'local' }, NOW)), ['far', 'mid', 'near']);
});

test('with a place the list shows the same jobs as the map', () => {
  const f = { ...DEFAULT_FILTERS, km: 10 };
  assert.deepEqual(ids(filterList([...pinned, ...remote], KONDAPUR, f, NOW)), ids(filterJobs(pinned, remote, KONDAPUR, f, NOW)));
});

test('price labels and clean ranges', () => {
  assert.equal(priceLabel({ minPay: 0, maxPay: 0 }), 'Any price');
  assert.equal(priceLabel({ minPay: 0, maxPay: 300 }), 'Under ₹300');
  assert.equal(priceLabel({ minPay: 5000, maxPay: 0 }), '₹5,000+');
  assert.equal(priceLabel({ minPay: 300, maxPay: 1000 }), '₹300–₹1,000');
  assert.deepEqual(cleanPrice(900, 200), { minPay: 200, maxPay: 900 });
  assert.deepEqual(cleanPrice(-5, 2_000_000), { minPay: 0, maxPay: 1_000_000 });
  assert.deepEqual(cleanPrice(500, 0), { minPay: 500, maxPay: 0 });
});

test('saved filters are read safely, older saves too', () => {
  assert.deepEqual(parseSavedFilters(null), DEFAULT_FILTERS);
  assert.deepEqual(parseSavedFilters('not json'), DEFAULT_FILTERS);
  assert.deepEqual(parseSavedFilters('{"km":250,"minPay":777,"work":"remote","sort":"new","v":2}'), { ...DEFAULT_FILTERS, km: 100, minPay: 777, work: 'remote', sort: 'new' });
  assert.deepEqual(parseSavedFilters('{"minPay":900,"maxPay":100,"auto":true,"dueSoon":"yes"}'), { ...DEFAULT_FILTERS, minPay: 100, maxPay: 900, auto: true });
});

test('the Filters badge and what narrows the jobs', () => {
  assert.equal(changedFilters(DEFAULT_FILTERS), 0);
  assert.equal(changedFilters({ ...DEFAULT_FILTERS, km: 50 }), 0);
  assert.equal(changedFilters({ ...DEFAULT_FILTERS, minPay: 500, maxPay: 900, work: 'remote', auto: true }), 3);
  assert.equal(narrowsJobs({ ...DEFAULT_FILTERS, sort: 'new' }), false);
  assert.equal(narrowsJobs({ ...DEFAULT_FILTERS, dueSoon: true }), true);
});

test('one-tap ways out when little matches', () => {
  const keys = dropOptions({ ...DEFAULT_FILTERS, auto: true, minPay: 500, work: 'local' }).map((o) => o.key);
  assert.deepEqual(keys, ['auto', 'price', 'work', 'km']);
  assert.equal(dropOptions({ ...DEFAULT_FILTERS, km: 100 }).length, 0);
  assert.equal(dropOptions({ ...DEFAULT_FILTERS, work: 'remote' }).some((o) => o.key === 'km'), false);
});

test('the summary line', () => {
  assert.equal(jobsSummary(4, 3, 10, 'all'), '4 tasks within 10 km · 3 remote');
  assert.equal(jobsSummary(1, 0, 5, 'all'), '1 task within 5 km');
  assert.equal(jobsSummary(4, 3, 10, 'remote'), '3 tasks you can do remotely');
});

test('B179: the one-tap price ranges never overlap and add up to Any price', () => {
  const rows = [100, 299, 300, 650, 1000, 4999, 5000, 9000].map((r, i) => job(`p${i}`, KONDAPUR.lat, KONDAPUR.lng, r));
  const counts = PRICE_PRESETS.map((p) => filterList(rows, KONDAPUR, { ...DEFAULT_FILTERS, minPay: p.min, maxPay: p.max }, NOW).length);
  assert.deepEqual(counts, [8, 2, 2, 2, 2]);
  assert.equal(counts.slice(1).reduce((a, b) => a + b, 0), counts[0]);
  // A typed ceiling that is not a range edge still takes jobs at exactly that price.
  assert.equal(filterList(rows, KONDAPUR, { ...DEFAULT_FILTERS, maxPay: 650 }, NOW).length, 4);
});

test('B170: a count that hit the read cap says "at least", never the cap as a count', () => {
  assert.equal(jobsSummary(200, 3, 25, 'all', { near: true }), '200+ tasks within 25 km · 3 remote');
  assert.equal(jobsSummary(62, 200, 10, 'all', { home: true }), '62 tasks within 10 km · 200+ remote');
  assert.equal(jobsSummary(0, 200, 10, 'remote', { home: true }), '200+ tasks you can do remotely');
  assert.equal(jobsSummary(40, 0, 25, 'local'), '40 tasks within 25 km');
});

test('map pill names both counts when the map shows more than the reach (W2-17)', () => {
  const w = { one: 'job', many: 'jobs' };
  assert.equal(mapPillText(0, 0, 10, w), 'No jobs on this part of the map');
  assert.equal(mapPillText(1, 1, 10, w), '1 job on the map');
  assert.equal(mapPillText(62, 62, 10, w), '62 jobs on the map');
  assert.equal(mapPillText(110, 62, 10, w), '110 jobs on the map · 62 within 10 km');
});

test('a job whose date has passed stays listed in the usual order, and is not "due soon" (plan 1.19 J)', () => {
  const late = job('late', 17.45, 78.36, 5000, '2026-11-10T08:00:00Z', { due_at: '2026-11-10T20:00:00Z' });
  // Highest pay: first by pay, as any open job would be.
  assert.equal(ids(filterJobs([late, ...pinned], remote, KONDAPUR, { ...DEFAULT_FILTERS, km: 10 }, NOW))[0], 'late');
  assert.equal(ids(filterList([late], null, DEFAULT_FILTERS, NOW))[0], 'late');
  assert.equal(matchesJob(late, { ...DEFAULT_FILTERS, dueSoon: true }, NOW), false);
});

test('taskKm gives the distance for a pinned task and nothing for a remote one or with no place', () => {
  const km = taskKm(KONDAPUR, { loc_lat: 17.4486, loc_lng: 78.3908 });
  assert.ok(km !== undefined && km > 3 && km < 5, String(km));
  assert.equal(taskKm(KONDAPUR, { loc_lat: null, loc_lng: null }), undefined);
  assert.equal(taskKm(null, { loc_lat: 17.4, loc_lng: 78.3 }), undefined);
});

test('a typed custom max is inclusive: a ₹1,000 job stays under a ₹1,000 ceiling', () => {
  const rows = [job('a', KONDAPUR.lat, KONDAPUR.lng, 999), job('b', KONDAPUR.lat, KONDAPUR.lng, 1000), job('c', KONDAPUR.lat, KONDAPUR.lng, 1001)];
  const ids = (f: Partial<typeof DEFAULT_FILTERS>) => filterList(rows, KONDAPUR, { ...DEFAULT_FILTERS, ...f }, NOW).map((j) => j.id).sort();
  assert.deepEqual(ids({ maxPay: 1000 }), ['a', 'b']);
  assert.deepEqual(ids({ minPay: 100, maxPay: 1000 }), ['a', 'b']);
  // The real one-tap range still leaves the edge to the next range.
  assert.deepEqual(ids({ minPay: 300, maxPay: 1000 }), ['a']);
});

test('1.30 E: the map counts every task the Home card counts, and a search it keeps from the list is said on its line', () => {
  // Home's card: every pinned task within 10 km of the place. 124 there, like staging around Kondapur on 5 Dec.
  const near = Array.from({ length: 124 }, (_, i) => ({ ...job(`n${i}`, KONDAPUR.lat + (i % 10) * 0.005, KONDAPUR.lng, 500 + i), title: i < 3 ? 'Maths tuition for class 8' : 'Fix my tap' }));
  const remote = Array.from({ length: 38 }, (_, i) => ({ ...job(`r${i}`, null, null, 400), title: i === 0 ? 'Teach maths online' : 'Write my bio' }));
  const homeCard = near.filter((j) => matchesJob(j, DEFAULT_FILTERS, NOW)).length;
  // The map: its own filters, then the list's search (empty = every task).
  const onMap = (query: string, ids: ReadonlySet<string> | null) => {
    const keep = (j: { id: string; title: string }) => matchesSearch(j, query, ids);
    const shown = filterJobs(near.filter(keep), remote.filter(keep), KONDAPUR, DEFAULT_FILTERS, NOW);
    const nearCount = shown.filter((j) => j.loc_lat != null).length;
    return { nearCount, line: `${jobsSummary(nearCount, shown.length - nearCount, 10, 'all')}${searchTail(query)}` };
  };
  const all = onMap('', null);
  assert.equal(all.nearCount, homeCard);
  assert.equal(all.line, '124 tasks within 10 km · 38 remote');
  // A search left in the list's box narrows the map, and the line says which search, as the list's line does.
  const found = new Set([...near.slice(0, 3), remote[0]!].map((j) => j.id));
  const searched = onMap('maths tuition', found);
  assert.equal(searched.line, '3 tasks within 10 km · 1 remote for “maths tuition”');
  assert.equal(searchTail('  '), '');
});
test('the list starts on Best match: newest first with no search, the server order while one is active', () => {
  assert.equal(DEFAULT_FILTERS.sort, 'best');
  const rows = [job('old', 17.47, 78.36, 100, '2026-11-01T08:00:00Z'), job('new', 17.47, 78.36, 100, '2026-11-09T08:00:00Z')];
  assert.deepEqual(filterList(rows, KONDAPUR, DEFAULT_FILTERS, NOW).map((j) => j.id), ['new', 'old']);
  assert.deepEqual(filterList(rows, KONDAPUR, DEFAULT_FILTERS, NOW, true).map((j) => j.id), ['old', 'new']);
  // An explicit choice still sorts, search or not.
  assert.deepEqual(filterList(rows, KONDAPUR, { ...DEFAULT_FILTERS, sort: 'new' }, NOW, true).map((j) => j.id), ['new', 'old']);
});
test('a save from before Best match keeps its old default as Best match, a new save keeps Newest', () => {
  assert.equal(parseSavedFilters('{"sort":"new"}').sort, 'best');
  assert.equal(parseSavedFilters('{"sort":"new","v":2}').sort, 'new');
});
