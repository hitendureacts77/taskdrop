import test from 'node:test';
import assert from 'node:assert/strict';
import {
  closeMoveOf,
  closedLine,
  closedWho,
  customerShown,
  dueIn,
  elapsed,
  firstName,
  posterActions,
  posterDateBits,
  posterHint,
  lapsedDay,
  needsBesides,
  openDatePassed,
  posterNeeds,
  posterNextStep,
  posterPill,
  posterStage,
  posterListTab,
  posterTabOf,
  statusBadge,
  whereLine,
  workerButton,
  workerHomeNeeds,
  workerNeeds,
  workerNextStep,
  workerPill,
  workerStage,
} from './myTasksBoard.ts';

const NOW = new Date(2026, 10, 18, 10, 0).getTime();
const money = (m: number) => `₹${(m / 100).toFixed(m % 100 ? 2 : 0)}`;
const task = (status: string, extra: Record<string, unknown> = {}) => ({ id: status, status, title: 'Fix a fan', ...extra });

test('poster needs: review first, then pay, then offers, then a passed date with no offers', () => {
  const tasks = [
    task('OPEN', { id: 'o1', due_at: new Date(NOW + 86_400_000).toISOString() }),
    task('OPEN', { id: 'o2', due_at: new Date(NOW - 86_400_000).toISOString() }),
    task('LOCKED', { id: 'l1' }),
    task('LOCKED', { id: 'l2', funded_at: '2026-11-17' }),
    task('WORK_DONE', { id: 'w1', auto_complete_at: new Date(2026, 10, 25, 17, 25).toISOString() }),
    task('TASK_STARTED', { id: 's1' }),
  ];
  const needs = posterNeeds(tasks, {
    offersOf: (id) => (id === 'o1' ? 3 : 0),
    nameOf: (id) => (id === 'w1' ? 'Ravi Kumar' : null),
    payText: () => '₹463.50',
    now: NOW,
  });
  assert.deepEqual(needs.map((n) => n.kind), ['review', 'pay', 'choose', 'repost']);
  assert.equal(needs[0]!.lead, 'Review Ravi’s work');
  assert.equal(needs[0]!.hint, 'Auto-releases Wed 25 Nov, 5:25 pm');
  assert.equal(needs[1]!.lead, 'Pay ₹463.50 so the worker can start');
  assert.equal(needs[2]!.lead, '3 offers to choose from');
  assert.equal(needs[3]!.action, 'Set a new date');
});

test('a funded locked task, a started one and a quiet open post need nothing', () => {
  const needs = posterNeeds([task('LOCKED', { funded_at: 'x' }), task('TASK_STARTED'), task('OPEN')], {
    offersOf: () => 0,
    nameOf: () => null,
    payText: () => '',
    now: NOW,
  });
  assert.equal(needs.length, 0);
});

test('next step box words follow the live states', () => {
  const x = { name: 'Suresh Reddy', payText: '₹463.50', now: NOW };
  assert.match(posterNextStep(task('LOCKED'), x)!.text, /^Pay ₹463\.50 so Suresh can start\. Contacts are shared once work starts\.$/);
  assert.equal(posterNextStep(task('LOCKED', { funded_at: 'x' }), x)!.text, 'Paid. Suresh starts next.');
  assert.equal(posterNextStep(task('TASK_STARTED', { due_at: new Date(2026, 10, 18, 13, 0).toISOString() }), x)!.text, 'Suresh is working · due today 1 pm');
  assert.equal(posterNextStep(task('REVISION_REQUESTED'), x)!.text, 'You asked for changes. Suresh is fixing it.');
  assert.equal(posterNextStep(task('DISPUTED'), x)!.tone, 'signal');
  assert.equal(posterNextStep(task('COMPLETED'), x), null);
});

test('tabs and the 5-step track', () => {
  assert.deepEqual(['OPEN', 'LOCKED', 'DISPUTED', 'AUTO_COMPLETED', 'CANCELLED'].map(posterTabOf), [0, 1, 1, 2, 3]);
  assert.equal(posterStage('OPEN', 0), 1);
  assert.equal(posterStage('OPEN', 2), 2);
  assert.equal(posterStage('WORK_DONE', 0), 4);
  assert.equal(posterStage('CANCELLED', 0), 0);
});

test('worker needs: start, finish, then one row for offers waiting', () => {
  const rows = [
    { taskId: 'a', state: 'ACTIVE · TIMER RUNNING', title: 'Deliver lunch', act: 'active', meta: '' },
    { taskId: 'b', state: 'ACCEPTED · SWIPE TO START', title: 'Fix a fan', act: 'start', meta: 'Paid · you can start now' },
    { taskId: 'c', state: 'WAITING ON PAYMENT', title: 'Tap', act: null, meta: '' },
  ];
  const needs = workerNeeds(rows, { dueOf: (id) => (id === 'a' ? new Date(2026, 10, 18, 13, 0).toISOString() : null), pendingOffers: 2, now: NOW });
  assert.deepEqual(needs.map((n) => n.kind), ['start', 'finish', 'offers']);
  assert.equal(needs[1]!.hint, 'Due today 1 pm');
  assert.equal(needs[2]!.lead, '2 offers waiting for an answer');
});

test('review B9: Earn Home also lists the jobs waiting on the customer, with what they pay', () => {
  const rows = [
    { taskId: 'w', state: 'WORK DONE · WAITING FOR CUSTOMER', title: 'Sent job', act: 'active', meta: '' },
    { taskId: 'r', state: 'WORK DONE · WAITING FOR CUSTOMER', title: 'Redo job', act: 'active', meta: '', changes: true },
    { taskId: 'c', state: 'WAITING ON PAYMENT', title: 'Picked job', act: null, meta: 'The customer has not paid yet' },
    { taskId: 'b', state: 'ACCEPTED · SWIPE TO START', title: 'Fix a fan', act: 'start', meta: '' },
    { taskId: 'z', state: 'DONE · PAID', title: 'Old job', act: 'active', meta: '' },
  ];
  const needs = workerHomeNeeds(rows, {
    dueOf: () => null,

    earnsOf: () => '₹90',
    pendingOffers: 1,
    now: NOW,
  });
  assert.deepEqual(needs.map((n) => n.kind), ['start', 'finish', 'accepted', 'waiting', 'offers']);
  assert.equal(needs[1]!.lead, 'Changes asked');
  assert.equal(needs[3]!.lead, 'Waiting for approval: ₹90');
  assert.equal(workerHomeNeeds([], { dueOf: () => null, earnsOf: () => '', pendingOffers: 0, now: NOW }).length, 0);
});

test('worker track, next step and button', () => {
  assert.equal(workerStage('PENDING'), 1);
  assert.equal(workerStage('WAITING ON PAYMENT'), 2);
  assert.equal(workerStage('DONE · PAID'), 5);
  assert.equal(workerStage('NOT SELECTED'), 0);
  const row = (state: string) => ({ state, title: 't', act: null, meta: '' });
  assert.equal(workerNextStep(row('WAITING ON PAYMENT'), null, NOW)!.tone, 'signal');
  assert.equal(workerNextStep(row('ACTIVE · TIMER RUNNING'), { status: 'TASK_STARTED' }, NOW)!.timer, true);
  assert.equal(workerButton('WAITING ON PAYMENT'), null);
  assert.equal(workerButton('ACCEPTED · SWIPE TO START')!.kind, 'swipe');
});

test('the customer is named only once the job has started', () => {
  assert.equal(customerShown({ status: 'LOCKED' }), false);
  assert.equal(customerShown({ status: 'LOCKED', started_at: 'x' }), true);
  assert.equal(customerShown({ status: 'WORK_DONE' }), true);
});

test('closed line: a worker who walked off, then the customer closed the post, got all their money back', () => {
  const x = { money, hired: true };
  assert.equal(closedLine(task('CANCELLED'), x), '₹0 charged · all your money came back');
  assert.equal(closedLine(task('CANCELLED', { locked_minor: 80000 }), x), '₹0 charged · closed before you paid');
  assert.equal(closedLine(task('CANCELLED'), { ...x, hired: false }), '₹0 charged · closed before you paid');
});

test('plan 1.36: the customer is not asked to pay while the worker’s UPI or an invite payment is in the way', () => {
  const x = { offersOf: () => 2, nameOf: () => 'Ravi Kumar', payText: () => '₹103', now: NOW };
  const acts = { offers: 2, now: NOW, canNotify: false, canNewDate: false, canTopUp: false };
  const locked = (m: object) => task('LOCKED', { money: m });
  assert.equal(posterNeeds([locked({ payee: 'ready' })], x).length, 1);
  for (const [m, label] of [
    [{ payee: 'missing' }, 'Waiting for their UPI'],
    [{ payee: 'checking' }, 'Their UPI is being checked'],
    [{ payee: 'ready', by_invite: true }, 'Payment being confirmed'],
  ] as const) {
    assert.deepEqual(posterNeeds([locked(m)], x), []);
    assert.deepEqual(posterPill(locked(m), 2, NOW), { label, tone: 'wait' });
    assert.equal(posterActions(locked(m), acts)[0]!.key, 'open');
  }
  assert.equal(posterHint(locked({ payee: 'missing' }), { offers: 2, name: 'Ravi Kumar', now: NOW })!.text, 'You can pay once Ravi adds a UPI or bank.');
});

test('plan 1.36: while invites are live the customer sees the invites, not "Choose an offer"', () => {
  const open = task('OPEN', { money: { round: 'authorized' } });
  const need = posterNeeds([open], { offersOf: () => 2, nameOf: () => null, payText: () => '', now: NOW })[0]!;
  assert.equal(need.action, 'See invites');
  assert.deepEqual(posterActions(open, { offers: 2, now: NOW, canNotify: false, canNewDate: false, canTopUp: true }).map((a) => a.key), ['invites']);
  assert.equal(posterPill(open, 2, NOW).label, 'Invites sent');
});

test('plan 1.36: the worker’s list has changes asked for and a missing UPI', () => {
  const rows = [
    { taskId: 'r', state: 'WORK DONE · WAITING FOR CUSTOMER', title: 'Redo', act: 'active', meta: '', changes: true },
    { taskId: 'u', state: 'WAITING ON PAYMENT', title: 'Picked', act: 'active', meta: '', wait: 'upi' as const },
    { taskId: 'p', state: 'WAITING ON PAYMENT', title: 'Unpaid', act: 'active', meta: '' },
  ];
  assert.deepEqual(workerNeeds(rows, { dueOf: () => null, pendingOffers: 0, now: NOW }).map((n) => n.taskId), ['r', 'u']);
  assert.equal(workerButton('WAITING ON PAYMENT', 'upi')!.label, 'Add UPI or bank');
  assert.equal(workerPill('WAITING ON PAYMENT', 'LOCKED', 'confirming').label, 'Payment being confirmed');
});

test('plan 1.36: a closed post says what was recorded, never a worked-out fine', () => {
  const closed = (m: object, extra: object = {}) => task('CANCELLED', { funded_at: 'x', started_at: 'z', money: { paid_at: 'x', charged_minor: 10300, ...m }, ...extra });
  const x = { money };
  assert.equal(closedLine(closed({ status: 'split', refund_minor: 9800, release_minor: 500 }), x), '₹98 refunded to you · ₹5 to the worker');
  // A report decided for the customer takes no fine.
  assert.equal(closedLine(closed({ status: 'refunded', refund_minor: 10300, release_minor: 0 }), x), '₹103 refunded to you');
  assert.match(closedLine(closed({ status: 'refund_asked', refund_minor: 10300 }), x), /being processed/);
  // The worker left a paid task; a hire dropped before paying is not that.
  const left = closed({ status: 'refunded', refund_minor: 10300, worker_left: true }, { funded_at: null, started_at: null });
  assert.equal(closedWho(left), 'Closed after your worker left');
  assert.equal(closedLine(left, x), '₹0 charged · all your money came back');
  const dropped = task('CANCELLED', { money: { status: 'expired', paid_at: null, worker_left: false } });
  assert.equal(closedWho(dropped, true), 'Closed before you paid');
  assert.equal(closedLine(dropped, { money, hired: true }), '₹0 charged · closed before you paid');
});

test('closed line: nothing charged, refund pending, refunded', () => {
  const x = { money };
  assert.equal(closedLine(task('CANCELLED'), x), '₹0 charged · closed before you paid');
  assert.match(closedLine(task('CANCELLED', { funded_at: 'x' }), x), /being processed/);
  assert.equal(closedLine(task('CANCELLED', { funded_at: 'x', wallet_refunded_at: 'y', funded_minor: 41200 }), x), '₹412 refunded to you');
  assert.equal(
    closedLine(task('CANCELLED', { funded_at: 'x', wallet_refunded_at: 'y', started_at: 'z', funded_minor: 41200 }), x),
    'Refunded to you',
  );
});

test('small words', () => {
  assert.equal(firstName('Ravi Kumar'), 'Ravi');
  assert.equal(firstName('  '), null);
  assert.equal(dueIn(new Date(NOW + 3 * 86_400_000).toISOString(), NOW), 'in 3 days');
  assert.equal(dueIn(new Date(NOW - 1).toISOString(), NOW), 'passed');
  assert.equal(elapsed(new Date(NOW - (3600 + 24 * 60 + 10) * 1000).toISOString(), NOW), '01:24:10');
});

// ---- new task cards (1.19 row G) ----

test('status pill tones: moving, ringed (waiting on you), coral, grey; gold is never used', () => {
  assert.deepEqual(statusBadge({ status: 'LOCKED', funded_at: null }), { label: 'Waiting for payment', tone: 'you' });
  assert.equal(statusBadge({ status: 'WORK_DONE' }).tone, 'you');
  assert.equal(statusBadge({ status: 'TASK_STARTED' }).tone, 'accent');
  assert.equal(statusBadge({ status: 'OVERDUE' }).tone, 'signal');
  assert.equal(statusBadge({ status: 'DISPUTED' }).tone, 'signal');
  assert.equal(statusBadge({ status: 'REVISION_REQUESTED' }).tone, 'neutral');
  for (const s of ['OPEN', 'LOCKED', 'TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED', 'COMPLETED', 'DISPUTED', 'CANCELLED']) {
    for (const funded of [null, 'x']) {
      const tone = statusBadge({ status: s, funded_at: funded }).tone;
      assert.ok(tone !== 'gold' && tone !== 'blue', s);
    }
  }
});

test('poster pill: an open post says how its offers stand', () => {
  const future = new Date(NOW + 86_400_000).toISOString();
  const past = new Date(NOW - 86_400_000).toISOString();
  assert.deepEqual(posterPill({ status: 'OPEN', due_at: future }, 3, NOW), { label: '3 offers in', tone: 'you' });
  assert.deepEqual(posterPill({ status: 'OPEN', due_at: future }, 1, NOW), { label: '1 offer in', tone: 'you' });
  assert.deepEqual(posterPill({ status: 'OPEN', due_at: future }, 0, NOW), { label: 'Waiting for offers', tone: 'wait' });
  assert.deepEqual(posterPill({ status: 'OPEN', due_at: past }, 0, NOW), { label: 'No fixed date', tone: 'wait' });
  assert.deepEqual(posterPill({ status: 'OPEN', due_at: null, due_lapsed_at: past }, 0, NOW), { label: 'No fixed date', tone: 'wait' });
  assert.deepEqual(posterPill({ status: 'LOCKED', funded_at: null }, 0, NOW), { label: 'Waiting for payment', tone: 'you' });
  assert.deepEqual(posterPill({ status: 'WORK_DONE' }, 0, NOW), { label: 'Review work', tone: 'you' });
  assert.equal(posterPill({ status: 'DISPUTED' }, 0, NOW).tone, 'problem');
  assert.equal(posterPill({ status: 'CANCELLED' }, 0, NOW).tone, 'closed');
  assert.equal(posterPill({ status: 'COMPLETED' }, 0, NOW).tone, 'moving');
});

test('where line says Nearby with the area, or Remote', () => {
  assert.equal(whereLine('Home Services', 'Kondapur'), 'Home Services · Nearby · Kondapur');
  assert.equal(whereLine('Design', 'Remote'), 'Design · Remote');
  assert.equal(whereLine('Design', null), 'Design');
});

test('poster date line', () => {
  const due = new Date(2026, 10, 30, 12, 0).toISOString();
  assert.deepEqual(posterDateBits(task('OPEN', { due_at: due }), NOW, '2h ago'), [
    { t: 'Posted ' },
    { t: '2h ago', b: true },
    { t: ' · due ' },
    { t: 'Mon 30 Nov', b: true },
  ]);
  assert.deepEqual(posterDateBits(task('WORK_DONE', { auto_complete_at: new Date(2026, 10, 27, 9, 0).toISOString() }), NOW), [
    { t: 'Approve or report by ' },
    { t: 'Fri 27 Nov', b: true },
  ]);
  assert.deepEqual(posterDateBits(task('COMPLETED', { completed_at: new Date(2026, 10, 22, 9, 0).toISOString() }), NOW), [{ t: 'Finished ' }, { t: '22 Nov', b: true }]);
  assert.deepEqual(posterDateBits(task('CANCELLED'), NOW), [{ t: 'Closed' }]);
});

test('poster hint: only where it helps', () => {
  const x = { offers: 0, name: 'Farhan Ali', now: NOW };
  assert.equal(posterHint(task('LOCKED'), x)!.text, 'Farhan starts once you pay. TaskDrop holds the money until you approve.');
  assert.equal(posterHint(task('LOCKED', { funded_at: 'x' }), x), null);
  assert.equal(posterHint(task('TASK_STARTED'), x), null);
  assert.equal(posterHint(task('DISPUTED'), x)!.tone, 'coral');
  assert.equal(posterHint(task('OPEN', { due_at: new Date(NOW + 1000).toISOString() }), x), null);
  assert.equal(posterHint(task('OPEN', { due_at: new Date(NOW - 1000).toISOString() }), x)!.tone, 'mut');
});

test('worker pill words and tones', () => {
  assert.deepEqual(workerPill('PENDING'), { label: 'Offer sent', tone: 'wait' });
  assert.deepEqual(workerPill('ACCEPTED · SWIPE TO START'), { label: 'You’re picked', tone: 'moving' });
  assert.deepEqual(workerPill('ACTIVE · TIMER RUNNING', 'TASK_STARTED'), { label: 'Working', tone: 'moving' });
  assert.deepEqual(workerPill('ACTIVE · TIMER RUNNING', 'OVERDUE'), { label: 'Overdue', tone: 'problem' });
  assert.deepEqual(workerPill('WORK DONE · WAITING FOR CUSTOMER', 'WORK_DONE'), { label: 'Waiting for approval', tone: 'wait' });
  assert.deepEqual(workerPill('WORK DONE · WAITING FOR CUSTOMER', 'REVISION_REQUESTED'), { label: 'Changes asked', tone: 'you' });
  assert.deepEqual(workerPill('DONE · PAID'), { label: '✓ Paid', tone: 'moving' });
  assert.deepEqual(workerPill('NOT SELECTED'), { label: 'Not picked', tone: 'closed' });
  // 1.31 row F: a reported problem reads the same on both sides, in coral, not "In review · taskdrop team" in grey.
  assert.deepEqual(workerPill('IN REVIEW · TASKDROP TEAM', 'DISPUTED'), { label: 'Problem reported', tone: 'problem' });
});

test('a cancelled Plan B task reads refunded once the server marks it (1.31 row F, migration 327)', () => {
  const money = (m: number) => `₹${m / 100}`;
  const paid = { id: 't', status: 'CANCELLED', title: 'x', funded_at: '2026-12-05T10:00:00Z', funded_minor: 10300 };
  assert.equal(closedLine({ ...paid, wallet_refunded_at: null }, { money }), 'Closed · your refund is being processed');
  assert.equal(closedLine({ ...paid, wallet_refunded_at: '2026-12-05T10:05:00Z' }, { money }), '₹103 refunded to you');
  assert.equal(
    closedLine({ ...paid, started_at: '2026-12-05T10:01:00Z', wallet_refunded_at: '2026-12-05T10:05:00Z' }, { money }),
    'Refunded to you',
  );
});

test('a post that switched to no fixed date still reads as a passed date (plan 1.19 J)', () => {
  const now = Date.parse('2026-11-25T10:00:00Z');
  assert.equal(openDatePassed({ status: 'OPEN', due_at: null, due_lapsed_at: '2026-11-22T12:30:00Z' }, now), true);
  assert.equal(openDatePassed({ status: 'OPEN', due_at: '2026-11-25T09:00:00Z' }, now), true);
  assert.equal(openDatePassed({ status: 'OPEN', due_at: null }, now), false);
  assert.equal(openDatePassed({ status: 'OPEN', due_at: '2026-11-26T09:00:00Z', due_lapsed_at: null }, now), false);
  assert.equal(openDatePassed({ status: 'LOCKED', due_at: null, due_lapsed_at: '2026-11-22T12:30:00Z' }, now), false);
  assert.equal(lapsedDay({ due_at: null, due_lapsed_at: '2026-11-22T12:30:00Z' }), '22 Nov');
});

test('the box leaves out the task whose card is the only one under it', () => {
  const rows = [
    { key: 'a', taskId: 't1' },
    { key: 'offers' },
  ] as Parameters<typeof needsBesides>[0];
  assert.deepEqual(needsBesides(rows, 't1').map((n) => n.key), ['offers']);
  assert.deepEqual(needsBesides(rows, 't2').map((n) => n.key), ['a', 'offers']);
  assert.deepEqual(needsBesides(rows, undefined).map((n) => n.key), ['a', 'offers']);
});

test('a completed task the customer moved to Closed sits under Closed, its status unchanged; only finished tasks move', () => {
  const at = '2026-12-05T10:00:00Z';
  assert.equal(posterListTab(task('COMPLETED')), 2);
  assert.equal(posterListTab(task('COMPLETED', { poster_closed_at: at })), 3);
  assert.equal(posterListTab(task('AUTO_COMPLETED', { poster_closed_at: at })), 3);
  assert.equal(posterListTab(task('CANCELLED')), 3);
  // The flag only files a finished task: on any other status the tab is the status's own.
  assert.equal(posterListTab(task('OPEN', { poster_closed_at: at })), 0);
  assert.equal(posterListTab(task('TASK_STARTED', { poster_closed_at: at })), 1);
  assert.equal(closeMoveOf(task('COMPLETED')), true);
  assert.equal(closeMoveOf(task('AUTO_COMPLETED', { poster_closed_at: at })), false);
  assert.equal(closeMoveOf(task('OPEN')), null);
  assert.equal(closeMoveOf(task('CANCELLED')), null);
  assert.equal(closeMoveOf(task('WORK_DONE')), null);
});

test('a Hunt speaks of finds, never of offers, dates to move or starting work (337)', () => {
  const now = Date.parse('2026-12-08T10:00:00Z');
  const past = '2026-12-08T09:00:00Z';
  const hunt = (status: string, funded_at: string | null = null) => ({ id: 'h', title: 'Find it', status, funded_at, due_at: past, hunt_until: past });
  const acts = (t: ReturnType<typeof hunt>) => posterActions(t, { offers: 0, now, canNotify: false, canNewDate: true, canTopUp: true }).map((a) => a.label);
  const needs = (t: ReturnType<typeof hunt>) => posterNeeds([t], { offersOf: () => 0, nameOf: () => 'Ravi K', payText: () => '₹515', now }).map((n) => n.lead);

  assert.equal(posterPill(hunt('OPEN'), 0, now).label, 'Hunt has ended');
  assert.deepEqual(acts(hunt('OPEN')), ['See the finds']);
  assert.deepEqual(needs(hunt('OPEN')), []);
  assert.deepEqual(acts(hunt('LOCKED')), ['Pay to open the find']);
  assert.deepEqual(needs(hunt('LOCKED')), ['Pay ₹515 to open the find']);
  assert.deepEqual(acts(hunt('LOCKED', past)), ['Open the find']);
  assert.deepEqual(acts(hunt('WORK_DONE', past)), ['See the find']);
  assert.doesNotMatch(posterNextStep(hunt('WORK_DONE', past), { name: 'Ravi K', payText: '', now })!.text, /changes/);
});
