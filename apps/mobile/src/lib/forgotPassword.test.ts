import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FORGOT_WINDOW_MS, forgotPassword } from './forgotPassword.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('the forgot-password mark lasts for one sign-in and runs out before the server says no', () => {
  forgotPassword.clear();
  assert.equal(forgotPassword.pending(), false);
  forgotPassword.mark(1_000);
  assert.equal(forgotPassword.pending(1_000), true);
  assert.equal(forgotPassword.pending(1_000 + FORGOT_WINDOW_MS - 1), true);
  assert.equal(forgotPassword.pending(1_000 + FORGOT_WINDOW_MS), false);
  assert.ok(FORGOT_WINDOW_MS < 15 * 60_000);
  forgotPassword.clear();
  assert.equal(forgotPassword.pending(1_001), false);
});

test('what a guest was doing carries on after the new password, once, and never after a cleared mark', () => {
  let ran = 0;
  forgotPassword.mark();
  forgotPassword.then(() => ran++);
  forgotPassword.finish();
  forgotPassword.finish();
  assert.equal(ran, 1);
  assert.equal(forgotPassword.pending(), false);
  forgotPassword.then(() => ran++);
  forgotPassword.clear();
  forgotPassword.finish();
  assert.equal(ran, 1);
});

test('a WhatsApp number with no account never becomes a new account from Forgot password', () => {
  const flow = read('./useSignInFlow.ts');
  const ask = flow.slice(flow.indexOf("step.kind === 'ask-birth'"));
  assert.ok(ask.indexOf('forgotPassword.pending()') > 0 && ask.indexOf('forgotPassword.pending()') < ask.indexOf('setWaBirth(true)'));
});

test('an ordinary sign-in never asks for a new password', () => {
  const page = read('../screens/AccessScreen.tsx');
  for (const fn of ['const googleSignIn = async', 'const appleSignIn = async', 'const passwordSignIn = async']) {
    assert.match(page.slice(page.indexOf(fn)).slice(0, 700), /forgotPassword\.clear\(\)/, fn);
  }
  const sheet = read('../components/GuestPostSheet.tsx');
  assert.match(sheet.slice(sheet.indexOf('const googleSignIn = async')).slice(0, 200), /forgotPassword\.clear\(\)/);
});
