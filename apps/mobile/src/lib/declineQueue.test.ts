import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeclineQueue } from './declineQueue.ts';

function rig() {
  const sent: string[] = [];
  const timers = new Map<number, () => void>();
  let n = 0;
  const q = createDeclineQueue({
    send: (id) => sent.push(id),
    onChange: () => {},
    setTimer: (fn) => { timers.set(++n, fn); return n; },
    clearTimer: (h) => { timers.delete(h as number); },
  });
  return { q, sent, fire: () => [...timers.values()].forEach((f) => f()), timers };
}

test('the decline is sent when the wait ends', () => {
  const r = rig();
  r.q.start('a');
  assert.ok(r.q.has('a'));
  assert.deepEqual(r.sent, []);
  r.fire();
  assert.deepEqual(r.sent, ['a']);
  assert.ok(!r.q.has('a'));
});

test('undo cancels with no server call', () => {
  const r = rig();
  r.q.start('a');
  r.q.undo('a');
  r.fire();
  assert.deepEqual(r.sent, []);
  assert.ok(!r.q.has('a'));
});

test('leaving the screen sends what is waiting, once', () => {
  const r = rig();
  r.q.start('a');
  r.q.start('b');
  r.q.undo('b');
  r.q.flush();
  r.fire();
  assert.deepEqual(r.sent, ['a']);
});
