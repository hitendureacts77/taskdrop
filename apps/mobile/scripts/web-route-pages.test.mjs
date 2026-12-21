// Tests for the per-address pages of the website (plan 3.6, T13 points 5, 6 and 8).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { APP_ROUTES, indexingScript, NOT_FOUND_PAGE, noscriptBlock, ownershipCode, pageHtml, siteData, preloadList, ROUTE_PAGES, run, SHARE_IMAGE, withFirstFrame, withPreloads } from './web-route-pages.mjs';
import { PUBLIC_PAGES } from './public-pages.mjs';
import { namedOrigin, run as guard } from './web-env-guard.mjs';
import { APP_ROUTE_PATTERNS, isKnownPath, KNOWN_PATHS, NOT_FOUND_TITLE, SITE_TITLE, titleForScreen } from '../src/navigation/webAddress.ts';

const INDEX = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><title>TaskDrop</title><meta name="description" content="Ask for anything."><meta name="robots" content="noindex, nofollow"></head><body><div id="root"></div><script src="/_expo/static/js/web/entry-abc.js" defer></script></body></html>';

/** public/offline.html, as expo export copies it into dist. */
const OFFLINE = '<!DOCTYPE html><title>You are offline</title>';

test('the app screen addresses served on Cloudflare match the app, and the app answers each one', () => {
  assert.deepEqual([...APP_ROUTES].sort(), [...APP_ROUTE_PATTERNS].sort());
  for (const p of APP_ROUTES) assert.equal(isKnownPath(p.replace('*', '0b7c1f3e-2d4a-4c8b-9e6f-1a2b3c4d5e6f')), true, p);
});

test('the pages cover exactly the addresses the app knows', () => {
  assert.deepEqual([...ROUTE_PAGES, ...PUBLIC_PAGES].map((p) => p.path).sort(), [...KNOWN_PATHS].sort());
});

test('each page title matches the tab title the app sets once it loads', () => {
  for (const p of ROUTE_PAGES) {
    const screen = p.path.slice(1);
    const expected = p.path === '/' ? SITE_TITLE : p.path === '/get' ? 'Get TaskDrop for Android' : titleForScreen(screen);
    assert.equal(p.title, expected, p.path);
  }
  assert.equal(NOT_FOUND_PAGE.title, NOT_FOUND_TITLE);
});

test('titles and descriptions are their own, and short enough for search results', () => {
  const all = [...ROUTE_PAGES, NOT_FOUND_PAGE];
  assert.equal(new Set(all.map((p) => p.title)).size, all.length);
  assert.equal(new Set(all.map((p) => p.description)).size, all.length);
  for (const p of all) {
    assert.ok(p.title.length <= 65, `${p.file} title is ${p.title.length} characters`);
    assert.ok(p.description.length >= 70 && p.description.length <= 160, `${p.file} description is ${p.description.length} characters`);
    assert.doesNotMatch(p.title, /^TaskDrop$/);
  }
});

test('pageHtml swaps the title and description and keeps everything else', () => {
  const out = pageHtml(INDEX, { title: 'Terms of Service · TaskDrop', description: 'Rules & "quotes" <here>' });
  assert.match(out, /<title>Terms of Service · TaskDrop<\/title>/);
  assert.match(out, /<meta name="description" content="Rules &amp; &quot;quotes&quot; &lt;here&gt;">/);
  assert.equal((out.match(/<title>/g) ?? []).length, 1);
  assert.equal((out.match(/name="description"/g) ?? []).length, 1);
  assert.match(out, /noindex, nofollow/); // the staging tag from web-env-guard stays
  assert.match(out, /entry-abc\.js/);
});

test('pageHtml adds a title and description when the page has none', () => {
  const out = pageHtml('<html><head></head><body></body></html>', { title: 'A', description: 'B' });
  assert.match(out, /<title>A<\/title><meta name="description" content="B"><\/head>/);
  assert.throws(() => pageHtml('<html></html>', { title: 'A', description: 'B' }), /no <\/head>/);
});

test('the 404 page is always noindex, with one robots tag', () => {
  const out = pageHtml(INDEX, NOT_FOUND_PAGE, { noindex: true });
  assert.equal((out.match(/name="robots"/g) ?? []).length, 1);
  assert.match(out, /<meta name="robots" content="noindex">/);
  assert.match(out, /<title>Page not found · TaskDrop<\/title>/);
});

test('run writes every page next to index.html', () => {
  const dir = mkdtempSync(join(tmpdir(), 'route-pages-'));
  try {
    writeFileSync(join(dir, 'index.html'), INDEX);
    writeFileSync(join(dir, 'offline.html'), OFFLINE);
    const files = run(dir, { production: false, origin: null });
    assert.deepEqual(files.sort(), ['404.html', 'about.html', 'categories.html', 'contact-us.html', 'copyright.html', 'earn.html', 'get.html', 'help-centre.html', 'how-it-works.html', 'ideas.html', 'index.html', 'pricing.html', 'privacy.html', 'refunds.html', 'request-your-area.html', 'safety.html', 'shipping.html', 'support.html', 'sw.js', 'terms.html']);
    assert.match(readFileSync(join(dir, 'index.html'), 'utf8'), new RegExp(`<title>${SITE_TITLE}</title>`));
    assert.match(readFileSync(join(dir, 'privacy.html'), 'utf8'), /<title>Privacy Policy · TaskDrop<\/title>/);
    // Running twice (the build re-run) changes nothing.
    run(dir, { production: false, origin: null });
    assert.equal((readFileSync(join(dir, '404.html'), 'utf8').match(/name="robots"/g) ?? []).length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('J1: every page paints the logo and tagline inside #root before the script runs, once', () => {
  const once = withFirstFrame(INDEX);
  assert.match(once, /<div id="root"><div id="td-first-frame"[\s\S]*taskdrop<span>\.<\/span>[\s\S]*<\/div><\/div>/);
  assert.match(once, /prefers-color-scheme:light/);
  assert.equal(withFirstFrame(once), once);
  assert.doesNotMatch(once, /<script>/, 'no inline script');
  assert.throws(() => withFirstFrame('<html><head></head><body></body></html>'), /first frame/);
  const dir = mkdtempSync(join(tmpdir(), 'route-pages-'));
  try {
    writeFileSync(join(dir, 'index.html'), INDEX);
    writeFileSync(join(dir, 'offline.html'), OFFLINE);
    run(dir);
    run(dir);
    for (const f of ['index.html', 'terms.html', '404.html']) {
      assert.equal((readFileSync(join(dir, f), 'utf8').match(/id="td-first-frame"/g) ?? []).length, 1, f);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const SITE = 'https://example.test';

/** A built dist folder after both scripts, as `web:export` runs them. */
function build(production, origin, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'route-pages-'));
  writeFileSync(join(dir, 'offline.html'), OFFLINE);
  writeFileSync(join(dir, 'index.html'), INDEX.replace(/<meta name="robots"[^>]*>/, '').replace('<body>', '<body><noscript> You need to enable JavaScript to run this app. </noscript>'));
  guard(dir, production ? 'production' : 'staging', undefined, origin ?? 'https://taskdrop.in', '');
  const options = { production, origin, googleVerification: '', bingVerification: '', ...extra };
  run(dir, options);
  run(dir, options); // a re-run must not double anything
  return { dir, read: (f) => readFileSync(join(dir, f), 'utf8'), done: () => rmSync(dir, { recursive: true, force: true }) };
}
const count = (text, what) => text.split(what).length - 1;

test('every page carries its own share tags, the icons and a few words without JavaScript', () => {
  const b = build(false, null);
  try {
    for (const p of ROUTE_PAGES) {
      const html = b.read(p.file);
      for (const tag of ['property="og:title"', 'property="og:description"', 'property="og:image"', 'name="twitter:card"', 'rel="manifest"', 'rel="apple-touch-icon"', 'name="theme-color"']) {
        assert.equal(count(html, tag), 1, `${p.file} ${tag}`);
      }
      assert.ok(html.includes(`content="https://taskdrop.in/${SHARE_IMAGE.file}"`), p.file);
      assert.equal(count(html, '<noscript>'), 1);
      assert.match(html, /<noscript><h1>[^<]+<\/h1>/);
    }
    // Home also answers /task/... and /profile/..., so it names no address of its own.
    assert.doesNotMatch(b.read('index.html'), /og:url/);
    assert.match(b.read('terms.html'), /property="og:url" content="https:\/\/taskdrop\.in\/terms"/);
  } finally {
    b.done();
  }
});

test('the files the tags point at are in public/, which the export copies', () => {
  for (const f of [SHARE_IMAGE.file, 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest']) {
    assert.ok(existsSync(new URL(`../public/${f}`, import.meta.url)), f);
  }
});

test('staging stays hidden: blocked in robots.txt, noindex, no sitemap, no canonical', () => {
  const b = build(false, 'https://taskdrop.in');
  try {
    assert.match(b.read('robots.txt'), /Disallow: \//);
    assert.match(b.read('index.html'), /noindex, nofollow/);
    assert.equal(existsSync(join(b.dir, 'sitemap.xml')), false);
    for (const p of ROUTE_PAGES) assert.doesNotMatch(b.read(p.file), /canonical|ld\+json|Sitemap/, p.file);
  } finally {
    b.done();
  }
});

test('production: robots.txt, a sitemap of the public pages, canonical links and no noindex', () => {
  const b = build(true, SITE);
  try {
    assert.equal(b.read('robots.txt'), `# TaskDrop\nUser-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
    const map = b.read('sitemap.xml');
    assert.deepEqual([...map.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]), [...ROUTE_PAGES, ...PUBLIC_PAGES].map((p) => `${SITE}${p.path}`));
    assert.doesNotMatch(b.read('index.html'), /<meta name="robots"/);
    assert.match(b.read('terms.html'), new RegExp(`<link rel="canonical" href="${SITE}/terms">`));
    assert.equal(count(b.read('index.html'), 'application/ld+json'), 1);
    assert.doesNotMatch(b.read('terms.html'), /ld\+json/);
    assert.match(b.read('404.html'), /<meta name="robots" content="noindex">/);
    assert.doesNotMatch(b.read('404.html'), /canonical|og:url/);
  } finally {
    b.done();
  }
});

test('a production build that was not told its address guesses none', () => {
  assert.equal(namedOrigin(''), null);
  assert.equal(namedOrigin('http://example.test'), null);
  assert.equal(namedOrigin(`${SITE}/`), SITE);
  const b = build(true, null);
  try {
    assert.equal(existsSync(join(b.dir, 'sitemap.xml')), false);
    assert.doesNotMatch(b.read('robots.txt'), /Sitemap/);
    assert.doesNotMatch(b.read('terms.html'), /canonical/);
  } finally {
    b.done();
  }
});

test('index.html script: "/" is canonical, an app screen is noindex', () => {
  const at = (pathname, search = '') => {
    const added = [];
    const [, home, body] = /^<script data-home="([^"]*)">(.*)<\/script>$/.exec(indexingScript(SITE));
    const document = { currentScript: { getAttribute: () => home }, createElement: (tag) => ({ tag }), head: { appendChild: (e) => added.push(e) } };
    new Function('location', 'document', body)({ pathname, search }, document);
    return added;
  };
  assert.deepEqual(at('/'), [{ tag: 'link', rel: 'canonical', href: `${SITE}/` }]);
  assert.deepEqual(at('/', '?page=privacy'), []);
  for (const p of ['/wallet', '/task/abc', '/profile/abc']) assert.deepEqual(at(p), [{ tag: 'meta', name: 'robots', content: 'noindex' }], p);
});

test('review D16: the page preloads its script and the two main font weights, once', () => {
  const dist = mkdtempSync(join(tmpdir(), 'td-preload-'));
  try {
    const hash = 'a'.repeat(32);
    const fonts = join(dist, 'assets', 'fonts');
    mkdirSync(fonts, { recursive: true });
    for (const name of ['PlusJakartaSans_400Regular', 'PlusJakartaSans_500Medium', 'PlusJakartaSans_700Bold']) writeFileSync(join(fonts, `${name}.${hash}.ttf`), '');
    const index = '<html><head></head><body><div id="root"></div><script src="/_expo/static/js/web/entry-abc.js" defer></script></body></html>';
    const list = preloadList(dist, index);
    assert.deepEqual(list.map((p) => p.href), [
      '/_expo/static/js/web/entry-abc.js',
      `/assets/fonts/PlusJakartaSans_400Regular.${hash}.ttf`,
      `/assets/fonts/PlusJakartaSans_700Bold.${hash}.ttf`,
    ]);
    const html = withPreloads(index, list);
    assert.equal(html.match(/rel="preload"/g).length, 3);
    assert.match(html, /as="font" type="font\/ttf" crossorigin>/);
    assert.equal(withPreloads(html, list), html);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

test('D15: run writes a service worker named after the build; a new build gets a new one, the same build the same', () => {
  const dir = mkdtempSync(join(tmpdir(), 'route-pages-'));
  try {
    writeFileSync(join(dir, 'index.html'), INDEX);
    writeFileSync(join(dir, 'offline.html'), OFFLINE);
    run(dir, { production: false, origin: null });
    const first = readFileSync(join(dir, 'sw.js'), 'utf8');
    assert.match(first, /const VERSION = "[0-9a-f]{16}";/);
    writeFileSync(join(dir, 'index.html'), INDEX);
    run(dir, { production: false, origin: null });
    assert.equal(readFileSync(join(dir, 'sw.js'), 'utf8'), first, 'the same build, the same worker');
    writeFileSync(join(dir, 'index.html'), INDEX.replace('entry-abc.js', 'entry-def.js'));
    run(dir, { production: false, origin: null });
    assert.notEqual(readFileSync(join(dir, 'sw.js'), 'utf8'), first, 'a new deploy replaces the worker');
    rmSync(join(dir, 'offline.html'));
    assert.throws(() => run(dir, { production: false, origin: null }), /offline.html not found/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const GCODE = 'abcDEF123_-xyz789';
const BCODE = 'BING0123456789ABCDEF';

test('ownership codes: production Home only, from a code or a pasted tag, bad values ignored without printing them', () => {
  const warn = console.warn;
  const warnings = [];
  console.warn = (m) => warnings.push(String(m));
  try {
    const b = build(true, SITE, { googleVerification: ` ${GCODE} `, bingVerification: `<meta name="msvalidate.01" content="${BCODE}" />` });
    try {
      const home = b.read('index.html');
      assert.equal(count(home, `<meta name="google-site-verification" content="${GCODE}">`), 1);
      assert.equal(count(home, `<meta name="msvalidate.01" content="${BCODE}">`), 1);
      assert.ok(home.indexOf('google-site-verification') > home.indexOf('<!--td-head-->') && home.indexOf('msvalidate.01') < home.indexOf('<!--/td-head-->'));
      for (const f of ['terms.html', '404.html', 'get.html']) assert.doesNotMatch(b.read(f), /google-site-verification|msvalidate/);
    } finally {
      b.done();
    }
    const bad = build(true, SITE, { googleVerification: 'short', bingVerification: '"><script>alert(1)</script>' });
    try {
      assert.doesNotMatch(bad.read('index.html'), /google-site-verification|msvalidate/);
    } finally {
      bad.done();
    }
    assert.ok(warnings.length >= 2 && warnings.every((w) => w.startsWith('::warning::') && !w.includes('short') && !w.includes('script')));
    const none = build(true, SITE);
    try {
      assert.doesNotMatch(none.read('index.html'), /google-site-verification|msvalidate/);
    } finally {
      none.done();
    }
    const staging = build(false, SITE, { googleVerification: GCODE, bingVerification: BCODE });
    try {
      for (const f of ['index.html', 'terms.html']) assert.doesNotMatch(staging.read(f), /google-site-verification|msvalidate/);
    } finally {
      staging.done();
    }
  } finally {
    console.warn = warn;
  }
  assert.equal(ownershipCode(undefined, 'X'), null);
  assert.equal(ownershipCode('  ', 'X'), null);
});

test('organisation data: description, email, area and language; no address, phone, ratings or search box', () => {
  const g = siteData(SITE)['@graph'];
  const org = g.find((n) => n['@type'] === 'Organization');
  const site = g.find((n) => n['@type'] === 'WebSite');
  assert.ok(org.description.length > 10);
  assert.equal(org.email, 'taskdropsupport@gmail.com');
  assert.deepEqual(org.areaServed, { '@type': 'Country', name: 'India' });
  assert.equal(site.alternateName, 'taskdrop');
  assert.equal(site.inLanguage, 'en-IN');
  assert.doesNotMatch(JSON.stringify(g), /address|telephone|aggregateRating|sameAs|SearchAction/);
});

test('Home says Workers send offers, in 70 to 160 characters', () => {
  const home = ROUTE_PAGES.find((p) => p.path === '/');
  assert.match(home.description, /Workers send offers/);
  assert.ok(home.description.length >= 70 && home.description.length <= 160);
});

test('the no-JavaScript words link the current pages and every listed public page', () => {
  const block = noscriptBlock(ROUTE_PAGES[0]);
  for (const href of ['/', '/terms', '/privacy', '/refunds', '/shipping', '/contact-us', '/support', '/ideas']) assert.ok(block.includes(`<a href="${href}">`), href);
  for (const p of PUBLIC_PAGES.filter((x) => x.listed !== false && x.nav)) assert.ok(block.includes(`<a href="${p.path}">${p.nav}</a>`), p.path);
  for (const p of PUBLIC_PAGES.filter((x) => x.listed === false)) assert.ok(!block.includes(`<a href="${p.path}">`), p.path);
});

test('run creates the folder of a page that lives in a sub-folder', () => {
  // write() is internal: a nested file name only works because run makes the parent folder; check the sitemap still lists every page.
  const b = build(true, SITE);
  try {
    const map = b.read('sitemap.xml');
    for (const p of [...ROUTE_PAGES, ...PUBLIC_PAGES]) assert.ok(map.includes(`<loc>${SITE}${p.path}</loc>`), p.path);
    for (const p of PUBLIC_PAGES) assert.ok(existsSync(join(b.dir, p.file)), p.file);
  } finally {
    b.done();
  }
});
