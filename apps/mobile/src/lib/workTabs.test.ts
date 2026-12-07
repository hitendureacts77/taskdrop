import test from 'node:test';
import assert from 'node:assert/strict';
import { RESULT_CHIPS, WORK_TABS, resultChipFromParam, workTabFromParam, workTabIndex, workTabParams } from './workTabs.ts';

test('the worker tabs, in order', () => {
  assert.deepEqual(WORK_TABS.map((t) => t.label), ['Active', 'Offers sent', 'Offer results', 'Closed', 'Saved', 'My services']);
  assert.equal(workTabIndex('results'), 2);
});

test('a tab is opened by name; a number or an unknown word opens nothing', () => {
  assert.equal(workTabFromParam('sent'), 'sent');
  assert.equal(workTabFromParam(1), null);
  assert.equal(workTabFromParam('Offers'), null);
  assert.equal(workTabFromParam(undefined), null);
});

test('the chips of Offer results', () => {
  assert.deepEqual(RESULT_CHIPS.map((c) => c.label), ['Offers received', 'Not accepted']);
  assert.equal(resultChipFromParam('notAccepted'), 'notAccepted');
  assert.equal(resultChipFromParam('x'), null);
  assert.deepEqual(workTabParams('results', 'received'), { workTab: 'results', workChip: 'received' });
  assert.deepEqual(workTabParams('sent'), { workTab: 'sent' });
});
