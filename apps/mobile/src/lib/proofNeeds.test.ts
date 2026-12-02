import test from 'node:test';
import assert from 'node:assert/strict';
import { proofStillNeeded } from './proofNeeds.ts';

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
