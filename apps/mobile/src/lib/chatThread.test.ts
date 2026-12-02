import test from 'node:test';
import assert from 'node:assert/strict';
import { localId, messageFromPing, nearEnd, newClientId, settle } from './chatThread.ts';

const TASK = '22222222-2222-4222-8222-222222222222';
const ME = '11111111-1111-4111-8111-111111111111';
const MSG = '33333333-3333-4333-8333-333333333333';
const CID = '44444444-4444-4444-8444-444444444444';

test('newClientId makes a UUID v4 the server accepts, different each time', () => {
  const a = newClientId();
  const b = newClientId();
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(a, b);
  // Without crypto it still gives the right shape.
  assert.match(newClientId((x) => x.fill(255)), /^ffffffff-ffff-4fff-bfff-ffffffffffff$/);
});

test('messageFromPing takes only a well-formed row of this task', () => {
  const row = { id: MSG, task_id: TASK, sender_id: ME, body: 'hi', created_at: '2026-12-01T10:00:00.1+00:00', client_id: CID };
  assert.deepEqual(messageFromPing(row, TASK), row);
  assert.equal(messageFromPing({ ...row, task_id: '55555555-5555-4555-8555-555555555555' }, TASK), null, 'another task');
  assert.equal(messageFromPing({ ...row, id: 'x' }, TASK), null);
  assert.equal(messageFromPing({ ...row, body: 7 }, TASK), null);
  assert.equal(messageFromPing({ ...row, created_at: 'soon' }, TASK), null);
  assert.equal(messageFromPing(undefined, TASK), null, 'a bare ping (older server)');
  assert.equal(messageFromPing({ ...row, client_id: '<b>' }, TASK)?.client_id, null);
});

type B = { id: string; at: string; clientId?: string | null; state?: string };

test('settle swaps the sending bubble for the saved one, once, whichever arrives first', () => {
  const pending: B = { id: localId(CID), at: '2026-12-01T10:00:01Z', clientId: CID, state: 'sending' };
  const other: B = { id: 'm0', at: '2026-12-01T09:59:00Z' };
  const saved: B = { id: MSG, at: '2026-12-01T10:00:00Z', clientId: CID, state: 'sent' };
  const once = settle([other, pending], [saved]);
  assert.deepEqual(once.map((b) => b.id), ['m0', MSG]);
  // The live ping and the send's answer both deliver it: still one bubble.
  assert.deepEqual(settle(once, [saved]).map((b) => b.id), ['m0', MSG]);
  // A row from the other person never removes my pending bubble.
  const theirs: B = { id: 'm9', at: '2026-12-01T10:00:02Z' };
  assert.deepEqual(settle([pending], [theirs]).map((b) => b.id), [localId(CID), 'm9']);
});

test('nearEnd follows new messages only near the newest one', () => {
  assert.equal(nearEnd(0), true);
  assert.equal(nearEnd(80), true);
  assert.equal(nearEnd(400), false);
});
