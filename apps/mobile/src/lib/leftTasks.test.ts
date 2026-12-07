import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leftTasksLine } from './leftTasks.ts';

test('one task, several tasks', () => {
  assert.equal(leftTasksLine(1), 'Left 1 task after starting');
  assert.equal(leftTasksLine(3), 'Left 3 tasks after starting');
});

test('nothing at zero or before the server sends the number', () => {
  for (const n of [0, -1, NaN, null, undefined]) assert.equal(leftTasksLine(n), null);
});
