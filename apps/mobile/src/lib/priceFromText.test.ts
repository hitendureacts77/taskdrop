import test from 'node:test';
import assert from 'node:assert/strict';
import { priceFromText } from './priceFromText.ts';

test('the owner example gives 450', () => {
  assert.equal(priceFromText('fix a leaking kitchen tap tomorrow at 6 pm in Kondapur, budget 450 rupees'), 450);
});
test('rupee markers, commas and k', () => {
  assert.equal(priceFromText('paint my wall for Rs. 1,500'), 1500);
  assert.equal(priceFromText('need a cook ₹2k'), 2000);
  assert.equal(priceFromText('INR 800 for the job'), 800);
  assert.equal(priceFromText('move a sofa for 450 rupees'), 450);
  assert.equal(priceFromText('wiring work, budget of 12,500'), 12500);
  assert.equal(priceFromText('wiring work, budget 1,50,000 rs'), 150000);
  assert.equal(priceFromText('budget: 700'), 700);
  assert.equal(priceFromText('Budget 1.5k'), 1500);
});
test('quantities, times and phone numbers are never a price', () => {
  assert.equal(priceFromText('clean my 2 BHK flat'), null);
  assert.equal(priceFromText('need help for 3 hours tomorrow at 6 pm'), null);
  assert.equal(priceFromText('budget 6 pm'), null);
  assert.equal(priceFromText('budget 3 hours'), null);
  assert.equal(priceFromText('call me on 9876543210'), null);
  assert.equal(priceFromText('budget 9876543210'), null);
  assert.equal(priceFromText('Rs 9876543210'), null);
  assert.equal(priceFromText('carry 20 kg of rice, 5 km away'), null);
  assert.equal(priceFromText('Fix my tap'), null);
  assert.equal(priceFromText(''), null);
  assert.equal(priceFromText(null), null);
});
test('a price outside the allowed range is ignored', () => {
  assert.equal(priceFromText('budget 5 rupees'), null);
  assert.equal(priceFromText('for 99999999 rupees'), null);
});
