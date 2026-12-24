import test from 'node:test';
import assert from 'node:assert/strict';
import { exactPlace } from './exactPlace.ts';

const pin = { lat: 17.450612, lng: 78.392845 };
const pinUrl = 'https://www.google.com/maps/search/?api=1&query=17.450612,78.392845';

test('the hired worker gets the address, and the link opens the exact pin', () => {
  assert.deepEqual(exactPlace({ worker: true, address: ' Flat 302, Street 5 ', pin, area: 'Madhapur' }), {
    text: 'Flat 302, Street 5', pinOnly: false, url: pinUrl, copy: 'Flat 302, Street 5',
  });
});

test('only a pin: the area in words, the exact spot in the link, and Copy gives the link', () => {
  assert.deepEqual(exactPlace({ worker: true, address: null, pin, area: 'Madhapur' }), { text: 'Madhapur', pinOnly: true, url: pinUrl, copy: pinUrl });
  assert.equal(exactPlace({ worker: true, pin, area: null })?.text, 'Marked on the map');
});

test('an address without a pin is searched for by its words, safely encoded', () => {
  assert.equal(exactPlace({ worker: true, address: 'Flat 4 & 5, MG Rd' })?.url, 'https://www.google.com/maps/search/?api=1&query=Flat%204%20%26%205%2C%20MG%20Rd');
});

test('nothing for an online task, before the work starts (the server sends neither), or for the customer', () => {
  assert.equal(exactPlace({ worker: true, address: null, pin: null, area: 'Madhapur' }), null);
  assert.equal(exactPlace({ worker: true, address: '  ', pin: { lat: NaN, lng: 1 } }), null);
  assert.equal(exactPlace({ worker: false, address: 'Flat 302', pin }), null);
});
