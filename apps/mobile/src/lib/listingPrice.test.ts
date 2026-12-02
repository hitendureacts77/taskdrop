import test from 'node:test';
import assert from 'node:assert/strict';
import { listingPriceIssue } from './listingPrice.ts';

test('no price means "ask for a quote" and is fine', () => {
  assert.equal(listingPriceIssue(0), null);
  assert.equal(listingPriceIssue(NaN), null);
});

test('the minimum is the rules minimum (₹20), the maximum ₹1,00,000', () => {
  assert.match(listingPriceIssue(19)!, /at least ₹20\b/);
  assert.equal(listingPriceIssue(20), null);
  assert.equal(listingPriceIssue(50), null);
  assert.equal(listingPriceIssue(100_000), null);
  assert.match(listingPriceIssue(100_001)!, /at most ₹1,00,000/);
});
