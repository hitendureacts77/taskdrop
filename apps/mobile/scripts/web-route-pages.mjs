#!/usr/bin/env node
/**
 * One HTML file per website address, so each page has its own title and description in the raw page
 * (plan task 3.6, T13 points 5, 6 and 8). Runs after web-env-guard.mjs in the `web:export` script.
 *
 * The website is one app (dist/index.html). Each file written here is a copy of that page with its own head, so
 * Google and link previews read the right words before the app loads:
 *   /terms, /privacy, /support, /copyright, /get   -> dist/<name>.html (Cloudflare serves /terms from terms.html)
 *   any other address                              -> dist/404.html, "Page not found", never indexed
 * dist/index.html itself gets the Home title and description.
 *
 * Every page also gets (full app review D2, D4): share-preview tags (Open Graph, Twitter), the touch icon and web
 * manifest (apps/mobile/public/), and a few plain words in <noscript>. A production build also gets (D3, D12, D20):
 * canonical links, organisation data on Home, robots.txt and sitemap.xml, and noindex on the app's own screens
 * (they are all answered with index.html). Staging stays hidden: web-env-guard.mjs blocks it and none of the
 * production search things are added. Canonical links and the sitemap need EXPO_PUBLIC_APP_URL: they never guess.
 *
 * It also writes sw.js, the service worker (full app review D15, scripts/service-worker.mjs), named after this build so
 * every deploy replaces it; the offline page it shows (offline.html) comes from apps/mobile/public/.
 *
 * On Cloudflare (wrangler.*.jsonc, not_found_handling "404-page") an address with no file gets 404.html with
 * status 404, and the app shows its own "Page not found" screen (src/components/NotFound.tsx). The list of real
 * addresses must match KNOWN_PATHS in src/navigation/webAddress.ts (web-route-pages.test.mjs checks it).
 *
 *   node apps/mobile/scripts/web-route-pages.mjs [distFolder]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ORIGIN, NOINDEX_META, PUBLIC_EMAIL, isProductionBuild, namedOrigin } from './web-env-guard.mjs';
import { PUBLIC_PAGES, renderPublicPage } from './public-pages.mjs';
import { OFFLINE_PAGE, buildVersion, serviceWorkerSource } from './service-worker.mjs';

/** Every address with a page of its own. `file` is under dist/. Titles match titleForScreen in webAddress.ts. */
export const ROUTE_PAGES = [
  {
    path: '/',
    file: 'index.html',
    title: 'TaskDrop · Ask for anything. Someone gets it done for you.',
    description: 'Post any task, nearby or online: repairs, errands, design work and more. Workers send offers and your payment is held until you approve.',
    heading: 'Ask for anything. Someone gets it done for you.',
  },
  {
    path: '/terms',
    file: 'terms.html',
    title: 'Terms of Service · TaskDrop',
    description: 'The rules for using TaskDrop: posting tasks, doing them, payments, refunds, cancellations and what each side agrees to.',
  },
  {
    path: '/privacy',
    file: 'privacy.html',
    title: 'Privacy Policy · TaskDrop',
    description: 'What TaskDrop collects, why, how long it is kept, who it is shared with, and how to see, correct or delete your data.',
  },
  {
    path: '/support',
    file: 'support.html',
    title: 'Help and support · TaskDrop',
    description: 'Get help with a task, a payment or your account, report a problem or a safety concern, and reach the TaskDrop grievance officer.',
  },
  {
    path: '/copyright',
    file: 'copyright.html',
    title: 'Copyright · TaskDrop',
    description: 'Who owns the words, pictures and code on TaskDrop, and how to report content that copies your work.',
  },
  {
    path: '/refunds',
    file: 'refunds.html',
    title: 'Cancellation and Refunds · TaskDrop',
    description: 'How to cancel a task on TaskDrop, when money comes back and how long a refund takes to reach you.',
  },
  {
    path: '/shipping',
    file: 'shipping.html',
    title: 'Shipping and Delivery · TaskDrop',
    description: 'TaskDrop ships no goods. How a task is delivered in person or online, then checked and approved.',
  },
  {
    path: '/contact-us',
    file: 'contact-us.html',
    title: 'Contact Us · TaskDrop',
    description: 'How to reach TaskDrop: email, postal address, in-app help and the Grievance Officer for complaints.',
  },
  {
    path: '/ideas',
    file: 'ideas.html',
    title: 'Ideas and feedback · TaskDrop',
    description: 'Suggest a feature, vote on ideas from other people and see what TaskDrop is building next.',
  },
  {
    path: '/get',
    file: 'get.html',
    title: 'Get TaskDrop for Android',
    description: 'Download the TaskDrop app for Android: post tasks, find work nearby or online and get alerts the moment someone answers.',
  },
];

/**
 * The app's own screens (board fix "Back, refresh and links"): no file each, Cloudflare answers them with
 * index.html through a `_redirects` rewrite (scripts/lib/cloudflare-headers.mjs) and the app opens the screen.
 * Ids only, never anything personal. Must match APP_ROUTE_PATTERNS in src/navigation/webAddress.ts
 * (web-route-pages.test.mjs checks). Vercel already sends every address to index.html (vercel.json).
 */
export const APP_ROUTES = [
  '/find-work',
  '/explore',
  '/map',
  '/my-tasks',
  '/my-work',
  '/money',
  '/wallet',
  '/messages',
  '/notifications',
  '/notifications/settings',
  '/profile',
  '/account',
  '/account/privacy',
  '/post',
  '/saved',
  '/help',
  '/my-regulars',
  '/promotions',
  '/complaints',
  '/work-for-you',
  '/streaks',
  '/earnings',
  '/fees',
  '/task/*',
  '/profile/*',
];

/** What any address without a page gets. */
export const NOT_FOUND_PAGE = {
  file: '404.html',
  title: 'Page not found · TaskDrop',
  description: 'This address does not lead anywhere on TaskDrop. Go to Home, or open Help and support.',
};

export const SITE_NAME = 'TaskDrop';
/** The browser bar colour (app.json web.themeColor). Expo writes the tag; it is added only if a build lacks it. */
export const THEME_COLOR = '#0E8F72';
/** The picture a shared link shows (apps/mobile/public/, copied to dist/ by the export). */
export const SHARE_IMAGE = {
  file: 'og.jpg',
  width: 1200,
  height: 630,
  alt: 'TaskDrop. Ask for anything. Someone gets it done for you. Nearby or online.',
};

const ROBOTS_RE = /<meta\s+name="robots"[^>]*>/gi;
// Everything this script adds to <head> sits between these two, so a second run replaces it.
const HEAD_START = '<!--td-head-->';
const HEAD_END = '<!--/td-head-->';
const HEAD_RE = /<!--td-head-->[\s\S]*?<!--\/td-head-->/g;
const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** JSON that is safe inside a <script> element. */
const scriptJson = (v) => JSON.stringify(v).replace(/</g, '\\u003c');

/**
 * index.html answers "/" and every app screen (APP_ROUTES), so on production its search tags depend on the address:
 * "/" names itself as the real address; any other address says noindex (Cloudflare also sends that as a header).
 * The script's text never changes (the address is in data-home, not in the code): the site's script rule names it by
 * its hash (vercel.json, hole H81), and scripts/scan-build.mjs stops a build whose hash is not there.
 */
const INDEXING_CODE =
  "(function(){var l=location,h=document.currentScript.getAttribute('data-home'),e;if(l.pathname==='/'){if(!h||l.search)return;e=document.createElement('link');e.rel='canonical';e.href=h}else{e=document.createElement('meta');e.name='robots';e.content='noindex'}document.head.appendChild(e)})()";
export function indexingScript(origin) {
  return `<script${origin ? ` data-home="${escapeHtml(`${origin}/`)}"` : ''}>${INDEXING_CODE}</script>`;
}

/** Who runs the site, for search engines (production Home only). */
export function siteData(origin) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${origin}/#organisation`,
        name: SITE_NAME,
        url: `${origin}/`,
        logo: `${origin}/icon-512.png`,
        description: 'TaskDrop is an Indian app and website for getting any task done, nearby or online: people send offers and the money is held until the work is approved.',
        slogan: 'Ask for anything. Someone gets it done for you.',
        email: PUBLIC_EMAIL,
        areaServed: { '@type': 'Country', name: 'India' },
      },
      {
        '@type': 'WebSite',
        '@id': `${origin}/#website`,
        name: SITE_NAME,
        alternateName: 'taskdrop',
        url: `${origin}/`,
        inLanguage: 'en-IN',
        publisher: { '@id': `${origin}/#organisation` },
      },
    ],
  };
}

const CODE_RE = /^[A-Za-z0-9_-]{10,100}$/;
/**
 * A search-engine ownership code, from a plain code or a pasted <meta ... content="..."> tag. Anything else gives
 * null and a ::warning:: that never prints the value (the value is public, but a typo may hold something else).
 */
export function ownershipCode(raw, name) {
  if (raw == null || String(raw).trim() === '') return null;
  let v = String(raw).trim();
  const tag = /<meta\b[^>]*\bcontent\s*=\s*["']([^"']*)["']/i.exec(v);
  if (tag) v = tag[1].trim();
  if (CODE_RE.test(v)) return v;
  console.warn(`::warning:: [web-route-pages] ${name} is not a valid ownership code and was ignored.`);
  return null;
}

/**
 * The extra <head> tags of one page. `site.origin` is where the picture is served from; `site.canonical` is the
 * production address (null on staging, or when the build was not told its address). Home gets no og:url: its file
 * also answers /task/... and /profile/..., and a preview must not send those to Home.
 */
export function headTags(page, site, { noindex = false, themeColor = true } = {}) {
  const meta = (attr, name, content) => `<meta ${attr}="${name}" content="${escapeHtml(String(content))}">`;
  const home = page.path === '/';
  const image = `${site.origin}/${SHARE_IMAGE.file}`;
  const tags = [
    ...(themeColor ? [meta('name', 'theme-color', THEME_COLOR)] : []),
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
    '<link rel="manifest" href="/manifest.webmanifest">',
    meta('property', 'og:type', 'website'),
    meta('property', 'og:site_name', SITE_NAME),
    meta('property', 'og:locale', 'en_IN'),
    meta('property', 'og:title', page.title),
    meta('property', 'og:description', page.description),
    meta('property', 'og:image', image),
    meta('property', 'og:image:width', SHARE_IMAGE.width),
    meta('property', 'og:image:height', SHARE_IMAGE.height),
    meta('property', 'og:image:alt', SHARE_IMAGE.alt),
    meta('name', 'twitter:card', 'summary_large_image'),
    meta('name', 'twitter:title', page.title),
    meta('name', 'twitter:description', page.description),
    meta('name', 'twitter:image', image),
  ];
  if (page.path && !home && !noindex) {
    tags.push(meta('property', 'og:url', `${site.origin}${page.path}`));
    if (site.canonical) tags.push(`<link rel="canonical" href="${escapeHtml(`${site.canonical}${page.path}`)}">`);
  }
  if (home && site.production) {
    tags.push(indexingScript(site.canonical));
    if (site.googleVerification) tags.push(meta('name', 'google-site-verification', site.googleVerification));
    if (site.bingVerification) tags.push(meta('name', 'msvalidate.01', site.bingVerification));
    if (site.canonical) tags.push(`<script type="application/ld+json">${scriptJson(siteData(site.canonical))}</script>`);
  }
  return `${HEAD_START}${tags.join('')}${HEAD_END}`;
}

/** Plain links for visitors without JavaScript: the fixed ones, then every listed public page (not `listed === false`). */
const NOSCRIPT_LINKS = [
  ['/', 'Home'], ['/terms', 'Terms'], ['/privacy', 'Privacy'], ['/refunds', 'Refunds'], ['/shipping', 'Shipping'],
  ['/contact-us', 'Contact'], ['/support', 'Help and support'], ['/ideas', 'Ideas and feedback'],
  ...PUBLIC_PAGES.filter((p) => p.listed !== false && p.nav).map((p) => [p.path, p.nav]),
]
  .filter(([href], i, all) => all.findIndex(([h]) => h === href) === i)
  .map(([href, label]) => `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`)
  .join(' · ');

/** The few words someone (or a crawler) without JavaScript reads, with links to the public pages. */
export function noscriptBlock({ title, description, heading }) {
  const h = heading ?? title.replace(/ · TaskDrop$/, '');
  return (
    `<noscript><h1>${escapeHtml(h)}</h1><p>${escapeHtml(description)}</p>` +
    '<p>You need to enable JavaScript to run this app.</p>' +
    `<p>${NOSCRIPT_LINKS}</p></noscript>`
  );
}

/** robots.txt for the production site. The app's screens are not blocked here: a crawler must read their noindex. */
export function productionRobots(origin) {
  return `# TaskDrop\nUser-agent: *\nAllow: /\n${origin ? `\nSitemap: ${origin}/sitemap.xml\n` : ''}`;
}

/** The public pages, for search engines. */
export function sitemapXml(origin) {
  const urls = [...ROUTE_PAGES, ...PUBLIC_PAGES].map((p) => `  <url><loc>${escapeHtml(`${origin}${p.path}`)}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/**
 * The app page with this title and description. Any description tag already there is replaced; one is added
 * when there is none. `noindex` replaces any robots tag with a plain noindex (the 404 page). With `site`, the
 * share tags (headTags) and the <noscript> words are added too.
 */
export function pageHtml(indexHtml, page, { noindex = false, site = null } = {}) {
  if (!/<\/head>/i.test(indexHtml)) throw new Error('index.html has no </head>');
  const { title, description } = page;
  let html = indexHtml.replace(HEAD_RE, '');
  const titleTag = `<title>${escapeHtml(title)}</title>`;
  html = /<title>[\s\S]*?<\/title>/i.test(html) ? html.replace(/<title>[\s\S]*?<\/title>/i, () => titleTag) : html.replace(/<\/head>/i, () => `${titleTag}</head>`);
  const descTag = `<meta name="description" content="${escapeHtml(description)}">`;
  const descRe = /<meta\s+name="description"[^>]*>/i;
  html = descRe.test(html) ? html.replace(descRe, () => descTag) : html.replace(/<\/head>/i, () => `${descTag}</head>`);
  if (noindex) html = html.replace(ROBOTS_RE, '').replace(/<\/head>/i, '<meta name="robots" content="noindex"></head>');
  if (!site) return html;
  const tags = headTags(page, site, { noindex, themeColor: !/<meta\s+name="theme-color"/i.test(html) });
  // Function replacements: a "$" in the text must stay a "$".
  html = html.replace(/<\/head>/i, () => `${tags}</head>`);
  const words = noscriptBlock(page);
  const noscriptRe = /<noscript>[\s\S]*?<\/noscript>/i;
  return noscriptRe.test(html) ? html.replace(noscriptRe, () => words) : html.replace(/<body[^>]*>/i, (body) => `${body}${words}`);
}

/**
 * The first frame (speed review J1, D5): the drop, the wordmark and the tagline, drawn by the browser from the
 * page itself while the script downloads, in the visitor's light or dark setting. It sits inside #root, so
 * React clears it on the app's first draw; nothing else removes it. Plain HTML and CSS, no script (CSP).
 */
const FIRST_FRAME_STYLE = `<style id="td-first-frame-style">
#td-first-frame{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;
--bg:#0E1012;--ink:#F2F3F1;--muted:#9AA0A6;--accent:#2FBF96;background:var(--bg);color:var(--ink);
font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
@media (prefers-color-scheme:light){#td-first-frame{--bg:#F3F4F1;--ink:#121417;--muted:#5F6368;--accent:#0E8F72}}
#td-first-frame .td-word{margin:6px 0 0;font-size:44px;font-weight:800;letter-spacing:-2px;line-height:1.1}
#td-first-frame .td-word span{color:var(--accent)}
#td-first-frame .td-tag{margin:0;font-size:15px;color:var(--muted);max-width:320px}
</style>`;
const FIRST_FRAME = `<div id="td-first-frame" aria-hidden="true">
<svg width="96" height="96" viewBox="0 0 100 100"><path d="M50 5C62 22 82 40 82 62A32 32 0 0 1 18 62C18 40 38 22 50 5Z" fill="var(--accent)"/><path d="M36 63l9 9 19-21" fill="none" stroke="var(--bg)" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
<p class="td-word">taskdrop<span>.</span></p>
<p class="td-tag">Ask for anything. Someone gets it done for you.</p>
</div>`;
const ROOT_RE = /<div id="root">\s*<\/div>/i;

/** index.html with the first frame inside #root. Running it again changes nothing. */
export function withFirstFrame(indexHtml) {
  if (indexHtml.includes('id="td-first-frame"')) return indexHtml;
  if (!ROOT_RE.test(indexHtml)) throw new Error('index.html has no empty <div id="root"></div> for the first frame');
  return indexHtml
    .replace(/<\/head>/i, `${FIRST_FRAME_STYLE}</head>`)
    .replace(ROOT_RE, `<div id="root">${FIRST_FRAME}</div>`);
}

/** The two font weights the first screen is mostly written in. */
const FIRST_FONTS = /^PlusJakartaSans_(400Regular|700Bold)\.[0-9a-f]{32}\.ttf$/;

function filesUnder(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) filesUnder(p, out);
    else out.push(p);
  }
  return out;
}

/**
 * What the browser should start fetching before it reaches the end of the page (full app review D16): the
 * app's script, and the two font weights used most. The names are hashed, so they are read from the build.
 */
export function preloadList(dist, indexHtml) {
  const scripts = [...indexHtml.matchAll(/<script\b[^>]*\bsrc="(\/[^"]+\.js)"/gi)].map((m) => ({ href: m[1], as: 'script' }));
  const fonts = filesUnder(join(dist, 'assets'))
    .filter((p) => FIRST_FONTS.test(basename(p)))
    // A font is always fetched in CORS mode, so its preload must be too or it is downloaded twice.
    .map((p) => ({ href: `/${relative(dist, p).split(sep).join('/')}`, as: 'font', type: 'font/ttf', crossorigin: true }))
    .sort((a, b) => a.href.localeCompare(b.href));
  return [...scripts, ...fonts];
}

/** index.html with one preload tag per entry in its head. Running it again changes nothing. */
export function withPreloads(indexHtml, list) {
  const tags = list
    .filter((p) => !indexHtml.includes(`<link rel="preload" href="${escapeHtml(p.href)}"`))
    .map((p) => `<link rel="preload" href="${escapeHtml(p.href)}" as="${p.as}"${p.type ? ` type="${p.type}"` : ''}${p.crossorigin ? ' crossorigin' : ''}>`)
    .join('');
  return tags ? indexHtml.replace(/<\/head>/i, () => `${tags}</head>`) : indexHtml;
}

/** The service worker's version for this build: its page, its fingerprinted files and the offline page. */
export function swVersion(dist, indexHtml) {
  const offlineFile = join(dist, OFFLINE_PAGE.slice(1));
  if (!existsSync(offlineFile)) throw new Error(`${offlineFile} not found; it is copied from apps/mobile/public by expo export`);
  const files = filesUnder(join(dist, '_expo', 'static')).map((p) => relative(dist, p).split(sep).join('/'));
  return buildVersion({ indexHtml, files, offlineHtml: readFileSync(offlineFile, 'utf8') });
}

/**
 * Writes every page into `dist` from its index.html, and production's robots.txt and sitemap.xml. Returns the
 * files written.
 */
export function run(
  dist,
  {
    production = isProductionBuild(),
    origin = namedOrigin(),
    supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL,
    googleVerification = process.env.GOOGLE_SITE_VERIFICATION,
    bingVerification = process.env.BING_SITE_VERIFICATION,
  } = {},
) {
  const indexFile = join(dist, 'index.html');
  if (!existsSync(indexFile)) throw new Error(`${indexFile} not found; run expo export first`);
  const index = readFileSync(indexFile, 'utf8');
  const base = withPreloads(withFirstFrame(index), preloadList(dist, index));
  const site = { production, origin: origin ?? DEFAULT_ORIGIN, canonical: production ? origin : null };
  if (production) {
    site.googleVerification = ownershipCode(googleVerification, 'GOOGLE_SITE_VERIFICATION');
    site.bingVerification = ownershipCode(bingVerification, 'BING_SITE_VERIFICATION');
  }
  const written = [];
  const write = (file, text) => {
    mkdirSync(dirname(join(dist, file)), { recursive: true });
    writeFileSync(join(dist, file), text);
    written.push(file);
  };
  for (const p of ROUTE_PAGES) write(p.file, pageHtml(base, p, { site }));
  // The inner public pages (plan 4.3, scripts/public-pages.mjs): plain HTML of their own, not copies of the app page.
  const areaEndpoint = supabaseUrl ? `${supabaseUrl.trim().replace(/\/+$/, '')}/functions/v1/area-request` : null;
  const icon = /<link\s+rel="icon"[^>]*>/i.exec(index)?.[0] ?? '';
  for (const p of PUBLIC_PAGES) {
    write(p.file, renderPublicPage(p, { head: headTags(p, site), noindex: !production, canonical: site.canonical, icon, areaEndpoint }));
  }
  write(NOT_FOUND_PAGE.file, pageHtml(base, NOT_FOUND_PAGE, { noindex: true, site }));
  write('sw.js', serviceWorkerSource(swVersion(dist, index)));
  if (production) write('robots.txt', productionRobots(site.canonical));
  if (site.canonical) write('sitemap.xml', sitemapXml(site.canonical));
  else rmSync(join(dist, 'sitemap.xml'), { force: true });
  return written;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'dist'));
  const files = run(dist);
  console.log(`[web-route-pages] wrote ${files.join(', ')}`);
  if (isProductionBuild() && !namedOrigin()) {
    console.warn('::warning:: [web-route-pages] EXPO_PUBLIC_APP_URL is not set: no sitemap and no canonical links in this production build.');
  }
}
