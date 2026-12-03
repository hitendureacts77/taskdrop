import test from 'node:test';
import assert from 'node:assert/strict';
import { SHARE_NUDGE_GAP_MS, shareNudgeDue } from './shareNudge.ts';

test('shows when it was never shown', () => {
  assert.equal(shareNudgeDue(null, 1000), true);
  assert.equal(shareNudgeDue(undefined, 1000), true);
  assert.equal(shareNudgeDue(Number.NaN, 1000), true);
});

test('hides for a week after it was shown', () => {
  assert.equal(shareNudgeDue(1000, 1000 + SHARE_NUDGE_GAP_MS - 1), false);
  assert.equal(shareNudgeDue(1000, 1000 + SHARE_NUDGE_GAP_MS), true);
});
