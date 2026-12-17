import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SIGNED_OUT, type WidgetSnapshot } from './snapshot.ts';
import { snapshotToDraw } from './snapshotToDraw.ts';

const snap = (at: number) => ({ ...SIGNED_OUT, at }) as WidgetSnapshot;
const OLD = snap(1);
const FRESH = snap(2);
const WIPED = snap(3);

/** One phone: its stored snapshot, and a sign-out that stores the signed-out one, as clearWidgets does. */
function phone() {
  const p = { stored: OLD as WidgetSnapshot | null, outs: 0, failed: 0 };
  const signOut = () => {
    p.outs += 1;
    p.stored = WIPED;
  };
  const io = {
    load: async () => p.stored,
    save: async (s: WidgetSnapshot) => void (p.stored = s),
    isStale: () => true,
    read: async () => FRESH,
    signOuts: () => p.outs,
    onFail: () => void (p.failed += 1),
  };
  return { p, io, signOut };
}

test('an old snapshot is read again, stored and drawn', async () => {
  const { p, io } = phone();
  assert.equal(await snapshotToDraw(io), FRESH);
  assert.equal(p.stored, FRESH);
});

test('a snapshot that is not old is drawn as it is; a failed read keeps the last one', async () => {
  const { io } = phone();
  assert.equal(await snapshotToDraw({ ...io, isStale: () => false }), OLD);
  const b = phone();
  assert.equal(await snapshotToDraw({ ...b.io, read: async () => Promise.reject(new Error('offline')) }), OLD);
  assert.equal(b.p.failed, 1);
});

test('R15: a sign-out during the read wins: the last person is neither stored nor drawn', async () => {
  const { p, io, signOut } = phone();
  const drawn = await snapshotToDraw({ ...io, read: async () => (signOut(), FRESH) });
  assert.equal(drawn, WIPED);
  assert.equal(p.stored, WIPED);
});

test('R15: a sign-out while the read is being stored, or while the read fails, is not drawn over either', async () => {
  const a = phone();
  assert.equal(await snapshotToDraw({ ...a.io, save: async (s) => ((a.p.stored = s), a.signOut()) }), WIPED);
  const b = phone();
  const fails = async () => {
    b.signOut();
    throw new Error('signed out');
  };
  assert.equal(await snapshotToDraw({ ...b.io, read: fails }), WIPED);
});

test('R15: the widget code counts sign-outs before it stores the signed-out snapshot', () => {
  const s = readFileSync(new URL('./nativeWidgets.android.ts', import.meta.url), 'utf8');
  const clear = s.slice(s.indexOf('export async function clearWidgets'));
  assert.ok(clear.indexOf('generation += 1') < clear.indexOf('saveSnapshot(out)'));
  assert.match(s, /signOuts: \(\) => generation/);
});
