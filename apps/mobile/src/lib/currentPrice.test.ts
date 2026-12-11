// H86: Task detail takes the price from the task's current read, not from the list the helper loaded earlier.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { currentPriceMinor } from './currentPrice.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('list price 500, task read 700: the price is 700', () => {
  assert.equal(currentPriceMinor(500, { benchmark_minor: 700 }), 700);
});

test('until the read arrives (or when it has no price), the list price stands', () => {
  assert.equal(currentPriceMinor(500, null), 500);
  assert.equal(currentPriceMinor(500, undefined), 500);
  assert.equal(currentPriceMinor(500, { benchmark_minor: null }), 500);
  assert.equal(currentPriceMinor(500, { benchmark_minor: 0 }), 500);
});

test('accept, default offer and budget all read the one current price on Task detail', () => {
  const state = read('screens/taskDetail/useTaskDetailState.ts');
  assert.match(state, /currentPriceMinor\(listDetail\.amountMinor, fullTask\)/);
  // quote (the default offer) re-seeds from the current price while it is not being edited.
  assert.match(state, /if \(!counterOn\) setQuote\(detail\.amountMinor\)/);
  const panel = read('screens/taskDetail/buildTaskOfferPanel.tsx');
  assert.match(panel, /Accept \$\{formatINR\(detail\.amountMinor\)\}/);
  const layout = read('screens/taskDetail/useTaskDetailLayout.tsx');
  assert.match(layout, /budget: formatINR\(detail\.amountMinor\)/);
});
