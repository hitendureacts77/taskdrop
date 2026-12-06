import assert from 'node:assert/strict';
import test from 'node:test';
import { canGiveMoreTime, canReportTask, moreTimeStart } from './taskRights.ts';

const now = Date.parse('2026-12-06T10:00:00Z');
const day = 86_400_000;
const ago = (d: number) => new Date(now - d * day).toISOString();

test('report: once work is sent or late, both may; before that only the worker', () => {
  for (const status of ['WORK_DONE', 'REVISION_REQUESTED', 'OVERDUE']) {
    assert.ok(canReportTask('poster', { status }, now));
    assert.ok(canReportTask('worker', { status }, now));
  }
  assert.ok(canReportTask('worker', { status: 'TASK_STARTED', started_at: ago(0) }, now));
  assert.ok(!canReportTask('poster', { status: 'TASK_STARTED', started_at: ago(9), due_at: new Date(now + day).toISOString() }, now));
  for (const status of ['OPEN', 'LOCKED', 'DISPUTED', 'COMPLETED', 'CANCELLED']) assert.ok(!canReportTask('poster', { status }, now));
});

test('report: a started task with no date opens to the customer after 3 silent days', () => {
  assert.ok(!canReportTask('poster', { status: 'TASK_STARTED', started_at: ago(2) }, now));
  assert.ok(canReportTask('poster', { status: 'TASK_STARTED', started_at: ago(4) }, now));
});

test('more time: hired tasks with a date only, starting a day after the later of now and the date', () => {
  assert.ok(canGiveMoreTime({ status: 'OVERDUE', due_at: ago(1) }));
  assert.ok(!canGiveMoreTime({ status: 'OVERDUE', due_at: null }));
  assert.ok(!canGiveMoreTime({ status: 'OPEN', due_at: ago(-1) }));
  assert.ok(!canGiveMoreTime({ status: 'WORK_DONE', due_at: ago(1) }));
  assert.equal(moreTimeStart({ status: 'OVERDUE', due_at: ago(5) }, now).getTime(), now + day);
  assert.equal(moreTimeStart({ status: 'LOCKED', due_at: ago(-2) }, now).getTime(), now + 3 * day);
});
