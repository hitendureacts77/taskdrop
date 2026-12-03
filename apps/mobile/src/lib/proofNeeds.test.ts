import test from 'node:test';
import assert from 'node:assert/strict';
import { NEW_PROOF_NEEDED, newProofNeeded, proofStillNeeded, proofsBefore } from './proofNeeds.ts';

const base = { wantPhotos: false, liveAnswer: false, files: [], summary: 'Fixed the tap and tested it', uploading: false };

test('B11: nothing is missing once the words are there and no photos were asked for', () => {
  assert.equal(proofStillNeeded(base), null);
});

test('B11: each missing thing is named', () => {
  assert.equal(
    proofStillNeeded({ ...base, wantPhotos: true, summary: 'done' }),
    'Still needed: the before photo, the after photo and at least 10 characters about what you did.',
  );
  assert.equal(
    proofStillNeeded({ ...base, wantPhotos: true, files: [{ kind: 'image', label: 'before' }] }),
    'Still needed: the after photo.',
  );
  assert.equal(proofStillNeeded({ ...base, liveAnswer: true, files: [{ kind: 'file' }] }), 'Still needed: a live photo.');
  assert.equal(proofStillNeeded({ ...base, liveAnswer: true, files: [{ kind: 'image' }] }), null);
});

test('B11: an upload still running is the reason', () => {
  assert.equal(proofStillNeeded({ ...base, uploading: true }), 'Wait for the upload to finish.');
});

// ---- after "Ask for changes": new proof (migration 310, owner 3 Dec 2026) --------------------------------

const sent = { summary: 'Painted the wall and the corner', files: [{ path: 'w/corner.jpg' }], created_at: '2026-12-03T10:00:00Z' };
const asked = '2026-12-03T11:00:00Z';
const again = { status: 'REVISION_REQUESTED', revisionRequestedAt: asked, proofs: [sent], summary: sent.summary, files: sent.files };

test('310: the same words and photos again are not enough after changes were asked', () => {
  assert.equal(newProofNeeded(again), NEW_PROOF_NEEDED);
  assert.equal(newProofNeeded({ ...again, summary: '  Painted the wall and the corner ' }), NEW_PROOF_NEEDED);
  assert.equal(newProofNeeded({ ...again, files: [] }), NEW_PROOF_NEEDED);
});

test('310: a new photo or new words is enough', () => {
  assert.equal(newProofNeeded({ ...again, files: [...sent.files, { path: 'w/corner-fixed.jpg' }] }), null);
  assert.equal(newProofNeeded({ ...again, summary: 'Second coat on the corner, it matches now' }), null);
});

test('310: only a job sent back for changes is checked', () => {
  for (const status of ['TASK_STARTED', 'OVERDUE', 'WORK_DONE', null]) assert.equal(newProofNeeded({ ...again, status }), null);
  assert.equal(newProofNeeded({ ...again, proofs: [] }), null);
});

test('310: a proof sent after the request is not history (a retry after "done" failed goes through)', () => {
  const after = { ...sent, created_at: '2026-12-03T12:00:00Z', summary: 'Fixed the corner' };
  assert.deepEqual(proofsBefore([after, sent], asked), [sent]);
  assert.equal(newProofNeeded({ ...again, proofs: [after, sent], summary: 'Fixed the corner', files: [] }), null);
  // No time known: everything loaded counts as earlier.
  assert.equal(newProofNeeded({ ...again, revisionRequestedAt: null, proofs: [after, sent], summary: 'Fixed the corner', files: [] }), NEW_PROOF_NEEDED);
});
