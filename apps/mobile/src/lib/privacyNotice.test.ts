// node --experimental-strip-types --test apps/mobile/src/lib/privacyNotice.test.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { NOTICE_VERSION, agreedToNotice, crashChoice } from './privacyNotice.ts';

const yes = (version = NOTICE_VERSION) => ({ version, choice: 'agreed' as const, at: '2026-12-23T00:00:00Z' });

test('both boxes, on the version shown today, count as agreed', () => {
  assert.equal(agreedToNotice({ signup: yes(), terms: yes() }), true);
  assert.equal(agreedToNotice({ signup: yes() }), false);
  assert.equal(agreedToNotice({ signup: yes('old'), terms: yes() }), false, 'an older notice is asked again');
  assert.equal(agreedToNotice({ signup: { ...yes(), choice: 'withdrawn' }, terms: yes() }), false);
  assert.equal(agreedToNotice(null), false);
});

test('the version fits what the database accepts', () => assert.match(NOTICE_VERSION, /^[0-9A-Za-z._-]{1,20}$/));

test('turning crash reports off is a withdrawal only after a yes', () => {
  assert.equal(crashChoice(true, null), 'agreed');
  assert.equal(crashChoice(false, null), 'refused');
  assert.equal(crashChoice(false, 'agreed'), 'withdrawn');
  assert.equal(crashChoice(false, 'withdrawn'), 'withdrawn');
});
