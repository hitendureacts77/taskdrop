import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkWithRetries, checksFor, passed, report } from './uptime-check.mjs';

const checks = checksFor('https://example.supabase.co', 'public-key');
const byName = (n) => checks.find((c) => c.name === n);

test('api health needs 200 and ok; a function answering 405 is up; a boot error is down', () => {
  assert.ok(passed(byName('api health'), 200, { ok: true }));
  assert.ok(!passed(byName('api health'), 200, { ok: false }));
  assert.ok(!passed(byName('api health'), 503, { ok: false }));
  assert.ok(passed(byName('money-webhook'), 405, null));
  assert.ok(!passed(byName('money-webhook'), 503, null));
  assert.ok(!passed(byName('money-webhook'), 404, null));
});

test('a failure is asked three times in all before it counts; a success once', async () => {
  let asked = 0;
  const down = await checkWithRetries(byName('money'), async () => (asked++, { ok: false }), 0);
  assert.equal(asked, 3);
  assert.equal(down.ok, false);
  asked = 0;
  await checkWithRetries(byName('money'), async () => (asked++, { ok: true }), 0);
  assert.equal(asked, 1);
});

test('the report names each check and its state, and holds no address or key', () => {
  const text = report([{ name: 'money', ok: false, status: 503, ms: 90 }]);
  assert.match(text, /\| money \| \*\*DOWN\*\* \| 503 \| 90 ms \|/);
  assert.doesNotMatch(text, /public-key|supabase/);
});
