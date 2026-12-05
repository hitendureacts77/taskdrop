// Chat and notification bug hunt (2 Dec 2026): source checks that keep each fix in place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the web push file exports what sign-out calls, so web sign-out does not throw', () => {
  assert.match(read('lib/push.web.ts'), /export function forgetPushRegistration\(\)/);
});

test('the live channel is not joined once the last listener has left', () => {
  const s = read('lib/live.ts');
  assert.match(s, /listeners\.size === 0\) return;\s*\n\s*if \(channel\)/);
  assert.match(s, /await supabase\.realtime\.setAuth\(\);[\s\S]*if \(listeners\.size === 0\) return;/);
});

test('a chat whose first load failed loads again when the person comes back', () => {
  const s = read('screens/ChatScreen.tsx');
  assert.match(s, /let loaded = false;/);
  assert.match(s, /if \(!loaded\) return loadThread\(\);/);
});

test('a permission refusal (blocked) is final: no "tap to retry" bubble', () => {
  assert.match(read('screens/ChatScreen.tsx'), /e\.code === 'CONTACT_DETAILS' \|\| e\.code === 'FORBIDDEN' \|\| e\.code === '42501'\)/);
});
