// Plan 2.24: source maps go to the Sentry organisation the build reports to. Run: node --test scripts/sentry-target.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isEuDsn, sentryUploadTarget } from './lib/sentry-target.mjs';

const EU = 'https://abc@o1.ingest.de.sentry.io/2';
const US = 'https://abc@o1.ingest.us.sentry.io/2';
const tokens = { SENTRY_AUTH_TOKEN_TASKDROP_EU: 'eu', SENTRY_AUTH_TOKEN_TASKDROP_USERAPP: 'us' };

test('an EU address uploads to the EU organisation, with the EU token only', () => {
  const t = sentryUploadTarget({ ...tokens, SENTRY_AUTH_TOKEN: 'us-plain', EXPO_PUBLIC_SENTRY_DSN: EU });
  assert.deepEqual([t.org, t.project, t.token], ['taskdrop-eu', 'taskdrop', 'eu']);
  // No EU token: nothing to upload with. The old organisation's token is never sent there.
  assert.equal(sentryUploadTarget({ SENTRY_AUTH_TOKEN: 'us-plain', SENTRY_AUTH_TOKEN_TASKDROP_USERAPP: 'us', EXPO_PUBLIC_SENTRY_DSN: EU }).token, '');
});

test('a US address, or none, uploads where it always did, and never with the EU token', () => {
  for (const dsn of [US, '', undefined]) {
    const t = sentryUploadTarget({ ...tokens, EXPO_PUBLIC_SENTRY_DSN: dsn });
    assert.deepEqual([t.org, t.project, t.token], ['hitendu', 'taskdrop', 'us']);
  }
  assert.equal(sentryUploadTarget({ ...tokens, SENTRY_AUTH_TOKEN: 'plain' }).token, 'plain');
  assert.equal(sentryUploadTarget({ SENTRY_AUTH_TOKEN_TASKDROP_EU: 'eu', EXPO_PUBLIC_SENTRY_DSN: US }).token, '');
});

test('only a real EU ingest address counts as one', () => {
  assert.equal(isEuDsn(` ${EU} `), true);
  for (const bad of [US, 'https://abc@o1.ingest.de.sentry.io.evil.test/2', 'http://abc@o1.ingest.de.sentry.io/2', 'https://x.test/?a@o1.ingest.de.sentry.io/2']) assert.equal(isEuDsn(bad), false, bad);
});

test('the production release never hands the EU token to its website build', () => {
  const read = (f) => readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8');
  assert.doesNotMatch(read('release-production.yml'), /SENTRY_AUTH_TOKEN_TASKDROP_EU/);
  assert.match(read('deploy-staging.yml'), /SENTRY_AUTH_TOKEN_TASKDROP_EU: \$\{\{ secrets\.SENTRY_AUTH_TOKEN_TASKDROP_EU \}\}/);
});
