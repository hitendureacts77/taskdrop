import test from 'node:test';
import assert from 'node:assert/strict';
import { jobPaid, showWorkerFee, workerHeldNote } from './workerMoney.ts';

test('a paid Plan B hold counts as paid even before the task says funded', () => {
  assert.equal(jobPaid(false, { status: 'held' }), true);
  assert.equal(jobPaid(false, { status: 'released' }), true);
  assert.equal(jobPaid(false, { status: 'awaiting_payment' }), false);
  assert.equal(jobPaid(false, { status: 'expired' }), false);
  assert.equal(jobPaid(true, null), true);
  assert.equal(jobPaid(false, null), false);
  assert.equal(jobPaid(false, undefined), false);
});

test('the TaskDrop fee line shows only once the job is completed', () => {
  assert.equal(showWorkerFee('COMPLETED'), true);
  assert.equal(showWorkerFee('AUTO_COMPLETED'), true);
  for (const s of ['LOCKED', 'TASK_STARTED', 'OVERDUE', 'REVISION_REQUESTED', 'WORK_DONE', 'DISPUTED', 'CANCELLED', null, undefined]) {
    assert.equal(showWorkerFee(s), false, String(s));
  }
});

test('the card never says "not paid yet" beside a hold line that says paid', () => {
  // A hold exists: its own line (HoldLine) is the only status line.
  assert.equal(workerHeldNote(true, { status: 'held' }), null);
  assert.equal(workerHeldNote(false, { status: 'awaiting_payment' }), null);
  // No hold (the wallet flow): the card says it.
  assert.equal(workerHeldNote(true, null), 'held');
  assert.equal(workerHeldNote(false, null), 'unpaid');
  // Still reading the hold: nothing that could turn out wrong.
  assert.equal(workerHeldNote(false, undefined), null);
  assert.equal(workerHeldNote(true, undefined), 'held');
});
