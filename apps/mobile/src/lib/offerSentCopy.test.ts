import test from 'node:test';
import assert from 'node:assert/strict';
import { firstName, offerSentCopy } from './offerSentCopy.ts';

test('the plain Offer sent words name the customer by first name', () => {
  const c = offerSentCopy('Meera P', '₹900');
  assert.equal(c.pill, 'Offer sent');
  assert.equal(c.title, '₹900 sent to Meera');
  assert.equal(c.body, 'You’ll get an alert when Meera replies. Most replies come within an hour.');
});

test('a counteroffer says so, and an unknown customer is "the customer"', () => {
  assert.equal(offerSentCopy('Customer', '₹500', true).pill, 'Counteroffer sent');
  assert.equal(firstName('Customer'), 'the customer');
  assert.equal(firstName(null), 'the customer');
  assert.equal(offerSentCopy('', '₹500').title, '₹500 sent to the customer');
});

test('only a hire the server made says hired; a missed or unknown hire says where to look', () => {
  assert.equal(offerSentCopy('Meera P', '₹900', false, 'hired').pill, 'You’re hired');
  assert.match(offerSentCopy('Meera P', '₹900', false, 'missed').body, /not hired yet/);
  assert.match(offerSentCopy('Meera P', '₹900', false, 'unknown').body, /Check My work/);
});
