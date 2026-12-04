import test from 'node:test';
import assert from 'node:assert/strict';
import { GoneEntries, insteadOfGone } from './goneEntries.ts';
import { WebHistory, type HistoryHost } from '../navigation/webHistory.ts';

type E = { screen: string };
const e = (screen: string): E => ({ screen });

test('a stack made before the start-over shows the new root; Home stays Home', () => {
  const root = [e('myTasks')];
  const home = e('home');
  assert.equal(insteadOfGone([home, e('taskDetail')], 0, 1, root), root);
  assert.equal(insteadOfGone([home], 0, 1, root), null);
  assert.deepEqual(insteadOfGone([e('explore'), home], 0, 1, root), [home]);
  // Made at or after the start-over: shown as it was.
  assert.equal(insteadOfGone([e('myTasks'), e('taskManage')], 1, 1, root), null);
});

test('after paying, browser Back never lands on Compare offers, and still reaches Home and leaves', () => {
  const entries: unknown[] = [null];
  let at = 0;
  const host: HistoryHost = {
    history: {
      get state() {
        return entries[at];
      },
      pushState(s) {
        entries.splice(++at, Infinity, s);
      },
      replaceState(s) {
        entries[at] = s;
      },
      back() {
        at -= 1;
      },
    },
    location: { pathname: '/', search: '', hash: '' },
  };
  const h = new WebHistory<E>(host, () => '/');
  const gone = new GoneEntries<E>();

  // The same order NavProvider uses: made() on every commit, startOver() before the reset's own.
  let stack: readonly E[] = [e('home')];
  h.start(stack);
  const commit = (next: readonly E[], how: 'push' | 'replace' | 'none') => {
    gone.made(next);
    stack = next;
    if (how !== 'none') h[how](next);
  };
  const pop = (step: -1 | 1) => {
    at += step;
    const r = h.onPop(entries[at]);
    assert.ok(typeof r === 'object');
    const instead = gone.instead(r.stack);
    commit([...(instead ?? r.stack)], instead ? 'replace' : 'none');
    return stack.map((x) => x.screen).join('>');
  };

  commit([...stack, e('taskDetail')], 'push');
  commit([...stack, e('escrow')], 'push');
  // Nothing is gone before any start-over.
  assert.equal(pop(-1), 'home>taskDetail');
  assert.equal(pop(1), 'home>taskDetail>escrow');

  const root = [e('myTasks')];
  gone.startOver(root);
  commit(root, 'replace');
  commit([...stack, e('taskManage')], 'push');

  assert.equal(pop(-1), 'myTasks');
  assert.equal(pop(-1), 'myTasks'); // was the pre-payment Compare offers page
  assert.equal(pop(-1), 'home');
  assert.equal(at, 0); // nothing of ours behind: the next Back leaves the site
  assert.equal(pop(1), 'myTasks');
  assert.equal(pop(1), 'myTasks');
  assert.equal(pop(1), 'myTasks>taskManage');

  // Signed out: nothing is carried across.
  gone.clear();
  assert.equal(gone.instead([e('taskDetail')]), null);
});
