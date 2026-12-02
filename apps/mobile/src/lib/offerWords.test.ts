import test from 'node:test';
import assert from 'node:assert/strict';
import { offerSentWords } from './offerWords.ts';

test('only a hire the server made is called a hire', () => {
  assert.match(offerSentWords('Offer sent', 'hired'), /hired!/);
  assert.equal(offerSentWords('Offer sent', 'missed'), 'Offer sent. You’re not hired yet');
  assert.equal(offerSentWords('Offer sent', 'unknown'), 'Offer sent. Check My work to see if you’re hired');
  assert.equal(offerSentWords('Offer sent'), 'Offer sent');
});
