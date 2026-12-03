import test from 'node:test';
import assert from 'node:assert/strict';
import { isPlaceholderName, neighbourName } from './placeholderName.ts';

test('made-up names are not offered; real ones are', () => {
  for (const n of ['Tasker 0077', 'tasker 1234', 'p9198000077', 'a@b.com', 'New user', '', null, undefined]) assert.equal(isPlaceholderName(n), true, String(n));
  for (const n of ['Asha', 'Tasker Rao', 'Ravi K']) assert.equal(isPlaceholderName(n), false, n);
});

test('the quick finish names a neighbour from the username up to its first _ or .', () => {
  assert.equal(neighbourName('asha'), 'Neighbour asha');
  assert.equal(neighbourName('asha_rao'), 'Neighbour asha');
  assert.equal(neighbourName('asha.rao'), 'Neighbour asha');
  assert.equal(neighbourName('_ravi_k'), 'Neighbour ravi');
  assert.equal(neighbourName('___'), 'Neighbour');
  assert.ok(neighbourName('a'.repeat(60)).length <= 40);
});

test('a generated neighbour name is a placeholder; a name that only looks a bit like it is not', () => {
  for (const u of ['asha', 'e2e123456', 'ravi_k', '___', 'a'.repeat(20)]) assert.equal(isPlaceholderName(neighbourName(u)), true, u);
  for (const n of ['Neighbour Joe', 'neighbour asha', 'Neighbour asha rao', 'Neighbourhood', 'Neighbours', 'The Neighbour', 'Neighbour O’Brien'])
    assert.equal(isPlaceholderName(n), false, n);
});
