import test from 'node:test';
import assert from 'node:assert/strict';
import { PAIR_GAP, PAIR_MIN_SIZE, fitMoneyPair, fitMoneySize, moneyEm } from './fitMoney.ts';

// The Hire wallet's card on a 390 px phone: the screen less the page's and the card's 20 px sides.
const CARD = 390 - 80;
const column = (CARD - PAIR_GAP) / 2;

test('ordinary amounts keep the design size, side by side', () => {
  assert.deepEqual(fitMoneyPair('₹0', '₹0', CARD, 30), { stacked: false, size: 30 });
  assert.deepEqual(fitMoneyPair('₹8,250', '₹1,200', CARD, 30), { stacked: false, size: 30 });
});

test('a longer amount shrinks both figures so each stays on one line', () => {
  const { stacked, size } = fitMoneyPair('₹1,25,000', '₹500', CARD, 30);
  assert.equal(stacked, false);
  assert.ok(size < 30 && size >= PAIR_MIN_SIZE, String(size));
  assert.ok(moneyEm('₹1,25,000') * size <= column);
});

test('very large amounts get a row each instead of shrinking to small print', () => {
  for (const amount of ['₹12,34,567.50', '₹99,99,99,999.99']) {
    const { stacked, size } = fitMoneyPair(amount, '₹500', CARD, 30);
    assert.equal(stacked, true, amount);
    assert.ok(size >= PAIR_MIN_SIZE - 4, `${amount}: ${size}`);
    assert.ok(moneyEm(amount) * size <= CARD, amount);
  }
});

test('the worker card figure fits too, and a larger phone text size is allowed for', () => {
  assert.equal(fitMoneySize('₹4,500', CARD, 44), 44);
  for (const scale of [1, 1.3, 2]) {
    const size = fitMoneySize('₹1,23,45,678.90', CARD, 44, scale);
    assert.ok(moneyEm('₹1,23,45,678.90') * size * scale <= CARD, `scale ${scale}`);
  }
  assert.ok(fitMoneyPair('₹8,250', '₹1,200', CARD, 30, 1.6).size < 30);
});
