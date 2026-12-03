import test from 'node:test';
import assert from 'node:assert/strict';
import { autoUsername, usernameBase } from './autoUsername.ts';

const FORMAT = /^[a-z0-9_]{3,20}$/;

test('auto username: from the first word of a real name, else neighbour', () => {
  assert.equal(autoUsername('Asha Rao', () => 0.5), 'asha_5500');
  assert.equal(autoUsername('  José  Kumar', () => 0), 'jose_1000');
  assert.equal(autoUsername(null, () => 0.999), 'neighbour_9991');
  assert.equal(autoUsername('Al', () => 0), 'neighbour_1000');
  assert.equal(autoUsername('राम', () => 0), 'neighbour_1000');
});

test('auto username: always fits the database rule and never carries a long number', () => {
  for (const name of ['Bartholomewwwwwwwwwwwww Smith', '9876543210', 'p919876543210', '', 'O\'Neil', 'a.b@c.com']) {
    for (const r of [0, 0.37, 0.9999]) {
      const u = autoUsername(name, () => r);
      assert.ok(FORMAT.test(u), u);
      assert.ok(!/\d{5,}/.test(u), u);
    }
  }
  assert.equal(usernameBase('9876543210'), null);
});
