// A failed load of "My complaints" must not read as "No complaints".
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const src = readFileSync(new URL('./DisputesScreen.tsx', import.meta.url), 'utf8');

test('DisputesScreen shows a retry on a failed load, never an empty list', () => {
  assert.match(src, /LoadFailed/);
  assert.doesNotMatch(src, /catch\(\(\) => alive && setRows\(\[\]\)\)/);
});
