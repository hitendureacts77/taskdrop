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
 *
 * Needs EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY (public values). Writes a Markdown report to the
 * file named in UPTIME_REPORT when something is down, and exits 1.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SLOW_MS = 5000;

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
  const results = await Promise.all(checksFor(base.replace(/\/$/, ''), key).map((c) => checkWithRetries(c)));
  const table = report(results);
  console.log(table);
  if (results.every((r) => r.ok)) return;
  if (process.env.UPTIME_REPORT) writeFileSync(process.env.UPTIME_REPORT, table + '\n');
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
