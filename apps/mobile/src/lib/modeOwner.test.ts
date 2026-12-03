import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { modeBelongsToOtherPerson } from './modeOwner.ts';

test('a different person starts on the default side; the same person or a first run keeps the saved one', () => {
  assert.equal(modeBelongsToOtherPerson('a', 'b'), true);
  assert.equal(modeBelongsToOtherPerson('a', 'a'), false);
  assert.equal(modeBelongsToOtherPerson(null, 'a'), false);
  assert.equal(modeBelongsToOtherPerson('', 'a'), false);
});

test('SessionWatch resets the side for a new person, and the username page only goes Home when still in front', () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(read('components/SessionWatch.tsx'), /modeBelongsToOtherPerson\(owner, userId\)\) setMode\('worker'\)/);
  assert.match(read('screens/PickUsernameScreen.tsx'), /screenRef\.current === 'pickUsername'\) reset\('home'\)/);
});
