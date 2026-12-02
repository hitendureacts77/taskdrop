import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canSignInWithPassword, signOutMessage } from './signOutText.ts';

test('W2-16: the sign-out question lists every sign-in method the person has', () => {
  assert.equal(
    signOutMessage({ phone: true, google: false, username: true }),
    'You’ll need your phone number or your username and password to sign back in. Your tasks and money stay safe.',
  );
  assert.match(signOutMessage({ phone: true, google: true, username: true }), /your phone number, your Google account or your username and password/);
  assert.match(signOutMessage({ phone: false, google: true, username: false }), /^You’ll need your Google account to/);
});

test('a username alone is not a way to sign in: it takes a password too', () => {
  assert.equal(canSignInWithPassword('asha', true), true);
  assert.equal(canSignInWithPassword('asha', false), false);
  // Not read yet: nothing is ticked or promised.
  assert.equal(canSignInWithPassword('asha', undefined), false);
  assert.equal(canSignInWithPassword(null, true), false);
  assert.equal(canSignInWithPassword('', true), false);
});

test('the tick and the sign-out question both use that rule', () => {
  const account = readFileSync(new URL('../screens/AccountScreen.tsx', import.meta.url), 'utf8');
  assert.match(account, /canSignInWithPassword\(profile\?\.username, verify\?\.hasPassword\) \? '✓' : '–'\} Username and password/);
  const hook = readFileSync(new URL('./useSignOutMessage.ts', import.meta.url), 'utf8');
  assert.match(hook, /username: canSignInWithPassword\(username, v\.hasPassword\)/);
});

test('while the methods are still loading, no method is guessed', () => {
  assert.doesNotMatch(signOutMessage(null), /Google|phone/);
});
