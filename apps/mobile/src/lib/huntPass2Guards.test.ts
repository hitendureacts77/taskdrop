// Bug hunt pass 2 (3 Dec): screen-level fixes that have no pure function of their own, held by reading the source.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const between = (src: string, from: string, to: string) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));

test('Contact support: Send is taken on the tap, so two taps in one instant open one ticket', () => {
  const send = between(read('../screens/ContactScreen.tsx'), 'const send = async', 'const label =');
  assert.match(send, /sendingRef\.current\) return;/);
  assert.match(send, /sendingRef\.current = true;/);
  assert.match(send, /finally \{\s*sendingRef\.current = false;/);
});

test('Find work: a pull-to-refresh that lands after a newer search is dropped, and caps travel with their rows', () => {
  const src = read('../screens/explore/FindWork.tsx');
  const refresh = between(src, 'const refresh = async', '// Tell the screen what is searched');
  assert.match(refresh, /const asked = question;/);
  assert.match(refresh, /if \(askingNow\.current !== asked\) return;/);
  assert.ok(refresh.indexOf('askingNow.current !== asked') < refresh.indexOf('setRows(r.rows)'));
  assert.match(src, /askingNow\.current = question;/);
  // The caps are no longer set inside the read, where a stale answer could still set them.
  const load = between(src, 'const load = useCallback(async', '// What the jobs on screen answer');
  assert.doesNotMatch(load, /setCaps\(/);
});

test('Find work: the live place is read on the list too, so it uses the same centre Search counted around', () => {
  const src = read('../screens/ExploreScreen.tsx');
  assert.match(src, /useLivePlace\(screen === 'explore'\)/);
  assert.doesNotMatch(src, /useLivePlace\(onMap\)/);
  // Search counts around live ?? area too (picked first), the same order as Find work's centre.
  assert.match(read('../screens/SearchScreen.tsx'), /const at = picked \?\? live \?\? area;/);
  assert.match(src, /const centre = lookAt \? .* : live \? .* : area \?/);
});

test('Sign-out: with nothing registered in this run, the phone token is read without asking and forgotten', () => {
  const push = read('./push.ts');
  const fn = between(push, 'export async function currentPushTokenWithoutAsking', 'function configure()');
  assert.match(fn, /getPermissionsAsync\(\)/);
  assert.match(fn, /if \(!current\.granted\) return null;/);
  assert.doesNotMatch(fn, /requestPermissionsAsync/);
  assert.match(read('./push.web.ts'), /export async function currentPushTokenWithoutAsking\(\): Promise<string \| null>/);
  const auth = read('../providers/AuthProvider.tsx');
  const signOut = between(auth, 'const signOut = useCallback', 'const continueAsGuest');
  assert.match(signOut, /remembered \?\? \(me \? \(\(await within\(currentPushTokenWithoutAsking\(\), 3000\)\) \?\? null\) : null\)/);
  assert.ok(signOut.indexOf('currentPushTokenWithoutAsking') < signOut.indexOf('supabase.auth.signOut('));
});

test('Promote: start, activate and cancel are taken on the tap, not only on the busy state', () => {
  const src = read('../screens/PromoteScreen.tsx');
  for (const name of ['const start = async', 'const activate = async', 'const dropUnpaid = async']) {
    const body = between(src, name, '\n  };');
    assert.match(body, /if \(actingRef\.current \|\|/, name);
    assert.match(body, /actingRef\.current = true;/, name);
    assert.match(body, /finally \{\s*actingRef\.current = false;/, name);
  }
});

test('Plan a big day and crew chat: save and send are taken on the tap', () => {
  const big = between(read('../screens/BigDayScreen.tsx'), 'const save = async', '\n  };');
  assert.match(big, /savingRef\.current \|\|/);
  assert.match(big, /finally \{\s*savingRef\.current = false;/);
  const crew = between(read('../screens/CrewScreen.tsx'), 'const send = async', '\n  };');
  assert.match(crew, /sendingRef\.current\) return;/);
  assert.match(crew, /finally \{\s*sendingRef\.current = false;/);
});

test('My earnings: a failed read of your own numbers shows a retry, and only the newest window fills the figures', () => {
  const src = read('../screens/AnalyticsScreen.tsx');
  assert.match(src, /mineFailed \? \(/);
  assert.match(src, /setMineTry\(\(n\) => n \+ 1\)/);
  assert.doesNotMatch(src, /\.then\(\(m\) => alive && setMine\(m\)\)\s*\.catch\(\(\) => \{\}\)/);
  assert.match(src, /const my = \+\+loadSeq\.current;/);
  assert.match(src, /if \(my !== loadSeq\.current\) return;\s*setStats\(s\);/);
});
