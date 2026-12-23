#!/usr/bin/env node
/**
 * Can Google find, read and trust every public page? (plan task 4.12, docs/SEO_CONTEXT.md)
 *
 * Read-only, no secrets, no packages. It reads the live site the way a search engine does: robots.txt, then
 * sitemap.xml, then every page in it and every internal link on those pages.
 *
 *   node scripts/seo-check.mjs https://taskdrop.in            the real site: every page must be open to Google
 *   node scripts/seo-check.mjs https://staging... --hidden    the test site: every page must be hidden
 *
 * Exit 1 when something would keep a page out of search (or, with --hidden, let the test site in). The result is
 * also written to the GitHub run summary. Runs weekly in .github/workflows/weekly-audit.yml.
 */
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const attr = (html, re) => re.exec(html)?.[1] ?? null;

/** What a search engine reads in one page. */
export function readPage(html, headers = {}) {
  const robots = [attr(html, /<meta\s+name="robots"\s+content="([^"]*)"/i), headers['x-robots-tag']].filter(Boolean).join(', ');
  const data = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  return {
    title: attr(html, /<title>([^<]*)<\/title>/i),
    description: attr(html, /<meta\s+name="description"\s+content="([^"]*)"/i),
    canonical: attr(html, /<link\s+rel="canonical"\s+href="([^"]*)"/i) ?? attr(html, /data-home="([^"]*)"/),
    h1: (html.match(/<h1[\s>]/gi) ?? []).length,
    noindex: /noindex|none/i.test(robots),
    badData: data.filter((d) => { try { JSON.parse(d); return false; } catch { return true; } }).length,
    links: [...new Set([...html.matchAll(/<a\b[^>]*\bhref="(\/[^"#?]*)/g)].map((m) => m[1]))],
  };
}

/** Problems on one page that should be in search. `url` is its address in the sitemap. */
export function pageProblems(url, status, page) {
  const out = [];
  if (status !== 200) return [`answers ${status}`];
  if (page.noindex) out.push('says noindex');
  if (!page.title) out.push('has no title');
  if (!page.description) out.push('has no description');
  if (page.h1 !== 1) out.push(`has ${page.h1} main headings`);
  if (page.canonical !== url) out.push(`names ${page.canonical ?? 'no address'} as its real address`);
  if (page.badData) out.push('has search data that cannot be read');
  return out;
}

/** True when robots.txt tells every crawler to stay out of the whole site. */
export const blocksAll = (robots) => /^user-agent:\s*\*\s*$[\s\S]*?^disallow:\s*\/\s*$/im.test(robots);

async function get(url) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; TaskDropSeoCheck/1.0)' } });
      return { status: r.status, body: await r.text(), headers: Object.fromEntries(r.headers) };
    } catch (e) {
      if (i >= 2) return { status: 0, body: '', headers: {}, error: e.message };
    }
  }
}

async function eachOf(list, size, fn) {
  for (let i = 0; i < list.length; i += size) await Promise.all(list.slice(i, i + size).map(fn));
}

/** Returns { problems, pages }. `fetchPage` is swapped in the tests. */
export async function check(base, { hidden = false, fetchPage = get } = {}) {
  const origin = new URL(base).origin;
  const problems = [];
  const robots = await fetchPage(`${origin}/robots.txt`);
  const map = await fetchPage(`${origin}/sitemap.xml`);
  const urls = [...map.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  if (hidden) {
    const home = await fetchPage(`${origin}/`);
    if (home.status !== 200) problems.push(`Home answers ${home.status}`);
    else if (!readPage(home.body, home.headers).noindex) problems.push('Home does not say noindex: the test site could show in Google');
    if (urls.length) problems.push('the test site has a sitemap');
    return { problems, pages: 1 };
  }
  if (robots.status !== 200) problems.push(`robots.txt answers ${robots.status}`);
  else if (blocksAll(robots.body)) problems.push('robots.txt keeps every search engine out');
  else if (!robots.body.includes(`Sitemap: ${origin}/sitemap.xml`)) problems.push('robots.txt does not name the sitemap');
  if (!urls.length) problems.push('sitemap.xml has no pages');
  const titles = new Map();
  const linked = new Set();
  await eachOf(urls, 6, async (url) => {
    if (new URL(url).origin !== origin) return void problems.push(`the sitemap lists another site: ${url}`);
    const r = await fetchPage(url);
    const page = readPage(r.body, r.headers);
    for (const p of pageProblems(url, r.status, page)) problems.push(`${new URL(url).pathname} ${p}`);
    if (r.status !== 200) return;
    titles.set(page.title, [...(titles.get(page.title) ?? []), new URL(url).pathname]);
    page.links.forEach((l) => linked.add(l));
  });
  for (const [title, paths] of titles) if (paths.length > 1) problems.push(`the same title "${title}" is on ${paths.join(', ')}`);
  const known = new Set(urls.map((u) => new URL(u).pathname));
  await eachOf([...linked].filter((l) => !known.has(l)), 6, async (l) => {
    const r = await fetchPage(`${origin}${l}`);
    if (r.status >= 400 || r.status === 0) problems.push(`a link leads to ${l}, which answers ${r.status}`);
  });
  for (const p of known) if (p !== '/' && titles.size > 1 && !linked.has(p)) problems.push(`${p} is in the sitemap but no page links to it`);
  return { problems, pages: urls.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const base = process.argv.slice(2).find((a) => !a.startsWith('--'));
  const hidden = process.argv.includes('--hidden');
  if (!base) {
    console.error('usage: node scripts/seo-check.mjs <https address> [--hidden]');
    process.exit(2);
  }
  const { problems, pages } = await check(base, { hidden });
  const lines = [`SEO check of ${new URL(base).origin}: ${pages} page${pages === 1 ? '' : 's'}, ${problems.length} problem${problems.length === 1 ? '' : 's'}`, ...problems.map((p) => `- ${p}`)];
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  process.exit(problems.length ? 1 : 0);
}
