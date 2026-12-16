#!/usr/bin/env node
/**
 * Uptime check of the staging backend and its money functions (review H15), run by
 * .github/workflows/uptime-check.yml. It only asks; nothing is written, no money moves, nobody signs in.
 *
 * What each answer proves:
 *   api health          200 and ok: the gateway, the api function and the database answer
 *   money functions     OPTIONS 200 or GET 405 ("POST only"): the function is deployed and boots (a boot error is
 *                       503, a missing one 404)
 *   money webhooks      GET 405, the same, for the two addresses Razorpay calls
 *   sign-in             Supabase Auth's own health address
 *   production alarm    GitHub finished a run of production-alarm.yml in the last 36 hours (asked only when GH_TOKEN and
 *                       GITHUB_REPOSITORY are set). A red run counts: the alarm ran and told the owner itself
 *
 * Needs EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY (public values). Writes a Markdown report to the
 * file named in UPTIME_REPORT when something is down, and exits 1.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SLOW_MS = 5000;

/** The alarm runs once a day and GitHub can start it many hours late (31 hours between two daily runs has been seen). */
export const ALARM_MAX_AGE_H = 36;

/** The checks, for one project address and its public key. */
export function checksFor(base, key) {
  const auth = { apikey: key, Authorization: `Bearer ${key}` };
  const fn = (name) => `${base}/functions/v1/${name}`;
  return [
    { name: 'api health', url: fn('api/health'), method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{}', want: [200], ok: (b) => b?.ok === true },
    { name: 'razorpay', url: fn('razorpay'), method: 'OPTIONS', headers: auth, want: [200] },
    { name: 'money', url: fn('money'), method: 'GET', headers: auth, want: [405] },
    { name: 'razorpay-webhook', url: fn('razorpay-webhook'), method: 'GET', headers: {}, want: [405] },
    { name: 'money-webhook', url: fn('money-webhook'), method: 'GET', headers: {}, want: [405] },
    { name: 'sign-in (auth)', url: `${base}/auth/v1/health`, method: 'GET', headers: { apikey: key }, want: [200] },
  ];
}

/** Judges one answer. `body` is the parsed JSON or null. */
export const passed = (check, status, body) => check.want.includes(status) && (!check.ok || check.ok(body));

async function ask(check) {
  const started = Date.now();
  try {
    const res = await fetch(check.url, { method: check.method, headers: check.headers, body: check.body, signal: AbortSignal.timeout(20_000) });
    const body = await res.json().catch(() => null);
    return { name: check.name, status: res.status, ms: Date.now() - started, ok: passed(check, res.status, body) };
  } catch {
    return { name: check.name, status: 0, ms: Date.now() - started, ok: false };
  }
}

/** Hours since the alarm last really ran (green or red; a cancelled or timed-out run checked nothing). Infinity if never. */
export function alarmAgeHours(runs, now = Date.now()) {
  const times = (runs ?? [])
    .filter((r) => r.status === 'completed' && ['success', 'failure'].includes(r.conclusion))
    .map((r) => Date.parse(r.run_started_at));
  return times.length ? (now - Math.max(...times)) / 3_600_000 : Infinity;
}

/** Asks GitHub when the production alarm last ran. Being unable to ask counts as a failure. */
export async function askAlarm({ repo, token, fetchImpl = fetch, now = Date.now() }) {
  const started = Date.now();
  const url = `https://api.github.com/repos/${repo}/actions/workflows/production-alarm.yml/runs?branch=redesigned-2.0&status=completed&per_page=30`;
  try {
    const res = await fetchImpl(url, {
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    const age = res.ok ? alarmAgeHours((await res.json()).workflow_runs, now) : null;
    const said = age === null ? 'last run unknown' : age === Infinity ? 'no run found' : `last run ${Math.round(age)} h ago`;
    return { name: `production alarm (${said}, limit ${ALARM_MAX_AGE_H} h)`, status: res.status, ms: Date.now() - started, ok: age !== null && age <= ALARM_MAX_AGE_H };
  } catch {
    return { name: 'production alarm (last run unknown)', status: 0, ms: Date.now() - started, ok: false };
  }
}

/** A failure is asked twice more, 20 seconds apart: one blip or a deploy in progress is not an outage. */
export async function checkWithRetries(check, run = ask, pauseMs = 20_000) {
  let result = await run(check);
  for (let i = 0; i < 2 && !result.ok; i++) {
    await new Promise((r) => setTimeout(r, pauseMs));
    result = await run(check);
  }
  return result;
}

const line = (r) => `| ${r.name} | ${r.ok ? (r.ms > SLOW_MS ? 'slow' : 'up') : '**DOWN**'} | ${r.status || 'no answer'} | ${r.ms} ms |`;

export const report = (results) => ['| Check | State | HTTP | Time |', '|---|---|---|---|', ...results.map(line)].join('\n');

async function main() {
  const base = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (!base || !key) {
    console.error('Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY.');
    process.exit(2);
  }
  const asks = checksFor(base.replace(/\/$/, ''), key).map((c) => checkWithRetries(c));
  const { GH_TOKEN: token, GITHUB_REPOSITORY: repo } = process.env;
  if (token && repo) asks.push(checkWithRetries({ repo, token }, askAlarm));
  const results = await Promise.all(asks);
  const table = report(results);
  console.log(table);
  if (results.every((r) => r.ok)) return;
  if (process.env.UPTIME_REPORT) writeFileSync(process.env.UPTIME_REPORT, table + '\n');
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
