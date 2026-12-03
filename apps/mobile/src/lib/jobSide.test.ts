import test from 'node:test';
import assert from 'node:assert/strict';
import { isWorkerSide, proofKey } from './jobSide.ts';

const task = { poster_id: 'poster-1' };

test('the helper gets the helper screen even while the switch says Hire', () => {
  assert.equal(isWorkerSide(task, 'helper-1', 'poster'), true);
});

test('the poster gets the poster screen even while the switch says Earn', () => {
  assert.equal(isWorkerSide(task, 'poster-1', 'worker'), false);
});

test('before the job loads, the switch decides', () => {
  assert.equal(isWorkerSide(null, 'helper-1', 'worker'), true);
  assert.equal(isWorkerSide(undefined, 'helper-1', 'poster'), false);
  assert.equal(isWorkerSide(task, null, 'worker'), true);
});

test('a proof edited after it was sent gets a new key, an unchanged one keeps it', () => {
  const files = [{ path: 'a.jpg', label: 'after' }];
  const sent = proofKey('t1', 'Fixed the tap', files);
  assert.equal(proofKey('t1', 'Fixed the tap', [{ path: 'a.jpg', label: 'after' }]), sent);
  assert.notEqual(proofKey('t1', 'Fixed the tap and the sink', files), sent);
  assert.notEqual(proofKey('t1', 'Fixed the tap', [...files, { path: 'b.jpg' }]), sent);
  assert.notEqual(proofKey('t2', 'Fixed the tap', files), sent);
});
