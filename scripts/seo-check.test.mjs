// The weekly SEO check: what it calls a problem, on a small pretend site.
import assert from 'node:assert/strict';
import test from 'node:test';
import { blocksAll, check, pageProblems, readPage } from './seo-check.mjs';

const O = 'https://example.test';
const html = (path, { title = `Title ${path}`, robots = '', links = ['/', '/a'], canonical = `${O}${path}` } = {}) =>
  `<title>${title}</title><meta name="description" content="d">${robots ? `<meta name="robots" content="${robots}">` : ''}<link rel="canonical" href="${canonical}"><script type="application/ld+json">{}</script><h1>x</h1>${links.map((l) => `<a href="${l}">l</a>`).join('')}`;
const site = (over = {}) => {
  const files = {
    '/robots.txt': `User-agent: *\nAllow: /\n\nSitemap: ${O}/sitemap.xml\n`,
    '/sitemap.xml': `<urlset><url><loc>${O}/</loc></url><url><loc>${O}/a</loc></url></urlset>`,
    '/': html('/'),
    '/a': html('/a'),
    ...over,
  };
  return async (url) => {
    const body = files[new URL(url).pathname];
    return body == null ? { status: 404, body: '', headers: {} } : { status: 200, body, headers: {} };
  };
};
const run = async (over, opts) => (await check(O, { ...opts, fetchPage: site(over) })).problems;

test('a healthy site has no problems', async () => assert.deepEqual(await run(), []));

test('it finds what keeps a page out of search', async () => {
  assert.match((await run({ '/robots.txt': 'User-agent: *\nDisallow: /\n' })).join(), /keeps every search engine out/);
  assert.match((await run({ '/a': html('/a', { robots: 'noindex' }) })).join(), /\/a says noindex/);
  assert.match((await run({ '/a': html('/a', { canonical: `${O}/` }) })).join(), /\/a names https:\/\/example\.test\/ as its real address/);
  assert.match((await run({ '/a': html('/a', { title: 'Title /' }) })).join(), /the same title/);
  assert.match((await run({ '/a': null })).join(), /\/a answers 404/);
  assert.match((await run({ '/': html('/', { links: ['/a', '/gone'] }) })).join(), /\/gone, which answers 404/);
  assert.match((await run({ '/': html('/', { links: [] }), '/a': html('/a', { links: ['/'] }) })).join(), /no page links to it/);
  assert.match((await run({ '/sitemap.xml': '<!DOCTYPE html>' })).join(), /no pages/);
});

test('the test site must stay hidden', async () => {
  const noMap = { '/sitemap.xml': '<!DOCTYPE html>' };
  assert.match((await run(noMap, { hidden: true })).join(), /does not say noindex/);
  assert.deepEqual(await run({ ...noMap, '/': html('/', { robots: 'noindex, nofollow' }) }, { hidden: true }), []);
});

test('robots, headers and Home', () => {
  assert.equal(blocksAll('User-agent: *\nDisallow: /private\n'), false);
  assert.equal(readPage('<title>x</title>', { 'x-robots-tag': 'noindex' }).noindex, true);
  assert.equal(readPage(`<script data-home="${O}/">1</script>`).canonical, `${O}/`);
  assert.deepEqual(pageProblems(`${O}/a`, 500, {}), ['answers 500']);
});
