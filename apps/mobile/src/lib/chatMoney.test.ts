import test from 'node:test';
import assert from 'node:assert/strict';
import { chatMoneyLine } from './chatMoney.ts';

test('before payment it never says held', () => {
  assert.equal(chatMoneyLine('awaiting_payment', true, '₹309'), '₹309 · not paid yet');
  assert.equal(chatMoneyLine('awaiting_payment', false, '₹270'), 'You earn ₹270 · waiting for payment');
});

test('held states say held safely', () => {
  for (const s of ['held', 'release_asked', 'refund_asked', 'split_asked'] as const) {
    assert.equal(chatMoneyLine(s, true, '₹309'), '₹309 · held safely');
    assert.equal(chatMoneyLine(s, false, '₹270'), 'You earn ₹270 · held safely');
  }
});

test('after the money moved it is not called held', () => {
  assert.equal(chatMoneyLine('released', true, '₹309'), '₹309 · paid out');
  assert.equal(chatMoneyLine('released', false, '₹270'), 'You earned ₹270 · paid');
  assert.equal(chatMoneyLine('refunded', true, '₹309'), '₹309 · refunded');
  assert.equal(chatMoneyLine('expired', true, '₹309'), '₹309 · not paid, hire ended');
});

test('unknown hold shows no money claim', () => {
  assert.equal(chatMoneyLine(null, true, '₹309'), null);
  assert.equal(chatMoneyLine('held', true, null), null);
});
