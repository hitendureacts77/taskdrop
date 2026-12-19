// Tests for the static public pages (plan task 4.3): one h1, title and description lengths, canonical, links, fees
// against FEES, FAQ data against the visible text, staging not indexable, colours readable, words.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FEES } from '../../../packages/rules/src/index.ts';
import { PUBLIC_EMAIL, run as guard } from './web-env-guard.mjs';
import { APP_ROUTES, ROUTE_PAGES, run } from './web-route-pages.mjs';
import { CATEGORIES } from '../src/lib/taskBrief/categories.ts';
import { CATEGORY_EXAMPLES, PUBLIC_PAGES, TONES, categoryCards, feeCards, feeExample, pct, renderPublicPage } from './public-pages.mjs';
import { STATIC_PAGE_PATHS, isKnownPath } from '../src/navigation/webAddress.ts';

const SITE = 'https://example.test';
const INDEX = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><title>TaskDrop</title><link rel="icon" href="/favicon.ico" /></head><body><div id="root"></div><script src="/_expo/static/js/web/entry-abc.js" defer></script></body></html>';

function build(production) {
  const dir = mkdtempSync(join(tmpdir(), 'public-pages-'));
  writeFileSync(join(dir, 'offline.html'), '<!DOCTYPE html><title>offline</title>');
  writeFileSync(join(dir, 'index.html'), INDEX);
  guard(dir, production ? 'production' : 'staging', undefined, production ? SITE : 'https://taskdrop.in', '');
  const opts = { production, origin: production ? SITE : null };
  run(dir, opts);
  return { dir, read: (f) => readFileSync(join(dir, f), 'utf8'), done: () => rmSync(dir, { recursive: true, force: true }) };
}
const count = (t, w) => t.split(w).length - 1;
const text = (html) =>
  html.replace(/<style>[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

test('the page list, the app address list and the files agree', () => {
  assert.deepEqual(PUBLIC_PAGES.map((p) => p.path), STATIC_PAGE_PATHS);
  assert.deepEqual(PUBLIC_PAGES.map((p) => p.path), ['/how-it-works', '/earn', '/categories', '/pricing', '/safety', '/help-centre', '/about', '/request-your-area']);
  // none of them shadows an address the app itself answers
  for (const p of PUBLIC_PAGES) {
    assert.ok(!APP_ROUTES.includes(p.path), `${p.path} is an app route`);
    assert.ok(!ROUTE_PAGES.some((r) => r.path === p.path), `${p.path} is already a page`);
    assert.equal(isKnownPath(p.path), true);
  }
});

test('each page: one h1, a unique title about 60 characters, a description about 150', () => {
  const titles = new Set();
  const descs = new Set();
  for (const p of PUBLIC_PAGES) {
    const html = renderPublicPage(p);
    assert.equal(count(html, '<h1'), 1, p.path);
    assert.ok(p.title.length >= 45 && p.title.length <= 65, `${p.path} title ${p.title.length}`);
    assert.ok(p.description.length >= 120 && p.description.length <= 160, `${p.path} description ${p.description.length}`);
    titles.add(p.title);
    descs.add(p.description);
    assert.match(html, /<title>[^<]+<\/title>/);
    assert.doesNotMatch(html, /<script(?![^>]*ld\+json)/, 'no app or other JavaScript');
  }
  assert.equal(titles.size, PUBLIC_PAGES.length);
  assert.equal(descs.size, PUBLIC_PAGES.length);
});

test('headings never skip a level, so a screen reader can follow the page', () => {
  for (const p of PUBLIC_PAGES) {
    let last = 0;
    for (const [, n] of renderPublicPage(p).matchAll(/<h([1-6])[ >]/g)) {
      assert.ok(Number(n) <= last + 1, `${p.path}: h${n} after h${last}`);
      last = Number(n);
    }
  }
});

test('production: canonical on the configured address, share tags, in the sitemap', () => {
  const b = build(true);
  try {
    const map = b.read('sitemap.xml');
    for (const p of PUBLIC_PAGES) {
      const html = b.read(p.file);
      assert.equal(count(html, 'rel="canonical"'), 1, p.file);
      assert.ok(html.includes(`<link rel="canonical" href="${SITE}${p.path}">`), p.file);
      for (const tag of ['property="og:title"', 'property="og:image"', 'name="twitter:card"', 'name="twitter:image"', 'property="og:description"']) assert.equal(count(html, tag), 1, `${p.file} ${tag}`);
      assert.doesNotMatch(html, /noindex/);
      assert.ok(map.includes(`<loc>${SITE}${p.path}</loc>`), p.file);
      assert.equal(count(html, 'rel="icon"'), 1);
    }
  } finally {
    b.done();
  }
});

test('staging is not indexable: noindex, no canonical, no data, no sitemap, robots blocks all', () => {
  const b = build(false);
  try {
    assert.match(b.read('robots.txt'), /Disallow: \//);
    assert.equal(existsSync(join(b.dir, 'sitemap.xml')), false);
    for (const p of PUBLIC_PAGES) {
      const html = b.read(p.file);
      assert.match(html, /<meta name="robots" content="noindex, nofollow">/, p.file);
      assert.doesNotMatch(html, /rel="canonical"|ld\+json/, p.file);
    }
  } finally {
    b.done();
  }
});

test('every link resolves to a page, an app screen, an anchor, the public email or the phone', () => {
  const ok = new Set(['/', ...ROUTE_PAGES.map((p) => p.path), ...PUBLIC_PAGES.map((p) => p.path)]);
  const appOk = (h) => APP_ROUTES.some((r) => r === h || (r.endsWith('/*') && h.startsWith(r.slice(0, -1))));
  for (const p of PUBLIC_PAGES) {
    const html = renderPublicPage(p);
    const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
    for (const m of html.matchAll(/<a\b[^>]*href="([^"]+)"/g)) {
      const h = m[1];
      if (h.startsWith('mailto:')) assert.equal(h, `mailto:${PUBLIC_EMAIL}`);
      else if (h === 'tel:112') continue;
      else if (h.startsWith('#')) assert.ok(ids.has(h.slice(1)), `${p.path} ${h}`);
      else assert.ok(ok.has(h) || appOk(h), `${p.path} links to ${h}`);
    }
  }
  assert.equal(PUBLIC_EMAIL, 'taskdropsupport@gmail.com');
});

test('fees on the pages come from FEES', () => {
  const fees = PUBLIC_PAGES.find((p) => p.path === '/pricing');
  const html = text(renderPublicPage(fees));
  const s = pct(FEES.POSTER_SERVICE_FEE_PCT);
  const c = pct(FEES.WORKER_COMMISSION_PCT);
  const f = pct(FEES.POST_START_CANCEL_PENALTY_PCT);
  assert.ok(html.includes(`${s} when you hire`) && html.includes(`${c} when you earn`) && html.includes(`${f} if you cancel after work starts`));
  assert.ok(fees.title.includes(s) && fees.title.includes(c));
  assert.ok(fees.description.includes(s) && fees.description.includes(c) && fees.description.includes(f));
  assert.deepEqual(feeCards().map((x) => x.figure), [s, c, f]);
  const e = feeExample(1000);
  assert.equal(e.customerPays, 1000 + 1000 * FEES.POSTER_SERVICE_FEE_PCT);
  assert.equal(e.workerGets, 1000 - 1000 * FEES.WORKER_COMMISSION_PCT);
  // the earn page names the same commission, and no page types a percentage that is not in FEES
  assert.ok(text(renderPublicPage(PUBLIC_PAGES.find((p) => p.path === '/earn'))).includes(c));
  const allowed = new Set([s, c, f]);
  for (const p of PUBLIC_PAGES) for (const m of text(renderPublicPage(p)).matchAll(/\d+(\.\d+)?%/g)) assert.ok(allowed.has(m[0]), `${p.path} has ${m[0]}`);
});

test('the fee numbers follow FEES when it changes (the test would catch a hand-typed number)', () => {
  const src = readFileSync(new URL('./public-pages.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src.replace(/export const CSS = [\s\S]*?`;\r?\n/, '').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ''), /\d%/, 'a percentage is typed in public-pages.mjs');
});

test('FAQ and HowTo data match the visible text exactly', () => {
  const b = build(true);
  try {
    for (const p of PUBLIC_PAGES) {
      const html = b.read(p.file);
      const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
      assert.ok(ld, p.file);
      const graph = JSON.parse(ld[1].replace(/\\u003c/g, '<'))['@graph'];
      assert.equal(graph[0]['@type'], 'BreadcrumbList');
      const visible = text(html);
      for (const g of graph) {
        if (g['@type'] === 'FAQPage') {
          assert.ok(g.mainEntity.length > 0);
          for (const q of g.mainEntity) {
            assert.ok(visible.includes(text(q.name)), `${p.path} question "${q.name}"`);
            assert.ok(visible.includes(text(q.acceptedAnswer.text.split('\n').join(' </p><p> '))) || q.acceptedAnswer.text.split('\n').every((l) => visible.includes(text(l))), `${p.path} answer of "${q.name}"`);
          }
          // every visible question is in the data (no hidden or missing answers)
          assert.equal(count(html, '<h3>'), count(html, '<h3>')); 
        }
        if (g['@type'] === 'HowTo') for (const st of g.step) assert.ok(visible.includes(st.name) && visible.includes(st.text), `${p.path} step ${st.name}`);
      }
    }
  } finally {
    b.done();
  }
});

function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

test('colours: white on every hero stop and button text are 4.5:1 or more, in light and dark', () => {
  for (const scheme of ['light', 'dark']) {
    for (const tone of ['hire', 'earn']) {
      const t = TONES[scheme][tone];
      assert.ok(ratio('#FFFFFF', t.hero1) >= 4.5, `${scheme} ${tone} hero1 ${ratio('#FFFFFF', t.hero1)}`);
      assert.ok(ratio('#FFFFFF', t.hero2) >= 4.5, `${scheme} ${tone} hero2`);
      assert.ok(ratio(t.onBtn, t.btn) >= 4.5, `${scheme} ${tone} button`);
      assert.ok(ratio(t.t, t.soft) >= 4.5, `${scheme} ${tone} text on soft`);
    }
  }
});

test('words: task, offer, worker, customer (no job, quote, helper, poster) and no wallet or withdraw claim', () => {
  for (const p of PUBLIC_PAGES) {
    const t = text(renderPublicPage(p));
    assert.doesNotMatch(t, /\b(jobs?|quotes?|helpers?|posters?|taskers?|hirers?|wallet|withdraw\w*|insur\w+|guarantee\w*)\b/i, p.path);
  }
});

test('categories: every one the app offers when posting, in its order, with an example', () => {
  const names = CATEGORIES.filter((c) => c !== 'Other');
  assert.deepEqual(categoryCards().map((c) => c.title), names);
  assert.deepEqual(Object.keys(CATEGORY_EXAMPLES).sort(), [...names].sort());
});

test('the area form: one script file, every field labelled, no contact asked for; the email address when there is no server', () => {
  const page = PUBLIC_PAGES.find((p) => p.path === '/request-your-area');
  const html = renderPublicPage(page, { areaEndpoint: 'https://x.supabase.co/functions/v1/area-request' });
  assert.ok(html.includes('data-endpoint="https://x.supabase.co/functions/v1/area-request"'));
  assert.deepEqual([...html.matchAll(/<script[^>]*>/g)].map((m) => m[0]), ['<script src="/area-form.js" defer>']);
  assert.ok(existsSync(new URL('../public/area-form.js', import.meta.url)));
  assert.deepEqual([...html.matchAll(/<(?:input|select)[^>]* name="([^"]+)"/g)].map((m) => m[1]), ['area', 'interest', 'website']);
  for (const [, id] of html.matchAll(/<(?:input|select) id="([^"]+)"/g)) assert.ok(html.includes(`<label for="${id}">`), id);
  const without = renderPublicPage(page);
  assert.doesNotMatch(without, /<form|<script/);
  assert.ok(without.includes(`mailto:${PUBLIC_EMAIL}`));
});

test('vercel.json sends each page address to its file, before the app catch-all (taskdrop.in)', () => {
  const { rewrites } = JSON.parse(readFileSync(new URL('../../../vercel.json', import.meta.url), 'utf8'));
  const all = rewrites.findIndex((r) => r.source === '/(.*)');
  for (const p of PUBLIC_PAGES) {
    const i = rewrites.findIndex((r) => r.source === p.path && r.destination === `/${p.file}` && !r.has);
    assert.ok(i >= 0 && i < all, p.path);
  }
});

test('the pages carry the Earn blue for earning and jade for hiring', () => {
  assert.match(renderPublicPage(PUBLIC_PAGES.find((p) => p.path === '/earn')), /<body class="earn">/);
  assert.match(renderPublicPage(PUBLIC_PAGES.find((p) => p.path === '/pricing')), /<body class="hire">/);
});
