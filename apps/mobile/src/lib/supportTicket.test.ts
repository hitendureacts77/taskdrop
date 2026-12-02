import test from 'node:test';
import assert from 'node:assert/strict';
import { REOPEN_DAYS, attachmentsOf, canReopen, linkedTask, rating, reopenDaysLeft, ticketNumber, ticketSteps } from './supportTicket.ts';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-02T10:00:00Z');
const iso = (ago: number) => new Date(NOW - ago).toISOString();

test('steps: waiting, answered, resolved', () => {
  const s = (status: string, first?: string | null) => ticketSteps({ status, first_response_at: first } as never);
  assert.deepEqual(s('waiting').map((x) => x.done), [true, false, false]);
  assert.equal(s('waiting').find((x) => x.current)?.key, 'replied');
  assert.deepEqual(s('answered').map((x) => x.done), [true, true, false]);
  assert.equal(s('answered').find((x) => x.current)?.key, 'resolved');
  assert.deepEqual(s('resolved').map((x) => x.done), [true, true, true]);
  assert.equal(s('resolved').find((x) => x.current)?.key, 'resolved');
  assert.deepEqual(s('waiting', iso(1000)).map((x) => x.done), [true, true, false]);
});

test('reopen: only resolved tickets, for 14 days', () => {
  const t = (status: string, ago: number) => ({ status, resolved_at: iso(ago), updated_at: iso(ago) }) as never;
  assert.equal(canReopen(t('waiting', 0), NOW), false);
  assert.equal(canReopen(t('resolved', DAY), NOW), true);
  assert.equal(canReopen(t('resolved', REOPEN_DAYS * DAY), NOW), true);
  assert.equal(canReopen(t('resolved', REOPEN_DAYS * DAY + 1000), NOW), false);
  assert.equal(reopenDaysLeft(t('resolved', 10 * DAY), NOW), 4);
  assert.equal(reopenDaysLeft(t('resolved', 1000), NOW), 14);
  assert.equal(reopenDaysLeft(t('resolved', 13.5 * DAY), NOW), 1);
  assert.equal(reopenDaysLeft(t('resolved', 20 * DAY), NOW), null);
  // an older server has no resolved_at: the last update counts
  assert.equal(canReopen({ status: 'resolved', updated_at: iso(2 * DAY) } as never, NOW), true);
});

test('old server shape never throws', () => {
  const old = { id: 'x', status: 'waiting', subject: 's' } as never;
  assert.equal(ticketNumber(old), null);
  assert.equal(linkedTask(old), null);
  assert.equal(rating(old), 'none');
  assert.deepEqual(attachmentsOf(undefined), []);
});

test('number, linked task, rating state, attachments', () => {
  assert.equal(ticketNumber({ number: 1042 } as never), '#1042');
  assert.deepEqual(linkedTask({ task_id: 'a', task: { title: 'Fix tap' } } as never), { id: 'a', title: 'Fix tap' });
  assert.equal(linkedTask({ task_id: 'a' } as never)?.title, 'Your task');
  assert.equal(rating({ status: 'resolved', rating: null } as never), 'ask');
  assert.equal(rating({ status: 'resolved', rating: 4 } as never), 'thanks');
  assert.equal(rating({ status: 'waiting', rating: null } as never), 'none');
  assert.deepEqual(attachmentsOf(['media:a', { path: 'media:b' }, 5, 'media:c', 'media:d']), ['media:a', 'media:b', 'media:c']);
});
