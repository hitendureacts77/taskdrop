import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ideaKindOf, isOnlyOnTaskDrop } from './onlyOnTaskDrop.ts';

test('only the server-worked-out badge shows; a flag never does', () => {
  assert.equal(isOnlyOnTaskDrop({ only_on_taskdrop: true }), true);
  assert.equal(isOnlyOnTaskDrop({ only_on_taskdrop: false }), false);
  assert.equal(isOnlyOnTaskDrop({ only_on_taskdrop: null }), false);
  assert.equal(isOnlyOnTaskDrop({ flag: 'unique' } as { only_on_taskdrop?: boolean }), false);
  assert.equal(isOnlyOnTaskDrop(null), false);
});

test('a navigation param becomes a kind only when it is one', () => {
  assert.equal(ideaKindOf('opinions'), 'opinions');
  assert.equal(ideaKindOf('big_day'), 'big_day');
  assert.equal(ideaKindOf('unique'), undefined);
  assert.equal(ideaKindOf(true), undefined);
  assert.equal(ideaKindOf(undefined), undefined);
});
