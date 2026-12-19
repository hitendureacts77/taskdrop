import test from 'node:test';
import assert from 'node:assert/strict';
import { blockWarning } from './blockWarning.ts';

test('a live task: says the task and the held money go on', () => {
  for (const s of ['LOCKED', 'TASK_STARTED', 'WORK_DONE', 'DISPUTED']) {
    assert.match(blockWarning(s), /^You have a task together now\./, s);
    assert.match(blockWarning(s), /the task and any held money go on/, s);
  }
});

test('says what happens to the private chat and the group chat', () => {
  for (const s of ['LOCKED', undefined]) assert.match(blockWarning(s), /private chat leaves Messages.*A group chat stays\.$/);
});

test('no live task known: the same truth, with "if"', () => {
  for (const s of [undefined, null, 'OPEN', 'COMPLETED', 'CANCELLED']) assert.match(blockWarning(s), /^If you have a task together, messages and calls stop/);
});
