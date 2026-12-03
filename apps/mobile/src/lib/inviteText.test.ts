import test from 'node:test';
import assert from 'node:assert/strict';
import { canCancelInvite, closesInText, inviteButtonLabel, MAX_INVITES, roundHeadline, roundIsOpen, togglePick, workerInviteState } from './inviteText.ts';

test('togglePick adds, removes and stops at five', () => {
  let p: string[] = [];
  for (const id of ['a', 'b', 'c', 'd', 'e']) p = togglePick(p, id);
  assert.equal(p.length, MAX_INVITES);
  assert.deepEqual(togglePick(p, 'f'), p);
  assert.deepEqual(togglePick(p, 'c'), ['a', 'b', 'd', 'e']);
});

test('the invite button says how many', () => {
  assert.equal(inviteButtonLabel(0), 'Tick the offers to invite');
  assert.equal(inviteButtonLabel(1), 'Invite 1 worker');
  assert.equal(inviteButtonLabel(3), 'Invite 3 workers');
});

test('only open invites can be cancelled', () => {
  assert.equal(canCancelInvite('invited'), true);
  assert.equal(canCancelInvite('accepted'), false);
  assert.equal(canCancelInvite('lost'), false);
});

test('round headlines use plain words', () => {
  assert.equal(roundHeadline('captured', 'Asha'), 'Asha accepted');
  assert.equal(roundHeadline('capture_asked'), 'A worker accepted');
  assert.equal(roundHeadline('lapsed'), 'Nothing was taken.');
  assert.equal(roundIsOpen('authorized'), true);
  assert.equal(roundIsOpen('captured'), false);
});

test('time left', () => {
  const now = Date.parse('2026-12-02T10:00:00Z');
  assert.equal(closesInText('2026-12-02T10:30:00Z', now), '30m left');
  assert.equal(closesInText('2026-12-02T15:00:00Z', now), '5h left');
  assert.equal(closesInText('2026-12-02T09:00:00Z', now), null);
});

test('worker invite state', () => {
  assert.equal(workerInviteState('invited'), 'open');
  assert.equal(workerInviteState('lost'), 'lost');
  assert.equal(workerInviteState('expired'), 'closed');
  assert.equal(workerInviteState('waiting_payment'), null);
});
