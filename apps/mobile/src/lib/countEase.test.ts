import test from 'node:test';
import assert from 'node:assert/strict';
import { countUpAt, easeOut } from './countEase.ts';

test('the count waits for its delay, then lands exactly on the value', () => {
  assert.equal(countUpAt(0, 1_066_050, 100, 1200, 200), 0);
  assert.equal(countUpAt(0, 1_066_050, 1400, 1200, 200), 1_066_050);
  assert.equal(countUpAt(0, 1_066_050, 5000, 1200, 200, 'quint'), 1_066_050);
});

test('the count only rises and is whole', () => {
  let last = -1;
  for (let ms = 0; ms <= 1300; ms += 16) {
    const v = countUpAt(0, 999_999, ms, 1200, 0, 'quint');
    assert.ok(v >= last, `fell at ${ms} ms`);
    assert.equal(v, Math.round(v));
    last = v;
  }
});

test('counting down from an older value works too', () => {
  assert.equal(countUpAt(5000, 1000, 0, 1000), 5000);
  assert.ok(countUpAt(5000, 1000, 500, 1000) < 5000);
  assert.equal(countUpAt(5000, 1000, 1000, 1000), 1000);
});

test('quint is further along early, so the end settles slowly', () => {
  assert.ok(easeOut(0.3, 'quint') > easeOut(0.3, 'cubic'));
  assert.equal(easeOut(1, 'quint'), 1);
  assert.equal(easeOut(-1), 0);
  assert.equal(countUpAt(0, 10, 0, 0), 10);
});
