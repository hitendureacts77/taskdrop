// node --test scripts/check-guest-read.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { guestReadProblem } from './check-guest-read.mjs';

const answer = (status, key = 'KEY') => async (url, init) => {
  assert.equal(url, 'https://x.supabase.co/functions/v1/api');
  assert.equal(init.headers.apikey, key);
  assert.equal(init.headers.Authorization, undefined, 'a signed-out app sends only the apikey');
  return { status };
};

test('200 passes', async () => assert.equal((await guestReadProblem('https://x.supabase.co/', 'KEY', answer(200))).ok, true));

test('401 (a key the server does not take as a guest) fails and names the fix without the key', async () => {
  const r = await guestReadProblem('https://x.supabase.co', 'K3Y-VALUE', answer(401, 'K3Y-VALUE'));
  assert.equal(r.ok, false);
  assert.match(r.why, /401/);
  assert.match(r.why, /publishable/);
  assert.ok(!r.why.includes('K3Y-VALUE'));
});

test('missing values and an unreachable project fail', async () => {
  assert.equal((await guestReadProblem('', 'KEY')).ok, false);
  assert.equal((await guestReadProblem('https://x.supabase.co', 'KEY', async () => { throw new Error('down'); })).ok, false);
});
