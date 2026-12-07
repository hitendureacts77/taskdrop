import test from 'node:test';
import assert from 'node:assert/strict';
import { declinedRows, isReceived, workerLists, type NoticeLite } from './offerResults.ts';
import type { ViewRow } from './taskRows.ts';

const row = (o: Partial<ViewRow> & { taskId: string }): ViewRow => ({
  bucket: 2, state: 'PENDING', tone: 'blue', title: 'T ' + o.taskId, priceLabel: '₹100', priceMinor: 10000, meta: '', act: 'view', ...o,
});
const note = (kind: string, task: string, at: string, title = 'x', body: string | null = null): NoticeLite => ({ kind, title, body, task_id: task, created_at: at });

test('a declined offer becomes a Not accepted row, with its title and price from the notice', () => {
  const rows = declinedRows(
    [note('offer_declined', 'd', '2026-12-07T10:00:00Z', 'Asha did not pick your offer', '"Fix a tap" · your ₹1,500 offer is closed. You can offer on other tasks.')],
    new Set(),
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.title, 'Fix a tap');
  assert.equal(rows[0]!.priceLabel, '₹1,500');
  assert.equal(rows[0]!.meta, 'The customer declined your offer');
});

test('a task closed before anyone was picked is not a decline notice, and a known task is not repeated', () => {
  const closed = note('offer_declined', 'e', '2026-12-07T10:00:00Z', 'Asha closed a task you offered on', '"X" was closed before anyone was picked.');
  const declined = note('offer_declined', 'f', '2026-12-07T10:00:00Z', 'Asha did not pick your offer', '"Y" · your ₹5 offer is closed.');
  assert.equal(declinedRows([closed], new Set()).length, 0);
  assert.equal(declinedRows([declined], new Set(['f'])).length, 0);
});

test('every row lands in the right list, and Not accepted never sits in Closed', () => {
  const rows: ViewRow[] = [
    row({ taskId: 'wait', state: 'WAITING ON PAYMENT', bucket: 1 }),
    row({ taskId: 'start', state: 'ACCEPTED · SWIPE TO START', bucket: 1, act: 'start' }),
    row({ taskId: 'doing', state: 'ACTIVE · TIMER RUNNING', bucket: 1 }),
    row({ taskId: 'sent' }),
    row({ taskId: 'inv', state: 'INVITED', invited: true }),
    row({ taskId: 'other', bucket: 3, state: 'NOT SELECTED', lost: true, meta: 'The customer chose another worker' }),
    row({ taskId: 'shut', bucket: 3, state: 'CLOSED', lost: true, meta: 'The customer closed this task' }),
    row({ taskId: 'done', bucket: 3, state: 'DONE · PAID' }),
    row({ taskId: 'won', bucket: 3, state: 'OFFER ACCEPTED' }),
  ];
  const l = workerLists(rows, [note('offer_declined', 'gone', '2026-12-07T10:00:00Z', 'Asha did not pick your offer', '"Z" · your ₹9 offer is closed.')]);
  const ids = (x: ViewRow[]) => x.map((r) => r.taskId);
  assert.deepEqual(ids(l.active), ['wait', 'start', 'doing']);
  assert.deepEqual(ids(l.sent), ['sent']);
  assert.deepEqual(ids(l.received), ['inv', 'wait', 'start']); // invites first
  assert.equal(l.received[0]!.invited, true);
  assert.deepEqual(ids(l.notAccepted), ['gone', 'other', 'shut']);
  assert.deepEqual(ids(l.closed), ['done', 'won']);
  const inBoth = ids(l.notAccepted).filter((id) => ids(l.closed).includes(id));
  assert.deepEqual(inBoth, []);
});

test('only an unstarted hire counts as received', () => {
  assert.equal(isReceived(row({ taskId: 'a', bucket: 1, state: 'ACTIVE · TIMER RUNNING' })), false);
  assert.equal(isReceived(row({ taskId: 'a', bucket: 1, state: 'WAITING ON PAYMENT' })), true);
});
