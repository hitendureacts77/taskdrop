/** Tests for the Cloudflare link-preview Worker (cloudflare/link-preview-worker.mjs). Run: node --test scripts/link-preview-worker.test.mjs */
import assert from 'node:assert/strict';
import test from 'node:test';
import { linkOf, respond } from '../cloudflare/link-preview-worker.mjs';

const ID = '84d6a2b0-fb2e-483d-9911-0123456789ab';
const INDEX = '<!doctype html><html><head><title>TaskDrop</title><meta name="description" content="x"></head><body><div id="root"></div></body></html>';
const BOT = 'WhatsApp/2.23.20.0';
const PERSON = { display_name: 'Ravi', skills: ['Plumbing'], loc_label: 'Madhapur, Hyderabad', worker_rating_avg: 4.5, worker_rating_count: 2 };
const env = { EXPO_PUBLIC_SUPABASE_URL: 'https://x.supabase.co', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon' };

/** The static files, as the ASSETS binding answers: the app page with the _headers security headers. */
function assets({ status = 200, type = 'text/html; charset=utf-8' } = {}) {
  const calls = [];
  return {
    calls,
    ASSETS: {
      fetch: async (req) => {
        calls.push(req.url);
        return new Response(status === 200 ? INDEX : 'nope', {
          status,
          headers: { 'content-type': type, 'x-frame-options': 'DENY', 'x-robots-tag': 'noindex, nofollow', 'cache-control': 'no-cache', etag: '"abc"' },
        });
      },
    },
  };
}

/** The guest API: a task, a person and their numbers, or a failure. */
function api({ task = { title: 'Fix <my> tap', benchmark_minor: 20000, loc_label: 'Madhapur' }, person = PERSON, fail = false, seen = [] } = {}) {
  return async (url) => {
    seen.push(String(url));
    if (fail) throw new Error('down');
    const u = String(url);
    const data = u.endsWith('/tasks/getTask') ? task : u.endsWith('/profile/getProfile') ? person : { jobsDone: 4 };
    return new Response(JSON.stringify({ ok: true, data }));
  };
}

const req = (path, { ua = BOT, host = 'taskdrop-production.hitendureacts.workers.dev', method = 'GET' } = {}) =>
  new Request(`https://${host}${path}`, { method, headers: { 'user-agent': ua } });

test('linkOf: only /task/<uuid> and /profile/<uuid>', () => {
  assert.deepEqual(linkOf(`/task/${ID}`), { kind: 'task', id: ID });
  assert.deepEqual(linkOf(`/profile/${ID.toUpperCase()}/`), { kind: 'profile', id: ID });
  for (const p of ['/task/', '/task/abc', `/task/${ID}/x`, `/profiles/${ID}`, '/profile/../index.html', `/wallet/${ID}`]) assert.equal(linkOf(p), null, p);
});

test('a robot gets the task preview, escaped, with the security headers kept', async () => {
  const a = assets();
  const res = await respond(req(`/task/${ID}`), { ...env, ...a }, api());
  const body = await res.text();
  assert.equal(res.status, 200);
  assert.match(body, /<title>Fix &lt;my&gt; tap · TaskDrop<\/title>/);
  assert.ok(!body.includes('<my>'));
  assert.match(body, new RegExp(`og:url" content="https://taskdrop-production.hitendureacts.workers.dev/task/${ID}"`));
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.match(res.headers.get('cache-control'), /s-maxage=300/);
  assert.equal(res.headers.get('etag'), null);
});

test('a robot gets the profile preview on taskdrop.in', async () => {
  const res = await respond(req(`/profile/${ID}`, { host: 'taskdrop.in' }), { ...env, ...assets() }, api());
  const body = await res.text();
  assert.match(body, /<title>Ravi · TaskDrop<\/title>/);
  assert.match(body, /Works in Plumbing · ★ 4.5 \(2 reviews\) · 4 jobs done · Madhapur, Hyderabad/);
  assert.match(body, new RegExp(`og:url" content="https://taskdrop.in/profile/${ID}"`));
});

test('people, other methods, bad ids and unknown hosts get the plain files, with no read', async () => {
  const cases = [
    req(`/task/${ID}`, { ua: 'Mozilla/5.0 Chrome/130' }),
    req(`/task/${ID}`, { method: 'HEAD' }),
    req('/task/not-a-uuid'),
    req(`/profile/${ID}`, { host: 'evil.example.com' }),
    req(`/profile/${ID}`, { host: 'taskdrop.in.evil.com' }),
    req(`/profile/${ID}`, { host: 'evil-staging.taskdrop.in' }),
  ];
  for (const r of cases) {
    const seen = [];
    const res = await respond(r, { ...env, ...assets() }, api({ seen }));
    assert.equal(res.headers.get('cache-control'), 'no-cache', r.url);
    if (r.method === 'GET') assert.equal(await res.text(), INDEX);
    assert.deepEqual(seen, [], r.url);
  }
});

test('unknown task or person, a failing read, or no keys: the plain files', async () => {
  for (const [path, fetchImpl, e] of [
    [`/task/${ID}`, api({ task: null }), env],
    [`/profile/${ID}`, api({ person: null }), env],
    [`/profile/${ID}`, api({ fail: true }), env],
    [`/task/${ID}`, api(), {}],
  ]) {
    const res = await respond(req(path), { ...e, ...assets() }, fetchImpl);
    assert.equal(await res.text(), INDEX, path);
    assert.equal(res.headers.get('cache-control'), 'no-cache');
  }
});

test('when the files do not answer with the app page, it is passed on as it is', async () => {
  const res = await respond(req(`/task/${ID}`), { ...env, ...assets({ status: 404 }) }, api());
  assert.equal(res.status, 404);
  const img = await respond(req(`/task/${ID}`), { ...env, ...assets({ type: 'image/png' }) }, api());
  assert.equal(img.headers.get('content-type'), 'image/png');
});

test('link previews answer on both web addresses since the swap (plan 5.10)', async () => {
  const { isOwnHost } = await import('../api/_taskOg.mjs');
  for (const h of ['taskdrop.in', 'www.taskdrop.in', 'staging.taskdrop.in']) assert.equal(isOwnHost(h), true, h);
  for (const h of ['x.taskdrop.in', 'staging.taskdrop.in.evil.com', 'evil-staging.taskdrop.in']) assert.equal(isOwnHost(h), false, h);
});
