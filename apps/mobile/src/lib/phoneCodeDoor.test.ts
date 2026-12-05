import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneCodeOffered, phoneDoorOpen } from './phoneCodeDoor.ts';

// No texted codes for people (owner, 5 Dec 2026): the number box is for test browsers only.
test('the phone door stays shut for a normal visitor', () => {
  assert.equal(phoneDoorOpen({ webdriver: false, search: '', remembered: false }), false);
  assert.equal(phoneDoorOpen({ webdriver: false, search: '?page=terms', remembered: false }), false);
  assert.equal(phoneDoorOpen({ webdriver: false, search: '?phone-door=10', remembered: false }), false);
});

test('the phone door opens for an automated test browser', () => {
  assert.equal(phoneDoorOpen({ webdriver: true, search: '', remembered: false }), true);
});

test('the phone door opens with ?phone-door=1 and stays open for the tab once remembered', () => {
  assert.equal(phoneDoorOpen({ webdriver: false, search: '?phone-door=1', remembered: false }), true);
  assert.equal(phoneDoorOpen({ webdriver: false, search: '?a=b&phone-door=1', remembered: false }), true);
  assert.equal(phoneDoorOpen({ webdriver: false, search: '', remembered: true }), true);
});

test('outside a browser (the phone apps) the number box is never offered, even with the switch on', () => {
  assert.equal(phoneCodeOffered(true), false);
  assert.equal(phoneCodeOffered(false), false);
});
