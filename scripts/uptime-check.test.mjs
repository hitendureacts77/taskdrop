import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ALARM_MAX_AGE_H, alarmAgeHours, askAlarm, checkWithRetries, checksFor, passed, report } from './uptime-check.mjs';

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

const now = Date.parse('2026-12-16T12:00:00Z');
const ran = (hoursAgo, conclusion = 'success') => ({ status: 'completed', conclusion, run_started_at: new Date(now - hoursAgo * 3_600_000).toISOString() });
const github = (runs, status = 200) => async () => new Response(JSON.stringify({ workflow_runs: runs }), { status });

test('a red alarm run counts as run; a cancelled, timed-out or unfinished one does not', () => {
  assert.equal(alarmAgeHours([ran(50), ran(5, 'failure')], now), 5);
  assert.equal(alarmAgeHours([ran(1, 'cancelled'), ran(2, 'timed_out'), { ...ran(1), status: 'in_progress', conclusion: null }, ran(40)], now), 40);
  assert.equal(alarmAgeHours([], now), Infinity);
});

test('the alarm check fails when the last run is too old, missing or cannot be read', async () => {
  const ask = (fetchImpl) => askAlarm({ repo: 'o/r', token: 'secret-token', now, fetchImpl });
  assert.equal((await ask(github([ran(ALARM_MAX_AGE_H - 1)]))).ok, true);
  const old = await ask(github([ran(ALARM_MAX_AGE_H + 4)]));
  assert.equal(old.ok, false);
  assert.match(report([old]), /production alarm \(last run 40 h ago, limit 36 h\) \| \*\*DOWN\*\*/);
  assert.equal((await ask(github([]))).ok, false);
  assert.equal((await ask(github([], 403))).ok, false);
  const offline = await ask(async () => { throw new Error('offline'); });
  assert.equal(offline.ok, false);
  assert.doesNotMatch(report([old, offline]), /secret-token/);
});

test('both checks are set to once a day, and the daily check may read when the alarm ran', () => {
  const wf = (name) => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');
  for (const name of ['production-alarm.yml', 'uptime-check.yml']) {
    const crons = [...wf(name).matchAll(/cron: '([^']+)'/g)].map((m) => m[1]);
    assert.equal(crons.length, 1, name);
    assert.match(crons[0], /^\d+ \d+ \* \* \*$/, name);
  }
  assert.match(wf('uptime-check.yml'), /actions: read/);
  assert.match(wf('uptime-check.yml'), /GH_TOKEN: \$\{\{ github\.token \}\}\s+- name: open/);
});
