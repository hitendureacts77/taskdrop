import test from 'node:test';
import assert from 'node:assert/strict';
import { pageTitle } from './pageTitle.ts';

test('a tab is named after the task or person, in one line and not too long', () => {
  assert.equal(pageTitle('  Fix a\n leaking tap '), 'Fix a leaking tap · TaskDrop');
  assert.equal(pageTitle('abcdefghij', 5), 'abcd… · TaskDrop');
  for (const none of ['', '   ', null, undefined]) assert.equal(pageTitle(none), null);
});
