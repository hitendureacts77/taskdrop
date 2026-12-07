import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dayTime,
  orderTimeline,
  reportOutcome,
  reportSteps,
  workDeadline,
  workNowLine,
  workTrackSteps,
  type TimelineItem,
} from './taskProgress.ts';

test('V06: the timeline runs top to bottom in life-cycle order, even when seeded times are out of order', () => {
  type E = TimelineItem & { title: string };
  const events: E[] = [
    { title: 'Work submitted', stage: 'submitted', at: '2026-11-20T10:00:00Z' },
    { title: 'Payment held', stage: 'paid', at: '2026-11-25T10:00:00Z' },
    // Seeded data: the task "created" after its offers.
    { title: 'Task created', stage: 'created', at: '2026-11-30T10:00:00Z' },
    { title: 'Offer B', stage: 'offer', at: '2026-11-22T10:00:00Z' },
    { title: 'Offer A', stage: 'offer', at: '2026-11-21T10:00:00Z' },
    { title: 'Offer accepted', stage: 'accepted', at: '2026-11-19T10:00:00Z' },
    { title: 'Work started', stage: 'started', at: null },
    { title: 'Problem reported', stage: 'reported', at: '2026-11-18T10:00:00Z' },
  ];
  assert.deepEqual(
    orderTimeline(events).map((e) => e.title),
    ['Task created', 'Offer A', 'Offer B', 'Offer accepted', 'Payment held', 'Work started', 'Work submitted', 'Problem reported'],
  );
});

test('V06: offers keep their time order; equal times keep the given order', () => {
  const a = { stage: 'offer' as const, at: '2026-11-21T10:00:00Z', id: 1 };
  const b = { stage: 'offer' as const, at: '2026-11-21T10:00:00Z', id: 2 };
  const c = { stage: 'offer' as const, at: '2026-11-20T10:00:00Z', id: 3 };
  assert.deepEqual(orderTimeline([a, b, c]).map((x) => x.id), [3, 1, 2]);
});

test('V07: the tracker fills only what happened, the next step is "now"', () => {
  const hired = '2026-12-01T10:00:00Z';
  const states = (s: ReturnType<typeof workTrackSteps>) => s.map((x) => x.state);
  assert.deepEqual(states(workTrackSteps({ status: 'LOCKED' }, hired)), ['done', 'now', 'next', 'next', 'next']);
  assert.deepEqual(states(workTrackSteps({ status: 'LOCKED', funded_at: hired }, hired)), ['done', 'done', 'now', 'next', 'next']);
  assert.deepEqual(
    states(workTrackSteps({ status: 'TASK_STARTED', funded_at: hired, started_at: hired }, hired)),
    ['done', 'done', 'done', 'now', 'next'],
  );
  assert.deepEqual(
    states(workTrackSteps({ status: 'WORK_DONE', funded_at: hired, started_at: hired, work_done_at: hired }, hired)),
    ['done', 'done', 'done', 'done', 'now'],
  );
  // Asked for changes: the work is being redone, so "Work sent" is in progress again.
  assert.deepEqual(
    states(workTrackSteps({ status: 'REVISION_REQUESTED', funded_at: hired, started_at: hired, work_done_at: hired }, hired)),
    ['done', 'done', 'done', 'now', 'next'],
  );
  const done = workTrackSteps({ status: 'COMPLETED', funded_at: hired, started_at: hired, work_done_at: hired, completed_at: hired }, hired);
  assert.deepEqual(states(done), ['done', 'done', 'done', 'done', 'done']);
  assert.equal(done[4]!.at, hired);
});

test('V07: an old row without a start date still shows the later steps as done', () => {
  const s = workTrackSteps({ status: 'WORK_DONE', funded_at: 'x', work_done_at: '2026-12-01T10:00:00Z' }, null);
  assert.deepEqual(s.map((x) => x.state), ['done', 'done', 'done', 'done', 'now']);
});

test('V07: the deadline says what is left, or how late, in days/hours/minutes', () => {
  const now = Date.parse('2026-12-04T09:00:00Z');
  const soon = workDeadline({ status: 'TASK_STARTED', due_at: '2026-12-06T13:00:00Z' }, now);
  assert.ok(soon && !soon.late);
  assert.match(soon!.text, /^Submit by .+ · 2d 4h left$/);
  const late = workDeadline({ status: 'OVERDUE', due_at: '2026-12-01T08:00:00Z' }, now);
  assert.ok(late && late.late);
  // The "Overdue" status chip says it is late; the line says when it was due and how long ago.
  assert.match(late!.text, /^Was due .+ · 3d 1h ago$/);
  assert.equal(workDeadline({ status: 'WORK_DONE', due_at: '2026-12-06T13:00:00Z' }, now), null);
  assert.equal(workDeadline({ status: 'TASK_STARTED', due_at: null }, now), null);
});

test('331: the tracker shows no deadline on a task with no date, started or not', () => {
  const now = Date.parse('2026-12-04T09:00:00Z');
  assert.equal(workDeadline({ status: 'TASK_STARTED', due_at: null, started_at: '2026-12-04T08:00:00Z' }, now), null);
  assert.equal(workDeadline({ status: 'LOCKED', due_at: null, started_at: null }, now), null);
});

test('dayTime reads like "Sun, 6 Dec, 9:03 am"', () => {
  assert.equal(dayTime(new Date(2026, 11, 6, 9, 3)), 'Sun, 6 Dec, 9:03 am');
  assert.equal(dayTime(new Date(2026, 11, 6, 12, 0)), 'Sun, 6 Dec, 12:00 pm');
  assert.equal(dayTime(new Date(2026, 11, 6, 0, 5)), 'Sun, 6 Dec, 12:05 am');
});

test('the now line names the automatic approval only where the server does it', () => {
  const line = workNowLine({ status: 'WORK_DONE', auto_complete_at: '2026-12-07T10:00:00Z' }, 'Harsha', { autoDays: 3 });
  assert.match(line, /approved automatically and Harsha is paid/);
  assert.match(workNowLine({ status: 'LOCKED' }, 'Harsha', { autoDays: 3 }), /until your money is held/);
  assert.match(workNowLine({ status: 'LOCKED', funded_at: 'x' }, 'Harsha', { autoDays: 3 }), /Phone numbers/);
});

test('the now line never repeats the steps, the status chip or the button (said once a screen)', () => {
  // "Paid and held", "Work started", "Work sent", "Approved and paid" are steps; "Overdue" is the chip.
  for (const status of ['LOCKED', 'TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED', 'COMPLETED', 'AUTO_COMPLETED']) {
    const line = workNowLine({ status, funded_at: 'x', auto_complete_at: '2026-12-07T10:00:00Z' }, 'Harsha', { autoDays: 3 });
    assert.doesNotMatch(line, /held safely|is working on it|sent the work|past the agreed time|released to|You asked for changes/i, status);
  }
  assert.equal(workNowLine({ status: 'COMPLETED' }, 'Harsha', { autoDays: 3 }), '');
});

test('V07: the report card reads the decision from the status', () => {
  assert.equal(reportOutcome('DISPUTED'), 'open');
  assert.equal(reportOutcome('COMPLETED'), 'worker');
  assert.equal(reportOutcome('CANCELLED'), 'customer');
  assert.deepEqual(reportSteps('open').map((s) => s.state), ['done', 'now', 'next']);
  assert.deepEqual(reportSteps('worker').map((s) => s.state), ['done', 'done', 'done']);
});

test('a Hunt is tracked as a find: accepted, paid, opened, approved (337)', () => {
  const task = { status: 'LOCKED', hunt_until: '2026-12-08T09:00:00Z', due_at: '2026-12-08T09:00:00Z' };
  assert.deepEqual(workTrackSteps(task, null).map((s) => s.label), ['Find accepted', 'Paid and held', 'Find opened', 'Approved and paid']);
  assert.equal(workNowLine(task, 'Ravi', { autoDays: 3 }), 'The find opens once you pay.');
  assert.doesNotMatch(workNowLine({ ...task, status: 'WORK_DONE' }, 'Ravi', { autoDays: 3 }), /changes/);
  assert.equal(workDeadline(task, Date.parse('2026-12-08T10:00:00Z')), null);
});
