import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NOW_CHOICES,
  NOW_PRICE_DEFAULT,
  NOW_PRICE_MIN,
  countNow,
  isNowTask,
  isUrgentOrEmergency,
  looksLikeEmergency,
  needsHelpNow,
  nowDraft,
  nowFirst,
  stepNowPrice,
  withNowTail,
} from './nowTask.ts';

const t = (id: string, flag: string | null = 'none') => ({ id, flag });

test('an emergency task is flagged emergency, nothing else (urgent is just urgent)', () => {
  assert.equal(isNowTask({ flag: 'emergency' }), true);
  assert.equal(isNowTask({ flag: 'urgent' }), false);
  assert.equal(isUrgentOrEmergency({ flag: 'urgent' }), true);
  assert.equal(isUrgentOrEmergency({ flag: 'emergency' }), true);
  assert.equal(isUrgentOrEmergency({ flag: 'none' }), false);
  assert.equal(isNowTask({ flag: 'unique' }), false);
  assert.equal(isNowTask({ flag: 'none' }), false);
  assert.equal(isNowTask({ flag: null }), false);
  assert.equal(isNowTask(undefined), false);
});

test('nowFirst puts emergency tasks on top and keeps the order inside each group', () => {
  const list = [t('a'), t('b', 'emergency'), t('c', 'urgent'), t('d', 'emergency'), t('e', 'unique')];
  assert.deepEqual(nowFirst(list).map((x) => x.id), ['b', 'd', 'a', 'c', 'e']);
});

test('nowFirst with no emergency task returns the same order, as a new array', () => {
  const list = [t('a'), t('b'), t('c')];
  const out = nowFirst(list);
  assert.deepEqual(out.map((x) => x.id), ['a', 'b', 'c']);
  assert.notEqual(out, list);
  assert.deepEqual(nowFirst([]), []);
});

test('the count line gets its tail only when something needs help now', () => {
  assert.equal(countNow([t('a'), t('b', 'emergency'), t('c', 'emergency'), t('d', 'urgent')]), 2);
  assert.equal(needsHelpNow(0), '');
  assert.equal(needsHelpNow(1), '1 needs help now');
  assert.equal(needsHelpNow(3), '3 need help now');
  assert.equal(withNowTail('7 tasks near you', 1), '7 tasks near you · 1 needs help now');
  assert.equal(withNowTail('7 tasks near you', 0), '7 tasks near you');
});

test('the price stepper moves by 50 and stays between the minimum and the cap', () => {
  assert.equal(NOW_PRICE_DEFAULT, 250);
  assert.equal(stepNowPrice(250, 1, 100000), 300);
  assert.equal(stepNowPrice(250, -1, 100000), 200);
  assert.equal(stepNowPrice(NOW_PRICE_MIN, -1, 100000), NOW_PRICE_MIN);
  assert.equal(stepNowPrice(99950, 1, 100000), 100000);
  assert.equal(stepNowPrice(100000, 1, 100000), 100000);
});

test('a choice is the title; the typed line is the description', () => {
  const d = nowDraft('puncture', '  Rear tyre,   scooter. I am near the petrol pump. ');
  assert.equal(d?.title, 'Puncture');
  assert.equal(d?.description, 'Rear tyre, scooter. I am near the petrol pump.');
  assert.equal(d?.category, 'Repairs & Maintenance');
  assert.equal(d?.pillar, 'services');
});

test('Other emergency needs words, and they become the title', () => {
  assert.equal(nowDraft('other', ''), null);
  assert.equal(nowDraft('other', 'hi'), null);
  const d = nowDraft('other', 'Need a phone charger at the bus stop');
  assert.equal(d?.title, 'Need a phone charger at the bus stop');
  assert.equal(d?.description, 'Need a phone charger at the bus stop');
});

test('no choice means nothing to post, and every choice has a category and a title', () => {
  assert.equal(nowDraft(null, 'anything'), null);
  assert.equal(nowDraft('nope', 'anything'), null);
  assert.deepEqual(NOW_CHOICES.map((c) => c.key), ['puncture', 'locked', 'jump', 'breakdown', 'leak', 'power', 'other']);
  assert.equal(NOW_CHOICES.length, 7);
  assert.equal(NOW_CHOICES.find((c) => c.key === 'queue'), undefined);
  for (const c of NOW_CHOICES) {
    if (c.key !== 'other') assert.equal(nowDraft(c.key, '')?.title, c.label);
  }
});

test('looksLikeEmergency spots things that cannot wait', () => {
  for (const s of ['my bike will not start', 'car stuck in mud', 'need an ambulance for my mother', 'Locked out of my flat', "Scooter won\u2019t start", 'water leaking from the roof', 'jaldi chahiye', 'Gas cylinder smell', 'TYRE burst on the highway']) {
    assert.equal(looksLikeEmergency(s), true, s);
  }
});

test('looksLikeEmergency is false for ordinary tasks and does not match inside words', () => {
  for (const s of ['design a logo for my shop', 'clean my kitchen', 'teach me guitar', '', 'write a gastronomy blog', 'paint the fence']) {
    assert.equal(looksLikeEmergency(s), false, s);
  }
});

test('plan 1.42: after a day an emergency task is still red but no longer on top or counted', () => {
  const now = Date.parse('2026-12-21T10:00:00Z');
  const old = { id: 'old', flag: 'emergency', created_at: '2026-12-02T10:00:00Z' };
  const fresh = { id: 'fresh', flag: 'emergency', created_at: '2026-12-21T08:00:00Z' };
  const plain = { id: 'plain', flag: 'none', created_at: '2026-12-21T09:00:00Z' };
  assert.deepEqual(nowFirst([plain, old, fresh], now).map((x) => x.id), ['fresh', 'plain', 'old']);
  assert.equal(countNow([plain, old, fresh], now), 1);
  assert.equal(isNowTask(old), true);
});
