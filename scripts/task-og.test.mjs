/** Tests for the task and profile link previews (api/_taskOg.mjs). Run: node --test scripts/task-og.test.mjs */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { budgetText, handle, isTaskId, LINK_BOTS, previewHtml, profileHtml, profilePreview, roughPlace, taskPreview } from '../api/_taskOg.mjs';
import { roughPlace as appRough } from '../apps/mobile/src/lib/place.ts';

const ID = '84d6a2b0-fb2e-483d-9911-0123456789ab';
const INDEX = '<!doctype html><html><head><title>TaskDrop</title><meta name="description" content="x"><!--td-head--><meta property="og:title" content="TaskDrop"><!--/td-head--></head><body><noscript>old</noscript><div id="root"></div></body></html>';

test('roughPlace agrees with the app copy; budgetText formats rupees', () => {
  for (const l of [null, 'Remote', 'Flat 402, Sai Residency, Madhapur, Hyderabad', 'Madhapur, Hyderabad, Telangana, India', '500081']) assert.equal(roughPlace(l), appRough(l));
  assert.deepEqual([0, -5, null, 150000].map(budgetText), [null, null, null, '₹1,500']);
});

test('preview words: title, budget and rough area', () => {
  assert.deepEqual(taskPreview({ title: ' Fix  my tap ', benchmark_minor: 150000, loc_label: 'Flat 4, Madhapur, Hyderabad' }), {
    title: 'Fix my tap',
    description: 'Budget ₹1,500 · Madhapur, Hyderabad. Send an offer on TaskDrop.',
  });
  assert.equal(taskPreview({ title: 'Logo', benchmark_minor: 0, loc_label: null }).description, 'Send an offer on TaskDrop.');
  assert.equal(taskPreview({ title: 'Logo', benchmark_minor: 50000 }).description, 'Budget ₹500. Send an offer on TaskDrop.');
  assert.equal(taskPreview({ title: 'x'.repeat(200) }).title.length, 90);
  assert.equal(taskPreview(null), null);
  assert.equal(taskPreview({ title: '  ' }), null);
});

test('everything is escaped, and the original text never reaches the head raw', () => {
  const html = previewHtml(INDEX, { title: '"><script>alert(1)</script> & co', benchmark_minor: 100 }, ID, 'https://taskdrop.in');
  assert.ok(!html.includes('<script>alert'));
  assert.match(html, /<meta property="og:title" content="&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; co · TaskDrop">/);
  assert.match(html, new RegExp(`<meta property="og:url" content="https://taskdrop.in/task/${ID}">`));
  assert.match(html, /name="twitter:card"/);
  assert.match(html, /og:image" content="https:\/\/taskdrop.in\/og.jpg"/);
  assert.ok(!html.includes('content="TaskDrop"><!--/td-head-->'));
});

test('unknown task or bad id leaves the page unchanged', () => {
  assert.equal(previewHtml(INDEX, null, ID, 'https://taskdrop.in'), INDEX);
  assert.equal(previewHtml(INDEX, { title: 'A' }, 'nope', 'https://taskdrop.in'), INDEX);
  assert.ok(isTaskId(ID) && !isTaskId('../x'));
});

function fakeFetch({ task, taskStatus = 200, indexStatus = 200 }) {
  return async (url) => {
    if (String(url).endsWith('/index.html')) return new Response(INDEX, { status: indexStatus });
    return new Response(JSON.stringify({ ok: true, data: task }), { status: taskStatus });
  };
}
const env = { EXPO_PUBLIC_SUPABASE_URL: 'https://x.supabase.co', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon' };

test('handle: task found -> preview; not found, failing read or no keys -> plain page', async () => {
  const ok = await handle({ id: ID, host: 'taskdrop.in' }, env, fakeFetch({ task: { title: 'Fix tap', benchmark_minor: 20000, loc_label: 'Madhapur' } }));
  assert.equal(ok.status, 200);
  assert.match(ok.body, /Fix tap · TaskDrop/);
  assert.match(ok.headers['cache-control'], /s-maxage=300/);
  for (const f of [fakeFetch({ task: null }), fakeFetch({ task: {}, taskStatus: 500 })]) assert.equal((await handle({ id: ID, host: 'taskdrop.in' }, env, f)).body, INDEX);
  assert.equal((await handle({ id: ID, host: 'taskdrop.in' }, {}, fakeFetch({ task: { title: 'A' } }))).body, INDEX);
  assert.equal((await handle({ id: ID, host: 'taskdrop.in' }, env, async (u) => { if (String(u).endsWith('index.html')) return new Response(INDEX); throw new Error('down'); })).body, INDEX);
});

test('handle: bad host is refused; missing index.html is a short-lived 502', async () => {
  assert.equal((await handle({ id: ID, host: 'evil.com/x' }, env, fakeFetch({ task: null }))).status, 404);
  assert.equal((await handle({ id: ID, host: 'evil.com' }, env, fakeFetch({ task: null }))).status, 404);
  assert.equal((await handle({ id: ID, host: 'taskdrop.in.evil.com' }, env, fakeFetch({ task: null }))).status, 404);
  const r = await handle({ id: ID, host: 'taskdrop.in' }, env, fakeFetch({ task: null, indexStatus: 404 }));
  assert.equal(r.status, 502);
});

// ---- profile links (/profile/<id>) ----

const PERSON = {
  id: ID,
  display_name: ' Ravi  Kumar ',
  username: 'ravi_k',
  skills: ['Plumbing', 'Electrical', 'Painting', 'Carpentry'],
  loc_label: 'Flat 4, Madhapur, Hyderabad',
  worker_rating_avg: 4.84,
  worker_rating_count: 12,
  poster_rating_avg: null,
  poster_rating_count: 0,
  worker_onboarded_at: '2026-11-01T00:00:00Z',
  // What a guest card never carries; if it ever did, the preview must still not use it.
  phone: '+919999999999',
  email: 'x@example.com',
  bio: 'Call me on 99999 99999',
  loc_lat: 17.44,
  loc_lng: 78.39,
};

test('profile words: name, skills, rating, jobs done, rough area; never phone, email, bio or exact place', () => {
  const p = profilePreview(PERSON, { jobsDone: 15 });
  assert.equal(p.title, 'Ravi Kumar');
  assert.equal(p.description, 'Works in Plumbing, Electrical, Painting and more · ★ 4.8 (12 reviews) · 15 jobs done · Madhapur, Hyderabad. Hire them on TaskDrop.');
  for (const bad of ['9999', 'example.com', 'Call me', 'Flat 4', '17.44', '78.39']) assert.ok(!p.description.includes(bad), bad);
  // A poster only: their poster rating, no skills, no "hire".
  assert.equal(profilePreview({ display_name: 'Asha', poster_rating_avg: 5, poster_rating_count: 1 }).description, '★ 5.0 (1 review). On TaskDrop.');
  assert.equal(profilePreview({ display_name: '', username: 'asha_1' }).title, '@asha_1');
  assert.equal(profilePreview({ display_name: '', username: '<b>' }), null);
  assert.equal(profilePreview(null), null);
  assert.equal(profilePreview({ display_name: 'x'.repeat(200) }).title.length, 60);
  assert.equal(profilePreview({ display_name: 'A', skills: ['Tutor'] }, null).description, 'Works in Tutor. Hire them on TaskDrop.');
});

test('profile page: escaped, profile og:url, noindex; unknown person or bad id leaves the page unchanged', () => {
  const html = profileHtml(INDEX, { display_name: '"><img src=x onerror=alert(1)>', skills: ['<script>'] }, null, ID, 'https://taskdrop.in');
  assert.ok(!html.includes('<img src=x') && !html.includes('<script>'));
  assert.match(html, /<meta property="og:title" content="&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt; · TaskDrop">/);
  assert.match(html, new RegExp(`<meta property="og:url" content="https://taskdrop.in/profile/${ID}">`));
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.equal(profileHtml(INDEX, null, null, ID, 'https://taskdrop.in'), INDEX);
  assert.equal(profileHtml(INDEX, PERSON, null, '../etc', 'https://taskdrop.in'), INDEX);
});

function profileFetch({ person = PERSON, stats = { jobsDone: 3 }, profileStatus = 200, statsThrows = false, seen = [] } = {}) {
  return async (url, init) => {
    seen.push(String(url));
    if (String(url).endsWith('/index.html')) return new Response(INDEX);
    if (String(url).endsWith('/reviews/publicProfileStats')) {
      if (statsThrows) throw new Error('down');
      return new Response(JSON.stringify({ ok: true, data: stats }));
    }
    assert.ok(String(url).endsWith('/profile/getProfile'));
    assert.deepEqual(JSON.parse(init.body), { op: 'getProfile', args: { userId: ID } });
    return new Response(JSON.stringify({ ok: true, data: person }), { status: profileStatus });
  };
}

test('handle profile: found -> preview; unknown, failing read, bad id or bad host -> plain page or refusal', async () => {
  const ok = await handle({ kind: 'profile', id: ID, host: 'taskdrop.in' }, env, profileFetch());
  assert.equal(ok.status, 200);
  assert.match(ok.body, /<title>Ravi Kumar · TaskDrop<\/title>/);
  assert.match(ok.body, /3 jobs done/);
  assert.match(ok.headers['cache-control'], /s-maxage=300/);
  // The numbers failing still gives the card, without jobs done.
  const noStats = await handle({ kind: 'profile', id: ID, host: 'taskdrop.in' }, env, profileFetch({ statsThrows: true }));
  assert.match(noStats.body, /Ravi Kumar · TaskDrop/);
  assert.doesNotMatch(noStats.body, /jobs? done/);
  for (const f of [profileFetch({ person: null }), profileFetch({ profileStatus: 500 })]) {
    const r = await handle({ kind: 'profile', id: ID, host: 'taskdrop.in' }, env, f);
    assert.equal(r.body, INDEX);
    assert.match(r.headers['cache-control'], /s-maxage=60/);
  }
  const seen = [];
  assert.equal((await handle({ kind: 'profile', id: 'not-a-uuid', host: 'taskdrop.in' }, env, profileFetch({ seen }))).body, INDEX);
  assert.ok(!seen.some((u) => u.includes('supabase')), 'a bad id is never read');
  assert.equal((await handle({ kind: 'nope', id: ID, host: 'taskdrop.in' }, env, profileFetch())).body, INDEX);
  assert.equal((await handle({ kind: 'profile', id: ID, host: 'evil.com' }, env, profileFetch())).status, 404);
});

test('vercel.json sends exactly the link-preview robots to both preview routes', () => {
  const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const routes = Object.fromEntries(vercel.rewrites.filter((r) => r.has).map((r) => [r.source, r]));
  assert.equal(routes['/task/:id'].destination, '/api/task-og?id=:id');
  assert.equal(routes['/profile/:id'].destination, '/api/profile-og?id=:id');
  for (const r of Object.values(routes)) assert.equal(r.has[0].value, `.*${LINK_BOTS.source}.*`);
  assert.ok(LINK_BOTS.test('WhatsApp/2.23') && !LINK_BOTS.test('Mozilla/5.0 Chrome/130'));
  assert.ok(LINK_BOTS.test('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'));
});

test('R17: a very long User-Agent is checked at once', () => {
  const started = performance.now();
  assert.equal(LINK_BOTS.test('W'.repeat(1_000_000)), false);
  assert.ok(performance.now() - started < 500);
});

test('a "$" pattern in a name or title stays as typed (function replacements in pageHtml)', () => {
  const html = profileHtml(INDEX, { display_name: "Ravi $' $& $`" }, null, ID, 'https://taskdrop.in');
  assert.match(html, /<title>Ravi \$' \$&amp; \$` · TaskDrop<\/title>/);
  assert.equal((html.match(/<\/html>/g) ?? []).length, 1);
});
