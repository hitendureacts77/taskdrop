/**
 * Tests for how failed calls are told apart. Run from the repo root:
 *   node --experimental-strip-types --test apps/mobile/src/lib/errors.test.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { format } from 'node:util';
import { ACCOUNT_CLOSED, TOO_MANY, apiFailureKind, friendlyMessage, warnDevError } from './errors.ts';

test('a closed account is told so, not "no permission" or a blank (B6)', () => {
  assert.equal(ACCOUNT_CLOSED, 'This account is closed. Contact support.');
  assert.equal(friendlyMessage({ message: 'User is banned', code: 'user_banned', status: 403 }), ACCOUNT_CLOSED);
  assert.equal(friendlyMessage({ message: 'User is banned' }), ACCOUNT_CLOSED);
  assert.equal(apiFailureKind({ message: 'User is banned', code: 'user_banned', status: 403 }), 'refused');
});

test('no network is offline, not a bug', () => {
  assert.equal(apiFailureKind({ message: 'Network request failed' }), 'offline');
  assert.equal(apiFailureKind({ message: 'TypeError: Failed to fetch' }), 'offline');
});

test('an ended session is signed_out', () => {
  assert.equal(apiFailureKind({ message: 'JWT expired', status: 401 }), 'signed_out');
});

test('a refusal written on purpose, a duplicate and a permission error are refused', () => {
  assert.equal(apiFailureKind({ message: 'That task no longer exists', code: 'P0001' }), 'refused');
  assert.equal(apiFailureKind({ message: 'duplicate key value', code: '23505' }), 'refused');
  assert.equal(apiFailureKind({ message: 'permission denied for table x', code: '42501' }), 'refused');
});

test('anything we have no wording for is unexpected', () => {
  assert.equal(apiFailureKind({ message: 'relation "x" does not exist', code: '42P01' }), 'unexpected');
  assert.equal(apiFailureKind({ message: 'boom', status: 500 }), 'unexpected');
});

test("Supabase's sign-in limit (429) says wait a minute, not a vague error (2.8b)", () => {
  assert.equal(TOO_MANY, 'Too many tries. Please wait a minute and try again.');
  assert.equal(friendlyMessage({ message: 'Request rate limit reached', code: 'over_request_rate_limit', status: 429 }), TOO_MANY);
  assert.equal(friendlyMessage({ message: 'email rate limit exceeded', code: 'over_email_send_rate_limit' }), TOO_MANY);
  assert.equal(friendlyMessage({ message: 'Too Many Requests' }), TOO_MANY);
  assert.equal(apiFailureKind({ message: 'Request rate limit reached', status: 429 }), 'refused');
});

test('dev warnings retain the operation, category and HTTP status and omit private data', (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, '__DEV__');
  t.after(() => {
    if (before) Object.defineProperty(globalThis, '__DEV__', before);
    else Reflect.deleteProperty(globalThis, '__DEV__');
  });
  const output: string[] = [];
  t.mock.method(console, 'warn', (...args: unknown[]) => output.push(format(...args)));
  globalThis.__DEV__ = true;
  warnDevError({
    status: 401,
    message: 'private-message',
    code: 'private-provider-code',
    details: 'private-details',
    url: '/callback?code=private-query',
  }, 'phone-auth');
  warnDevError(new Error('private-exception'), 'widget-refresh');
  warnDevError('private-provider-string', 'google-auth');
  warnDevError({ status: 'private-status', message: 'private-message' }, 'callback?code=private-query');
  warnDevError({ status: 123456 }, 'google-auth');
  assert.equal(output.length, 5);
  assert.match(output[0], /phone-auth/);
  assert.match(output[0], /signed_out/);
  assert.match(output[0], /\b401\b/);
  assert.doesNotMatch(output.join('\n'), /private-|\?code=|123456/);

  globalThis.__DEV__ = false;
  warnDevError(new Error('private-exception'), 'widget-refresh');
  assert.equal(output.length, 5);
});

test('auth and Android widget logs never print provider messages or caught values', () => {
  for (const file of ['../providers/AuthProvider.tsx', '../widgets/nativeWidgets.android.ts']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\bconsole\.\w+\s*\(/, file);
    for (const [call] of source.matchAll(/\blog\.\w+\s*\([^;]+/g)) {
      // Session telemetry may record a boolean derived with /banned/i.test(error.message).
      const fields = call.replace(/\.test\(\w+\.message\)/g, '');
      assert.doesNotMatch(fields, /\.message\b|\bString\(e\)|\boauthError\b|\bgoogle\.error\b/, file);
    }
  }
});
