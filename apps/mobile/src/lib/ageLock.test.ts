import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AGE_LOCK_KEY, birthStep, createAgeLock, isLockRecord, lockRecord, type AgeLockStore } from './ageLock.ts';

function memoryStore(): AgeLockStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => {
      data.set(k, v);
    },
  };
}

test('a fresh device is not locked; locking it sticks', async () => {
  const store = memoryStore();
  const lock = createAgeLock(store, () => new Date('2026-12-03T10:00:00Z'));
  assert.equal(await lock.isLocked(), false);
  await lock.lock();
  assert.equal(await lock.isLocked(), true);
  // A second lock, or a new instance on the same storage (app restart), stays locked.
  await lock.lock();
  assert.equal(await createAgeLock(store).isLocked(), true);
});

test('the lock keeps only a version and a time, never the birth date', async () => {
  const store = memoryStore();
  await createAgeLock(store, () => new Date('2026-12-03T10:00:00Z')).lock();
  const raw = store.data.get(AGE_LOCK_KEY);
  assert.deepEqual(JSON.parse(raw ?? 'null'), { v: 1, at: '2026-12-03T10:00:00.000Z' });
  assert.deepEqual(Object.keys(JSON.parse(lockRecord(new Date()))).sort(), ['at', 'v']);
});

test('any stored value counts as locked (fails closed); empty does not', () => {
  assert.equal(isLockRecord('{"v":1,"at":"x"}'), true);
  assert.equal(isLockRecord('something a later version wrote'), true);
  assert.equal(isLockRecord(''), false);
  assert.equal(isLockRecord(null), false);
  assert.equal(isLockRecord(undefined), false);
});

test('broken storage never throws: reads as unlocked, writes are dropped', async () => {
  const broken: AgeLockStore = {
    getItem: async () => {
      throw new Error('blocked');
    },
    setItem: async () => {
      throw new Error('blocked');
    },
  };
  const lock = createAgeLock(broken);
  assert.equal(await lock.isLocked(), false);
  await assert.doesNotReject(lock.lock());
});

test('the birth step: a locked device refuses any date, even an adult one', () => {
  assert.equal(birthStep(true, 40, 18), 'locked');
  assert.equal(birthStep(true, 12, 18), 'locked');
  assert.equal(birthStep(false, 17, 18), 'under');
  assert.equal(birthStep(false, 18, 18), 'ok');
  assert.equal(birthStep(false, 65, 18), 'ok');
});

// Guard: every place that asks for a birth date checks the lock, and an under-age answer sets it.
test('guard: the sign-in page and the age gate use the device lock', () => {
  const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
  // The steps live in lib/useSignInFlow, shared by the sign-in page and the guest's post sheet (review A2).
  const flow = src('./useSignInFlow.ts');
  assert.match(flow, /birthStep\(/, 'the sign-in steps must decide the birth step with birthStep()');
  assert.match(flow, /ageLock\.lock\(\)/, 'the sign-in steps must lock the device on an under-age date');
  for (const page of ['../screens/AccessScreen.tsx', '../components/GuestPostSheet.tsx']) {
    const access = src(page);
    assert.match(access, /useSignInFlow\(/, `${page} must use the shared sign-in steps`);
    assert.match(access, /<AgeLocked\b/, `${page} must show the lock screen, not the date field, when locked`);
  }
  const gate = src('../components/AgeGate.tsx');
  assert.match(gate, /ageLock\.isLocked\(\)/, 'AgeGate must check the device lock before asking');
  assert.match(gate, /<AgeLocked\b/, 'AgeGate must show the lock screen when locked');
  const data = src('../data/age.ts');
  assert.match(data, /ageLock\.lock\(\)/, 'a server turn-away must lock the device too');
});

test('guard: the lock never stores or logs the birth date', () => {
  // The code only: the comments explain the birth date at length.
  const src = readFileSync(new URL('./ageLock.ts', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(src, /console\./);
  assert.doesNotMatch(src, /\b(birth|dob)(_?date)?\b\s*[:=]/i);
});
