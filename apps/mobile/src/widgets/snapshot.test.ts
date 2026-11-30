import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SIGNED_OUT,
  WIDGET_STALE_MS,
  buildEarn,
  buildHire,
  distanceText,
  earnMediumSub,
  earnRowSub,
  earnSmallSub,
  BIG_MAX,
  BIG_MIN,
  BIG_SPACING_EM,
  MEDIUM_LEFT_WIDTH,
  SMALL_TEXT_WIDTH,
  WIDGET_ROWS,
  WIDGET_TASK_LIMIT,
  fitSize,
  isStale,
  lowestText,
  offerSub,
  offersCount,
  offersText,
  textWidth,
  parseSnapshot,
  parseWidgetLink,
  pickHireTask,
  rupeesText,
  shortName,
  widgetUri,
} from './snapshot.ts';

const AREA = { lat: 17.46, lng: 78.36 };
const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';

test('rupees in Indian grouping from paise', () => {
  assert.equal(rupeesText(0), '₹0');
  assert.equal(rupeesText(25000), '₹250');
  assert.equal(rupeesText(235000), '₹2,350');
  assert.equal(rupeesText(12345600), '₹1,23,456');
  assert.equal(rupeesText(123456700), '₹12,34,567');
  assert.equal(rupeesText(-500), '₹0');
  assert.equal(rupeesText(Number.NaN), '₹0');
});

test('distance in metres under a kilometre, one decimal under ten', () => {
  assert.equal(distanceText(0.8), '800 m');
  assert.equal(distanceText(0.01), '100 m');
  assert.equal(distanceText(0.3), '300 m');
  assert.equal(distanceText(1.12), '1.1 km');
  assert.equal(distanceText(2), '2 km');
  assert.equal(distanceText(12.4), '12 km');
  assert.equal(distanceText(null), '');
});

test('names shorten to first name and last initial', () => {
  assert.equal(shortName('Ravi Kumar'), 'Ravi K.');
  assert.equal(shortName('  sana   mehta  '), 'sana M.');
  assert.equal(shortName('Arun Prakash Pillai'), 'Arun P.');
  assert.equal(shortName('Ravi'), 'Ravi');
  assert.equal(shortName(''), 'Someone');
  assert.equal(shortName(null), 'Someone');
  assert.equal(shortName('Ravi 123'), 'Ravi');
});

test('earn top pay, nearest, count and urgent-first rows', () => {
  const s = buildEarn(AREA, [
    { id: 'a', title: 'Stand in a queue', benchmark_minor: 25000, km: 0.3, flag: 'none' },
    { id: 'b', title: 'Help move a sofa', benchmark_minor: 60000, km: 1.1, flag: null },
    { id: 'c', title: 'Puncture', benchmark_minor: 25000, km: 0.8, flag: 'urgent' },
    { id: 'd', title: 'Set up a new TV', benchmark_minor: 40000, km: 1.8 },
  ]);
  assert.equal(s.state, 'ok');
  if (s.state !== 'ok') return;
  assert.equal(s.count, 4);
  assert.equal(s.urgentCount, 1);
  assert.equal(s.capped, false);
  assert.equal(s.top.id, 'b');
  assert.equal(s.top.priceMinor, 60000);
  assert.equal(s.nearestKm, 0.3);
  assert.deepEqual(s.rows.map((r) => r.id), ['c', 'a']);
  assert.equal(earnRowSub(s.rows[0]!), 'Now · 800 m');
  assert.equal(earnRowSub(s.rows[1]!), '300 m');
  assert.equal(earnSmallSub(s), 'Nearest 300 m · 4 tasks');
  assert.equal(earnMediumSub(s), '4 tasks within 5 km');
});

test('earn top pay: nearest of equal prices; no distances', () => {
  const s = buildEarn(AREA, [
    { id: 'a', title: 'A', benchmark_minor: 50000, km: 2 },
    { id: 'b', title: 'B', benchmark_minor: 50000, km: 0.5 },
  ]);
  assert.equal(s.state === 'ok' && s.top.id, 'b');
  const n = buildEarn(AREA, [{ id: 'a', title: 'A', benchmark_minor: 500 }]);
  assert.equal(n.state === 'ok' && earnSmallSub(n), '1 task');
});

test('earn count is honest: 50+ when the read hit its cap', () => {
  const many = Array.from({ length: WIDGET_TASK_LIMIT }, (_, i) => ({ id: `t${i}`, title: `T${i}`, benchmark_minor: 100, km: i / 10 }));
  const s = buildEarn(AREA, many);
  assert.equal(s.state === 'ok' && s.capped, true);
  if (s.state !== 'ok') return;
  assert.equal(earnSmallSub(s), 'Nearest 100 m · 50+ tasks');
  assert.equal(earnMediumSub(s), '50+ tasks within 5 km');
  assert.equal(buildEarn(AREA, many.slice(1)).state === 'ok' && (buildEarn(AREA, many.slice(1)) as { capped: boolean }).capped, false);
});

test('earn empty states', () => {
  assert.deepEqual(buildEarn(null, []), { state: 'noLocation' });
  assert.deepEqual(buildEarn(AREA, []), { state: 'empty', radiusKm: 5 });
  assert.deepEqual(buildEarn(AREA, null), { state: 'empty', radiusKm: 5 });
});

test('hire follows the newest open task with offers', () => {
  const tasks = [
    { id: ID1, title: 'Old with offers', status: 'OPEN', created_at: '2026-11-01T00:00:00Z' },
    { id: ID2, title: 'New, none yet', status: 'OPEN', created_at: '2026-11-20T00:00:00Z' },
    { id: 'x', title: 'Done', status: 'COMPLETED', created_at: '2026-11-25T00:00:00Z' },
  ];
  assert.equal(pickHireTask(tasks, new Map([[ID1, 2]]))?.id, ID1);
  assert.equal(pickHireTask(tasks, new Map())?.id, ID2);
  assert.equal(pickHireTask([], new Map()), null);
});

test('hire offers cheapest first, best marked, three rows, short names', () => {
  const task = { id: ID1, title: 'Fix the kitchen tap', status: 'OPEN', created_at: '2026-11-01T00:00:00Z' };
  const s = buildHire(task, [
    { price_minor: 32000, profiles: { display_name: 'Sana Mehta' } },
    { price_minor: 35000, profiles: { display_name: 'Arun Pillai' } },
    { price_minor: 30000, profiles: { display_name: 'Ravi Kumar' } },
    { price_minor: 40000, profiles: null },
  ]);
  assert.equal(s.state, 'ok');
  if (s.state !== 'ok') return;
  assert.equal(s.count, 4);
  assert.equal(s.lowestMinor, 30000);
  assert.equal(WIDGET_ROWS, 2);
  assert.deepEqual(s.offers, [
    { name: 'Ravi K.', priceMinor: 30000, gapMinor: 0, best: true },
    { name: 'Sana M.', priceMinor: 32000, gapMinor: 2000, best: false },
  ]);
  assert.equal(offerSub(s.offers[0]!), 'Lowest price');
  assert.equal(offerSub(s.offers[1]!), '₹20 more');
  assert.equal(offerSub({ name: 'X', priceMinor: 30000, gapMinor: 0, best: false }), 'Same price');
  assert.equal(lowestText(s.lowestMinor), 'Lowest offer ₹300');
});

test('offer count words: 1 offer, 3 offers', () => {
  assert.deepEqual(offersCount(1), { num: '1', word: 'offer' });
  assert.deepEqual(offersCount(3), { num: '3', word: 'offers' });
  assert.equal(offersText(1), '1 offer');
  assert.equal(offersText(3), '3 offers');
});

test('big figure size comes from the text length and always fits', () => {
  const size = (t: string, w = SMALL_TEXT_WIDTH) => fitSize(t, w, BIG_MAX, BIG_MIN, BIG_SPACING_EM);
  assert.equal(size('3'), BIG_MAX);
  assert.ok(size('₹4,750') <= BIG_MAX);
  assert.ok(size('₹76,430') < size('₹4,750'));
  assert.ok(size('₹12,34,567') < size('₹76,430'));
  for (const t of ['₹0', '₹950', '₹4,750', '₹76,430', '₹1,23,456', '₹12,34,567']) {
    for (const w of [SMALL_TEXT_WIDTH, MEDIUM_LEFT_WIDTH]) {
      const fs = size(t, w);
      assert.ok(fs >= BIG_MIN);
      assert.ok(textWidth(t, fs, BIG_SPACING_EM) <= w, `${t} at ${fs} fits ${w}`);
    }
  }
});

test('hire empty states', () => {
  assert.deepEqual(buildHire(null, null), { state: 'noOffers', taskId: null, taskTitle: null });
  const task = { id: ID1, title: 'Fix the tap', status: 'OPEN', created_at: '2026-11-01T00:00:00Z' };
  assert.deepEqual(buildHire(task, []), { state: 'noOffers', taskId: ID1, taskTitle: 'Fix the tap' });
});

test('stored snapshot read back safely', () => {
  assert.equal(parseSnapshot(null), null);
  assert.equal(parseSnapshot('not json'), null);
  assert.equal(parseSnapshot(JSON.stringify({ v: 2 })), null);
  // An older stored shape is thrown away, not misread.
  assert.equal(parseSnapshot(JSON.stringify({ ...SIGNED_OUT, v: 1 })), null);
  assert.deepEqual(parseSnapshot(JSON.stringify(SIGNED_OUT)), SIGNED_OUT);
  assert.equal(isStale(null), true);
  assert.equal(isStale({ ...SIGNED_OUT, at: 1000 }, 1000 + WIDGET_STALE_MS - 1), false);
  assert.equal(isStale({ ...SIGNED_OUT, at: 1000 }, 1000 + WIDGET_STALE_MS + 1), true);
});

test('widget links round-trip on any app scheme', () => {
  assert.equal(widgetUri('taskdrop', { side: 'worker', taskId: null }), 'taskdrop://widget/earn');
  assert.equal(widgetUri('taskdrop-staging', { side: 'poster', taskId: ID1 }), `taskdrop-staging://widget/hire/task/${ID1}`);
  assert.deepEqual(parseWidgetLink('taskdrop://widget/earn'), { side: 'worker', taskId: null });
  assert.deepEqual(parseWidgetLink(`taskdrop://widget/earn/task/${ID2}`), { side: 'worker', taskId: ID2 });
  assert.deepEqual(parseWidgetLink(`taskdrop-staging://widget/hire/task/${ID1}`), { side: 'poster', taskId: ID1 });
  assert.deepEqual(parseWidgetLink('taskdrop://widget/hire'), { side: 'poster', taskId: null });
  assert.equal(parseWidgetLink('taskdrop://widget/hire/task/not-an-id'), null);
  assert.equal(parseWidgetLink('taskdrop://auth-callback?code=1'), null);
  assert.equal(parseWidgetLink(null), null);
});
