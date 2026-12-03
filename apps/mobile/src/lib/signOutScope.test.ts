import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { signOutScope } from './signOutScope.ts';

test('a plain sign-out ends this device only; every device has to be asked for', () => {
  assert.equal(signOutScope(), 'local');
  assert.equal(signOutScope({}), 'local');
  assert.equal(signOutScope({ everywhere: false }), 'local');
  assert.equal(signOutScope({ everywhere: true }), 'global');
});

test('a press event passed straight to signOut does not sign out other devices', () => {
  assert.equal(signOutScope({ nativeEvent: {}, everywhere: 'yes' } as never), 'local');
});

const src = new URL('../', import.meta.url);
const sources = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .map((f) => f.replace(/\\/g, '/'))
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
  .map((file) => ({ file, text: readFileSync(new URL(file, src), 'utf8') }));

test('no call leaves the scope to supabase-js, whose default is every device', () => {
  const calls = sources.flatMap(({ file, text }) => [...text.matchAll(/\bauth\.signOut\(([^;]*)/g)].map((m) => ({ file, args: m[1]! })));
  assert.ok(calls.length >= 2, 'the sign-out calls were not found');
  for (const c of calls) assert.match(c.args, /^\{ scope: /, `${c.file} calls auth.signOut without a scope`);
});

test('only "Sign out of all devices" and a turned-away account sign out everywhere', () => {
  const everywhere = sources
    .flatMap(({ file, text }) => [...text.matchAll(/\bsignOut\(\{ everywhere: true \}\)/g)].map(() => file))
    .sort();
  // The guest's post sheet (review A2) turns away an under-age account the way the sign-in page does.
  assert.deepEqual(everywhere, ['components/AgeGate.tsx', 'components/GuestPostSheet.tsx', 'screens/AccessScreen.tsx', 'screens/AccountScreen.tsx']);
  const account = sources.find((s) => s.file === 'screens/AccountScreen.tsx')!.text;
  // The server ends every session first; only then is this device's copy cleared.
  assert.match(account, /endMySessions\(true\)\s*\.then\(\(\) => signOut\(\{ everywhere: true \}\)/);
});

test('account deletion still clears this device after the server has signed it out everywhere', () => {
  const extras = sources.find((s) => s.file === 'data/extras.ts')!.text;
  assert.match(extras, /act\('deleteMyAccount'[\s\S]{0,300}auth\.signOut\(\{ scope: 'local' \}\)/);
});
