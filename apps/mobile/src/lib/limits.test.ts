import test from 'node:test';
import assert from 'node:assert/strict';
import { indianDigits } from '@taskdrop/rules';
import { MAX_PRICE_INR, MIN_PRICE_INR, maxPriceNote, priceNote, priceState } from './limits.ts';

test('B90 + 1.31 E: an amount is empty, low, ok or over the most (one crore)', () => {
  assert.equal(MAX_PRICE_INR, 1_00_00_000);
  assert.equal(priceState(null), 'empty');
  assert.equal(priceState(0), 'empty');
  assert.equal(priceState(MIN_PRICE_INR - 1), 'low');
  assert.equal(priceState(MIN_PRICE_INR), 'ok');
  assert.equal(priceState(1_00_00_000), 'ok', 'exactly one crore is allowed');
  assert.equal(priceState(1_00_00_001), 'high', 'one crore and one rupee is not');
  assert.equal(priceState(9_99_99_99_999), 'high');
});

test('W3-11: an offer outside the limits gets the post flow plain messages, in Indian grouping', () => {
  assert.equal(priceNote(null), 'The lowest price is ₹20');
  assert.equal(priceNote(0), 'The lowest price is ₹20');
  assert.equal(priceNote(MIN_PRICE_INR - 1), 'The lowest price is ₹20');
  assert.equal(priceNote(1_00_00_001), 'The most a task can be is ₹1,00,00,000');
  assert.equal(maxPriceNote(), 'The most a task can be is ₹1,00,00,000');
  assert.equal(priceNote(MIN_PRICE_INR), null);
  assert.equal(priceNote(MAX_PRICE_INR), null);
});

test('Indian digit grouping does not depend on the phone locale', () => {
  assert.equal(indianDigits(0), '0');
  assert.equal(indianDigits(999), '999');
  assert.equal(indianDigits(1000), '1,000');
  assert.equal(indianDigits(100000), '1,00,000');
  assert.equal(indianDigits(10000000), '1,00,00,000');
  assert.equal(indianDigits(123456789), '12,34,56,789');
});
