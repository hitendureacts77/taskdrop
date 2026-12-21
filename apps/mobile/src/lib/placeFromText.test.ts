import test from 'node:test';
import assert from 'node:assert/strict';
import { placeNamedInText } from './placeFromText.ts';

test('a place named after in, at or near', () => {
  assert.equal(placeNamedInText('fix a leaking kitchen tap tomorrow at 6 pm in Kondapur, budget 450 rupees'), 'Kondapur');
  assert.equal(placeNamedInText('need a plumber near Madhapur metro'), 'Madhapur');
  assert.equal(placeNamedInText('paint a wall in Banjara Hills tomorrow'), 'Banjara Hills');
  assert.equal(placeNamedInText('house cleaning at Gachibowli'), 'Gachibowli');
});
test('no place when none is named', () => {
  assert.equal(placeNamedInText('fix my tap tomorrow at 6 pm'), null);
  assert.equal(placeNamedInText('clean my flat in the morning'), null);
  assert.equal(placeNamedInText('need help in my kitchen'), null);
  assert.equal(placeNamedInText('in 2 hours'), null);
  assert.equal(placeNamedInText(''), null);
  assert.equal(placeNamedInText(null), null);
});

test('plan 1.42: a two-word place keeps its ending', () => {
  assert.equal(placeNamedInText('fix a tap at Hitec City tomorrow'), 'Hitec City');
});
