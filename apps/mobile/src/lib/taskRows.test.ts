// The worker's own rows (My Work, Home, Orders): what each task state is called and where it sits.
// taskRows.ts takes formatINR from components/ui (a React Native file), so that one import is swapped for a
// stand-in here; everything else is the real module.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const uiStub = 'export const formatINR = (m) => "₹" + m / 100;';
register(
  'data:text/javascript,' +
    encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === '../components/ui') return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(uiStub)}), shortCircuit: true };
  return next(spec, ctx);
}`),
  import.meta.url,
);
const { openRow, posterRow, workerAssignmentRow, workerBidRow, workerRows } = await import('./taskRows.ts');

type Row = Parameters<typeof workerAssignmentRow>[0];
const task = (status: string, extra: Record<string, unknown> = {}) =>
  ({ id: 't1', title: 'Fix the tap', status, locked_minor: 50000, funded_at: '2026-12-01T00:00:00Z', ...extra }) as unknown as Row['tasks'];
const hire = (status: string, taskStatus: string, extra: Record<string, unknown> = {}) =>
  ({ task_id: 't1', status, escrow_minor: 50000, tasks: task(taskStatus, extra) }) as unknown as Row;

test('a job the customer cancelled reads Cancelled, not "another worker started first" (sweep 2 Dec)', () => {
  for (const before of ['assigned', 'started', 'refunded']) {
    const r = workerAssignmentRow(hire(before, 'CANCELLED'));
    assert.equal(r.state, 'CANCELLED');
    assert.equal(r.bucket, 3);
    // The task page says it was cancelled (it used to open nothing).
    assert.equal(r.act, 'active');
    assert.doesNotMatch(r.meta, /another worker/i);
  }
});

test('taken off a job that went back to offers reads No longer hired', () => {
  const r = workerAssignmentRow(hire('refunded', 'OPEN', { funded_at: null }));
  assert.equal(r.state, 'NO LONGER HIRED');
  assert.equal(r.bucket, 3);
  // Someone else really did start: the old words stay.
  assert.equal(workerAssignmentRow(hire('refunded', 'TASK_STARTED')).state, 'NOT SELECTED');
});

test('a disputed job is not shown as a running timer', () => {
  const r = workerAssignmentRow(hire('started', 'DISPUTED'));
  assert.notEqual(r.state, 'ACTIVE · TIMER RUNNING');
  assert.match(r.state, /REVIEW/);
  assert.equal(r.act, 'active');
  assert.equal(r.bucket, 1);
});

test('changes asked for tells the worker to fix it, not to wait', () => {
  const r = workerAssignmentRow(hire('started', 'REVISION_REQUESTED'));
  assert.match(r.meta, /asked for changes/i);
  assert.equal(workerAssignmentRow(hire('started', 'WORK_DONE')).meta, 'Customer confirms next');
});

test('the happy path keeps its states', () => {
  assert.equal(workerAssignmentRow(hire('assigned', 'LOCKED', { funded_at: null })).state, 'WAITING ON PAYMENT');
  assert.equal(workerAssignmentRow(hire('assigned', 'LOCKED')).state, 'ACCEPTED · SWIPE TO START');
  assert.equal(workerAssignmentRow(hire('started', 'TASK_STARTED')).state, 'ACTIVE · TIMER RUNNING');
  assert.equal(workerAssignmentRow(hire('released', 'COMPLETED')).state, 'DONE · PAID');
});

test('an offer on a request the customer cancelled is not "chose another worker"', () => {
  const bid = (status: string, locked = false) =>
    ({ task_id: 't1', price_minor: 50000, is_locked: locked, tasks: task(status) }) as unknown as Parameters<typeof workerBidRow>[0];
  assert.equal(workerBidRow(bid('CANCELLED')).state, 'CLOSED');
  assert.match(workerBidRow(bid('CANCELLED')).meta, /closed this task/);
  assert.equal(workerBidRow(bid('LOCKED')).state, 'NOT SELECTED');
  assert.equal(workerBidRow(bid('OPEN')).state, 'PENDING');
  assert.equal(workerBidRow(bid('COMPLETED', true)).state, 'OFFER ACCEPTED');
});

test('a job that went back to offers shows the worker’s own offer, not the hold with the customer’s fee', () => {
  const a = { task_id: 't1', bid_id: 'b1', status: 'refunded', escrow_minor: 10300, tasks: task('OPEN', { locked_minor: null, funded_at: null }) };
  const b = { id: 'b1', task_id: 't1', price_minor: 10000, is_locked: false, tasks: task('OPEN') };
  const rows = workerRows([a] as never, [b] as never);
  assert.equal(rows.length, 1, 'the offer the hire came from is not listed twice');
  assert.equal(rows[0].priceMinor, 10000);
  // A live hire keeps the task's locked price.
  assert.equal(workerAssignmentRow(hire('started', 'TASK_STARTED')).priceMinor, 50000);
});

test('every row opens something: no "Open task" that does nothing (recordings, 4 Dec 2026)', () => {
  const bid = (status: string, locked = false) =>
    ({ task_id: 't1', price_minor: 50000, is_locked: locked, tasks: task(status) }) as unknown as Parameters<typeof workerBidRow>[0];
  const posted = (status: string) =>
    task(status, { id: 't1', benchmark_minor: 50000 }) as unknown as Parameters<typeof posterRow>[0];
  const rows = [
    workerAssignmentRow(hire('refunded', 'CANCELLED')),
    workerAssignmentRow(hire('refunded', 'OPEN')),
    workerAssignmentRow(hire('refunded', 'TASK_STARTED')),
    workerAssignmentRow(hire('assigned', 'LOCKED', { funded_at: null })),
    ...['OPEN', 'CANCELLED', 'LOCKED'].map((s) => workerBidRow(bid(s))),
    workerBidRow(bid('COMPLETED', true)),
    ...['LOCKED', 'CANCELLED', 'DISPUTED'].map((s) => posterRow(posted(s))),
  ];
  for (const row of rows) {
    const went: [string, Record<string, unknown> | undefined][] = [];
    openRow(row, {
      go: (screen, params) => went.push([screen, params]),
      flash: () => assert.fail(`${row.state} only showed a message`),
      setOpenTask: () => {},
      startedOf: () => false,
    });
    assert.equal(went.length, 1, row.state);
    assert.equal(went[0]![1]?.taskId, 't1', row.state);
  }
  // A worker who is not on the task gets its public page, not the work page.
  assert.equal(workerAssignmentRow(hire('refunded', 'OPEN')).act, 'view');
  assert.equal(workerBidRow(bid('CANCELLED')).act, 'view');
});

test('plan 1.36: a hire that ended while the task is open again gives way to the offer still in', () => {
  const ended = hire('refunded', 'OPEN', { funded_at: null });
  const offer = { id: 'b1', task_id: 't1', price_minor: 50000, is_locked: false, tasks: task('OPEN') } as unknown as Parameters<typeof workerBidRow>[0];
  assert.deepEqual(workerRows([ended], [offer]).map((r) => r.state), ['PENDING']);
  assert.deepEqual(workerRows([ended], []).map((r) => r.state), ['NO LONGER HIRED']);
});

test('plan 1.36: an unpaid hire says who it waits on, for both people', () => {
  const unpaid = (money: object) => ({ funded_at: null, money });
  assert.equal(workerAssignmentRow(hire('assigned', 'LOCKED', unpaid({ payee: 'missing' }))).wait, 'upi');
  assert.equal(workerAssignmentRow(hire('assigned', 'LOCKED', unpaid({ payee: 'ready' }))).wait, undefined);
  assert.match(workerAssignmentRow(hire('assigned', 'LOCKED', unpaid({ by_invite: true }))).meta, /being confirmed/);
  assert.equal(posterRow(task('LOCKED', unpaid({ payee: 'missing' }))!).act, 'manage');
  assert.equal(posterRow(task('LOCKED', unpaid({ payee: 'ready' }))!).act, 'pay');
});

test('plan 1.36: Swipe to start never depends on another task with the same title', () => {
  const seen: string[] = [];
  openRow(workerAssignmentRow(hire('assigned', 'LOCKED')), { go: (s) => void seen.push(s), flash: () => {}, setOpenTask: () => {} });
  assert.deepEqual(seen, ['swipe']);
});
