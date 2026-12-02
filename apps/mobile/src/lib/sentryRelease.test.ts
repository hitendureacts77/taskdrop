import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scrubText } from './scrub.ts';
import { sentryRelease } from './sentryRelease.ts';

const ID = '0192ABCD-9876-5432-1098-765432109876';

test('a downloaded update gets its own release name and carries its id', () => {
  assert.deepEqual(sentryRelease('1.1.0', { updateId: ID, isEmbeddedLaunch: false }), {
    release: '1.1.0+ota.0192abcd',
    updateId: ID.toLowerCase(),
  });
});

test("the build's own code keeps the plain version, with the id still known", () => {
  assert.deepEqual(sentryRelease('1.1.0', { updateId: ID, isEmbeddedLaunch: true }), { release: '1.1.0', updateId: ID.toLowerCase() });
});

test('the website and a build without updates send the plain version', () => {
  assert.deepEqual(sentryRelease('1.1.0', { updateId: null, isEmbeddedLaunch: false }), { release: '1.1.0', updateId: undefined });
  assert.deepEqual(sentryRelease(undefined, { updateId: ID }), { release: undefined, updateId: ID.toLowerCase() });
});

test('the release name passes the scrubber unchanged, even for an id that is all digits', () => {
  const { release } = sentryRelease('1.1.0', { updateId: '98765432-1098-7654-3210-987654321098' });
  assert.equal(scrubText(release!), release);
});
