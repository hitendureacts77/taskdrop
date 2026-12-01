/** Tests for the task link preview (api/_taskOg.mjs). Run: node --test scripts/task-og.test.mjs */
import assert from 'node:assert/strict';
import test from 'node:test';
import { budgetText, handle, isTaskId, previewHtml, roughPlace, taskPreview } from '../api/_taskOg.mjs';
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
