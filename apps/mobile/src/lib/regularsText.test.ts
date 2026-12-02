import test from 'node:test';
import assert from 'node:assert/strict';
import { regularsSentText, sendToRegularsLabel } from './regularsText.ts';

test('the button shows how many regulars get it', () => {
  assert.equal(sendToRegularsLabel(4), 'Send to my regulars (4)');
});

test('the toast says how many were sent, and who was told before', () => {
  assert.equal(regularsSentText({ sent: 1, already: 0, skipped: 0, total: 1 }), 'Sent to 1 regular. Your task stays open to everyone');
  assert.equal(
    regularsSentText({ sent: 3, already: 2, skipped: 0, total: 5 }),
    'Sent to 3 regulars (2 were told before). Your task stays open to everyone',
  );
  assert.equal(regularsSentText({ sent: 0, already: 3, skipped: 0, total: 3 }), 'Your regulars were already told about this task');
  assert.equal(regularsSentText({ sent: 0, already: 0, skipped: 0, total: 0 }), 'You have no regulars yet');
  assert.equal(regularsSentText({ sent: 0, already: 0, skipped: 2, total: 2 }), 'Could not reach your regulars right now. Try again later');
});
