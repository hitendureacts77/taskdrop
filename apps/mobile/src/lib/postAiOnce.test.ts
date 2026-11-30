import test from 'node:test';
import assert from 'node:assert/strict';
import { keptAiCarries, markDraftAi, offerEnhance, putDraft, type PostDraft } from './postAiOnce.ts';

const fresh = { signedIn: true, used: false, busy: false, unavailable: false };

test('the button is offered once: not after the rewrite, while waiting, to a guest, or when AI is unavailable', () => {
  assert.equal(offerEnhance(fresh), true);
  assert.equal(offerEnhance({ ...fresh, used: true }), false);
  assert.equal(offerEnhance({ ...fresh, busy: true }), false);
  assert.equal(offerEnhance({ ...fresh, signedIn: false }), false);
  assert.equal(offerEnhance({ ...fresh, unavailable: true }), false);
});

test('the same kept post opened again keeps its used rewrite; a different post starts fresh', () => {
  const kept = { prompt: 'Fix my kitchen tap', draftId: 'd1', aiUsed: true };
  assert.equal(keptAiCarries(kept, { prompt: ' Fix my kitchen tap ', draftId: null }), true);
  assert.equal(keptAiCarries(kept, { prompt: 'Fix my kitchen tap today', draftId: 'd1' }), true);
  assert.equal(keptAiCarries(kept, { prompt: 'Paint one wall', draftId: null }), false);
  assert.equal(keptAiCarries(kept, { prompt: 'Paint one wall', draftId: 'd2' }), false);
  assert.equal(keptAiCarries({ ...kept, draftId: null }, { prompt: 'Paint one wall', draftId: null }), false);
  assert.equal(keptAiCarries({ ...kept, aiUsed: false }, { prompt: 'Fix my kitchen tap', draftId: 'd1' }), false);
  assert.equal(keptAiCarries(null, { prompt: 'Fix my kitchen tap', draftId: null }), false);
});

const rows: PostDraft[] = [
  { id: 'd1', prompt: 'Fix my kitchen tap', savedAt: 1, aiUsed: true },
  { id: 'd2', prompt: 'Paint one wall', savedAt: 2 },
];

test('a draft saved again never loses its used rewrite, by id or by the same words', () => {
  const byId = putDraft(rows, { id: 'd1', prompt: 'Fix my bathroom tap', savedAt: 3, aiUsed: false });
  assert.deepEqual(byId, [{ id: 'd1', prompt: 'Fix my bathroom tap', savedAt: 3, aiUsed: true }, rows[1]]);
  const byWords = putDraft(rows, { id: 'd9', prompt: 'Fix my kitchen tap', savedAt: 3 });
  assert.deepEqual(byWords, [{ id: 'd9', prompt: 'Fix my kitchen tap', savedAt: 3, aiUsed: true }, rows[1]]);
});

test('a new draft starts without the mark, and takes it when its post has had the rewrite', () => {
  assert.deepEqual(putDraft(rows, { id: 'd3', prompt: 'Walk my dog', savedAt: 3, aiUsed: false })[0], {
    id: 'd3',
    prompt: 'Walk my dog',
    savedAt: 3,
  });
  assert.equal(putDraft(rows, { id: 'd3', prompt: 'Walk my dog', savedAt: 3, aiUsed: true })[0]?.aiUsed, true);
});

test('markDraftAi marks only that draft', () => {
  assert.deepEqual(markDraftAi(rows, 'd2'), [rows[0], { ...rows[1], aiUsed: true }]);
  assert.deepEqual(markDraftAi(rows, 'none'), rows);
});
