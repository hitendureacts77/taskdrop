import test from 'node:test';
import assert from 'node:assert/strict';
import { WON_MAX_AGE_MS, parseSeen, serializeSeen, wonKey, wonMayShowOn, wonPending, wonStepOf, wonView, type WonHire } from './offerWon.ts';
import type { ViewRow } from './taskRows.ts';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const hire = (id: string, minsAgo: number, o: Partial<WonHire> = {}): WonHire => ({
  taskId: id, hiredAt: new Date(NOW - minsAgo * 60000).toISOString(), customer: 'Asha', title: 'Fix a tap', priceMinor: 150000, step: 'pay', hunt: false, ...o,
});
const vr = (state: string, o: Partial<ViewRow> = {}): ViewRow => ({ bucket: 1, state, tone: 'gold', title: 't', priceLabel: '', priceMinor: 0, meta: '', act: 'active', ...o });

test('the next step follows the real state', () => {
  assert.equal(wonStepOf(vr('ACCEPTED · SWIPE TO START')), 'start');
  assert.equal(wonStepOf(vr('WAITING ON PAYMENT')), 'pay');
  assert.equal(wonStepOf(vr('WAITING ON PAYMENT', { wait: 'upi' })), 'upi');
  assert.equal(wonStepOf(vr('WAITING ON PAYMENT', { wait: 'checking' })), 'checking');
  assert.equal(wonStepOf(vr('WAITING ON PAYMENT', { wait: 'confirming' })), 'confirming');
  assert.equal(wonView([{ taskId: 'x', hiredAt: new Date(NOW).toISOString(), customer: 'Asha', title: 't', priceMinor: 1, step: 'confirming', hunt: false }])!.step, 'Payment is being confirmed. You can start right after.');
  assert.equal(wonStepOf(vr('ACTIVE · TIMER RUNNING')), null);
  assert.equal(wonStepOf(vr('DONE · PAID', { bucket: 3 })), null);
});

test('only new hires pop, never twice, newest first', () => {
  const seen = new Set([wonKey(hire('b', 10))]);
  const list = [hire('a', 5), hire('b', 10), hire('old', WON_MAX_AGE_MS / 60000 + 1), hire('c', 60)];
  assert.deepEqual(wonPending(list, seen, NOW).map((h) => h.taskId), ['a', 'c']);
});

test('a re-hire on the same task is a new win', () => {
  const first = hire('a', 120);
  const again = hire('a', 5);
  assert.deepEqual(wonPending([again], new Set([wonKey(first)]), NOW).map((h) => h.taskId), ['a']);
});

test('several wins: the newest shows, with "and N more"', () => {
  const v = wonView(wonPending([hire('a', 5), hire('b', 30), hire('c', 90)], new Set(), NOW))!;
  assert.equal(v.hire.taskId, 'a');
  assert.equal(v.moreLine, 'and 2 more');
  assert.equal(v.headline, 'You won the offer!');
  assert.equal(v.who, 'Asha picked you');
  assert.equal(wonView([]), null);
});

test('Hunt words and the unnamed customer', () => {
  const v = wonView([hire('h', 1, { hunt: true, customer: null, step: 'upi' })])!;
  assert.equal(v.headline, 'Your find was chosen!');
  assert.equal(v.who, 'The customer chose your find');
  assert.equal(v.button, 'Add your UPI');
  assert.equal(v.moreLine, null);
});

test('what is remembered survives a round trip and a bad value', () => {
  assert.deepEqual([...parseSeen(serializeSeen(new Set(['a@1', 'b@2'])))], ['a@1', 'b@2']);
  assert.equal(parseSeen('{oops').size, 0);
  assert.equal(parseSeen(null).size, 0);
  assert.equal(parseSeen(serializeSeen(new Set(Array.from({ length: 200 }, (_, i) => 'k' + i)))).size, 60);
});

test('it waits on sign-in, onboarding and payment screens', () => {
  for (const s of ['welcome', 'setup', 'intro', 'escrow', 'wallet']) assert.equal(wonMayShowOn(s, true), false, s);
  for (const s of ['home', 'myTasks', 'profile', 'explore']) {
    assert.equal(wonMayShowOn(s, true), true, s);
    assert.equal(wonMayShowOn(s, false), true, s);
  }
  // A missed win waits for a main screen; a live one may show over a task page.
  assert.equal(wonMayShowOn('taskDetail', false), false);
  assert.equal(wonMayShowOn('taskDetail', true), true);
});
