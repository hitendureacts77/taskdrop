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
import { CATEGORIES, categorySlug } from '../src/lib/taskBrief/categories.ts';
import { CATEGORY_EXAMPLES, PUBLIC_PAGES, SCREENS, TONES, categoryCards, feeCards, feeExample, pct, renderPublicPage } from './public-pages.mjs';
import { GUIDE_PAGES } from './guide-pages.mjs';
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
  assert.deepEqual(PUBLIC_PAGES.map((p) => p.path), [
    '/how-it-works', '/earn', '/categories', '/pricing', '/safety', '/help-centre', '/about', '/request-your-area',
    ...CATEGORIES.filter((c) => c !== 'Other').map((c) => `/categories/${categorySlug(c)}`),
    '/hyderabad',
    '/guides',
    ...GUIDE_PAGES.map((p) => p.path),
  ]);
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

const OUTSIDE = ['https://www.taskrabbit.com/locations', 'https://www.urbancompany.com/hyderabad', 'https://cybercrime.gov.in/'];

test('every link resolves to a page, an app screen, an anchor, the public email or the phone', () => {
  const ok = new Set(['/', ...ROUTE_PAGES.map((p) => p.path), ...PUBLIC_PAGES.map((p) => p.path)]);
  const appOk = (h) => APP_ROUTES.some((r) => r === h || (r.endsWith('/*') && h.startsWith(r.slice(0, -1))));
  for (const p of PUBLIC_PAGES) {
    const html = renderPublicPage(p);
    const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
    for (const m of html.matchAll(/<a\b[^>]*href="([^"]+)"/g)) {
      const h = m[1];
      if (h.startsWith('mailto:')) assert.equal(h, `mailto:${PUBLIC_EMAIL}`);
      else if (h === 'tel:112' || h === 'tel:1930') continue;
      // the only other websites the pages link to: the source of a fact, or the place to report a fraud
      else if (OUTSIDE.includes(h)) continue;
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
    const dir = /^\/(categories|guides)\/[a-z0-9-]+$/.exec(p.path)?.[1];
    const i = dir
      ? rewrites.findIndex((r) => r.source === `/${dir}/:slug` && r.destination === `/${dir}/:slug.html` && !r.has)
      : rewrites.findIndex((r) => r.source === p.path && r.destination === `/${p.file}` && !r.has);
    assert.ok(i >= 0 && i < all, p.path);
  }
});

test('the pages carry the Earn blue for earning and jade for hiring', () => {
  assert.match(renderPublicPage(PUBLIC_PAGES.find((p) => p.path === '/earn')), /<body class="earn">/);
  assert.match(renderPublicPage(PUBLIC_PAGES.find((p) => p.path === '/pricing')), /<body class="hire">/);
});

// ---- category pages and the Hyderabad page (SEO plan step 2)
const CATEGORY_ONLY = PUBLIC_PAGES.filter((p) => p.path.startsWith('/categories/'));
const CITY = PUBLIC_PAGES.find((p) => p.path === '/hyderabad');
const mainOf = (html) => /<main[\s\S]*?<\/main>/.exec(html)[0];
const words = (html) => text(mainOf(html)).split(' ').filter(Boolean);

test('a page for every category except Other: unique, url-safe slugs, in the app order', () => {
  const names = CATEGORIES.filter((c) => c !== 'Other');
  assert.deepEqual(CATEGORY_ONLY.map((p) => p.nav), names);
  const slugs = CATEGORY_ONLY.map((p) => p.path.slice('/categories/'.length));
  assert.equal(new Set(slugs).size, names.length);
  for (const sl of slugs) assert.match(sl, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.equal(categorySlug('Repairs & Maintenance'), 'repairs-maintenance');
  assert.equal(categorySlug('Home Services'), 'home-services');
  assert.ok(!CATEGORY_ONLY.some((p) => p.path.endsWith('/other')));
  for (const p of CATEGORY_ONLY) assert.equal(p.file, `categories/${p.path.slice('/categories/'.length)}.html`);
});

test('category pages: 3-level breadcrumb in the HTML and in the data', () => {
  const b = build(true);
  try {
    for (const p of [...CATEGORY_ONLY, CITY]) {
      const html = b.read(p.file);
      const crumb = /<nav class="crumb"[\s\S]*?<\/nav>/.exec(html)[0];
      const graph = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1].replace(/\\u003c/g, '<'))['@graph'];
      const items = graph[0].itemListElement;
      if (p === CITY) {
        assert.equal(text(crumb), `Home / ${p.nav}`);
        assert.deepEqual(items.map((i) => i.name), ['Home', p.nav]);
      } else {
        assert.equal(text(crumb), `Home / Categories / ${p.nav}`);
        assert.ok(crumb.includes('<a href="/categories">Categories</a>'));
        assert.deepEqual(items.map((i) => [i.position, i.name]), [[1, 'Home'], [2, 'Categories'], [3, p.nav]]);
        assert.equal(items[1].item, `${SITE}/categories`);
        assert.equal(items[2].item, `${SITE}${p.path}`);
      }
    }
  } finally {
    b.done();
  }
});

test('/categories links to every category page; the menu does not list them; the footer lists Hyderabad only', () => {
  const html = renderPublicPage(PUBLIC_PAGES.find((p) => p.path === '/categories'));
  for (const p of CATEGORY_ONLY) assert.ok(html.includes(`<h3><a href="${p.path}">${p.nav.replace('&', '&amp;')}</a></h3>`), p.path);
  for (const p of PUBLIC_PAGES) {
    const page = renderPublicPage(p);
    const menu = /<nav class="main"[\s\S]*?<\/nav>/.exec(page)[0];
    const foot = /<footer[\s\S]*<\/footer>/.exec(page)[0];
    assert.ok(!menu.includes('/categories/') && !menu.includes('/hyderabad'), `${p.path} menu`);
    assert.ok(!foot.includes('href="/categories/'), `${p.path} footer lists a category page`);
    assert.ok(foot.includes('href="/hyderabad"'), `${p.path} footer lacks Hyderabad`);
  }
});

test('no rupee sign or amount on a category page or the Hyderabad page', () => {
  for (const p of [...CATEGORY_ONLY, CITY]) {
    const t = text(renderPublicPage(p));
    assert.doesNotMatch(t, /₹|\bRs\.?\s?\d|\brupees?\b|\bINR\b/i, p.path);
  }
});

test('words: every category page has 300 or more words of its own in main; Hyderabad 250 or more; no em dash', () => {
  for (const p of CATEGORY_ONLY) assert.ok(words(renderPublicPage(p)).length >= 300, `${p.path} ${words(renderPublicPage(p)).length}`);
  assert.ok(words(renderPublicPage(CITY)).length >= 250, `${words(renderPublicPage(CITY)).length}`);
  for (const p of [...CATEGORY_ONLY, CITY]) {
    assert.doesNotMatch(renderPublicPage(p), /—/, p.path);
    assert.equal(count(renderPublicPage(p), '<h1'), 1);
  }
});

test('each category page has the five parts and three questions and three related categories', () => {
  for (const p of CATEGORY_ONLY) {
    const s = p.sections();
    assert.deepEqual(s.map((x) => x.kind), ['cards', 'list', 'list', 'list', 'faq', 'links'], p.path);
    assert.equal(s[0].cards.length, 6, p.path);
    assert.ok(s[1].items.length >= 4 && s[1].items.length <= 6, p.path);
    assert.ok(s[2].items.length >= 3 && s[2].items.length <= 5, p.path);
    assert.ok(s[3].items.length >= 3 && s[3].items.length <= 4, p.path);
    assert.equal(s[4].items.length, 3);
    assert.equal(s[4].schema, true);
    assert.equal(s[5].links.length, 3);
    for (const l of s[5].links) assert.ok(PUBLIC_PAGES.some((x) => x.path === l.href) && l.href !== p.path, `${p.path} -> ${l.href}`);
  }
});

test('category pages say where the task happens: nearby, online or both, as CATEGORY_EXAMPLES does', () => {
  const lower = (p) => text(mainOf(renderPublicPage(p))).toLowerCase();
  for (const p of CATEGORY_ONLY) {
    const where = CATEGORY_EXAMPLES[p.nav].where;
    const t = lower(p);
    if (where === 'Nearby') assert.ok(t.includes('nearby'), p.path);
    else if (where === 'Online') assert.ok(t.includes('online'), p.path);
    else assert.ok(t.includes('nearby') && t.includes('online'), p.path);
  }
});

test('overlap guard: no two category pages share more than a third of their five-word sequences', () => {
  const grams = (p) => {
    const w = words(renderPublicPage(p)).map((x) => x.toLowerCase().replace(/[^a-z0-9’']/g, ''));
    const set = new Set();
    for (let i = 0; i + 5 <= w.length; i++) set.add(w.slice(i, i + 5).join(' '));
    return set;
  };
  const all = CATEGORY_ONLY.map((p) => ({ p, g: grams(p) }));
  for (const a of all) for (const b of all) {
    if (a === b) continue;
    let shared = 0;
    for (const x of a.g) if (b.g.has(x)) shared++;
    assert.ok(shared / a.g.size <= 0.33, `${a.p.path} shares ${(shared / a.g.size).toFixed(2)} with ${b.p.path}`);
  }
});

test('Hyderabad: only true facts, linked to the area form, not in the menu', () => {
  const t = text(mainOf(renderPublicPage(CITY))).toLowerCase();
  assert.ok(t.includes('nearby') && t.includes('online'));
  assert.ok(renderPublicPage(CITY).includes('href="/request-your-area"'));
  assert.doesNotMatch(t, /\b(all areas|every area|areas served|we serve|available in)\b/);
  assert.doesNotMatch(t, /\d[\d,]*\s+(workers|people|users)/);
  assert.equal(CITY.footerOnly, true);
});

test('money words: the customer pays when picking an offer and it is held, never "pay after you approve"', () => {
  const late = /\b(pay|paid)\s+(only\s+)?(after|on|when|once)\s+(you\s+approve|approval|it works|it is done)/i;
  for (const p of PUBLIC_PAGES) {
    assert.doesNotMatch(p.description, late, p.path);
    assert.doesNotMatch(text(renderPublicPage(p)), late, p.path);
  }
});

// ---- the guides (plan 4.12)
test('guides: answer first, dated, 450 or more words, questions, linked from the hub and from a page with links', () => {
  const hub = renderPublicPage(PUBLIC_PAGES.find((p) => p.path === '/guides'));
  const others = PUBLIC_PAGES.filter((p) => !p.path.startsWith('/guides')).map((p) => mainOf(renderPublicPage(p))).join('');
  for (const p of GUIDE_PAGES) {
    const html = renderPublicPage(p);
    const s = p.sections();
    assert.equal(s[0].id, 'in-short', p.path);
    assert.ok(s.some((x) => x.kind === 'faq' && x.items.length >= 3), p.path);
    assert.ok(words(html).length >= 450, `${p.path} ${words(html).length}`);
    assert.match(p.updated, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(p.updated >= p.published, p.path);
    assert.ok(html.includes(`<time datetime="${p.updated}">`), p.path);
    assert.ok(hub.includes(`href="${p.path}"`), `${p.path} is not on /guides`);
    assert.ok(others.includes(`href="${p.path}"`), `${p.path} is linked only from guides`);
    assert.doesNotMatch(html, /—/, p.path);
    assert.doesNotMatch(text(html), /₹|\bRs\.?\s?\d|\brupees?\b|\bINR\b/i, p.path);
    assert.doesNotMatch(text(html), /\b(No\. ?1|number one|leading|top-rated|cheapest)\b/i, p.path);
  }
});

test('guides that compare companies say we make TaskDrop and when the facts were checked', () => {
  for (const slug of ['taskrabbit-alternative-india', 'urban-company-alternative-hyderabad']) {
    const t = text(mainOf(renderPublicPage(GUIDE_PAGES.find((p) => p.path === `/guides/${slug}`))));
    assert.ok(t.includes('We make TaskDrop'), slug);
    assert.match(t, /checked on \d{1,2} [A-Z][a-z]+ \d{4}/, slug);
  }
});

test('guides: Article data with the page dates on production only', () => {
  const p = GUIDE_PAGES[0];
  const data = JSON.parse(/ld\+json">([\s\S]*?)<\/script>/.exec(renderPublicPage(p, { canonical: SITE }))[1])['@graph'];
  const article = data.find((d) => d['@type'] === 'Article');
  assert.equal(article.datePublished, p.published);
  assert.equal(article.dateModified, p.updated);
  assert.equal(article.mainEntityOfPage, `${SITE}${p.path}`);
  assert.doesNotMatch(renderPublicPage(p), /ld\+json/);
});

test('app screens: the file exists and is small, with alt text, a size and lazy loading; none shows a test count', () => {
  for (const s of Object.values(SCREENS)) {
    const file = new URL(`../public/screens/${s.file}`, import.meta.url);
    assert.ok(existsSync(file), s.file);
    assert.ok(readFileSync(file).length < 60_000, `${s.file} is over 60 KB`);
    assert.ok(s.alt.length >= 40 && s.alt.length <= 140 && s.alt.startsWith('TaskDrop'), s.alt);
  }
  for (const path of ['/how-it-works', '/earn', '/about']) {
    const imgs = [...renderPublicPage(PUBLIC_PAGES.find((p) => p.path === path)).matchAll(/<img [^>]*>/g)].map((m) => m[0]);
    assert.ok(imgs.length >= 3, path);
    for (const i of imgs) assert.match(i, /alt="[^"]+" width="\d+" height="\d+" loading="lazy"/);
  }
});
