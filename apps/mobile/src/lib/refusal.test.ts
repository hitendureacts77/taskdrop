/**
 * One reader for both refusal shapes (full app review F15). Run from the repo root:
 *   node --experimental-strip-types --test apps/mobile/src/lib/refusal.test.ts
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError, readRefusal, refusalError } from './errors.ts';

test('the money functions: plain words, a code word, and whether to simply try again', () => {
  assert.deepEqual(readRefusal({ ok: false, error: 'The payment company is slow to answer. Nothing was charged. Please try again.', code: 'PROVIDER_SLOW', retryable: true }), {
    message: 'The payment company is slow to answer. Nothing was charged. Please try again.', code: 'PROVIDER_SLOW', details: null, retryable: true,
  });
  assert.deepEqual(readRefusal({ error: 'Sign in first' }), { message: 'Sign in first', code: null, details: null, retryable: false }, 'an older server');
});

test('the api: the same result from its nested shape', () => {
  assert.deepEqual(readRefusal({ ok: false, error: { message: 'Not enough money in your wallet', code: 'WALLET_SHORT', details: '2500' } }), {
    message: 'Not enough money in your wallet', code: 'WALLET_SHORT', details: '2500', retryable: false,
  });
});

test('a success, or something that is not ours, is not a refusal', () => {
  assert.equal(readRefusal({ ok: true, status: 'held' }), null);
  assert.equal(readRefusal({ ok: false, error: {} }), null);
  assert.equal(readRefusal(null), null);
  assert.equal(readRefusal('oops'), null);
  assert.equal(readRefusal([{ error: 'x' }]), null);
});

test('as an error: an ApiError a screen can react to by code', () => {
  const e = refusalError({ message: 'This task is paid from the wallet.', code: 'WALLET_FLOW', details: null, retryable: false });
  assert.ok(e instanceof ApiError);
  assert.equal(e.message, 'This task is paid from the wallet.');
  assert.equal(e.code, 'WALLET_FLOW');
  assert.equal(e.retryable, false);
  assert.equal(refusalError({ message: 'Slow', code: 'PROVIDER_SLOW', details: null, retryable: true }).retryable, true);
});
