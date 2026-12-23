#!/usr/bin/env node
/**
 * Keeps search engines out of the staging website. Runs after `expo export`
 * (see the `web:export` script) and edits the finished build in apps/mobile/dist.
 *
 * Which build is it? EXPO_PUBLIC_APP_ENV, read at build time:
 *   unset or anything but "production"  -> staging: dist/robots.txt blocks every crawler and
 *                                          dist/index.html gets <meta name="robots" content="noindex, nofollow">
 *   "production"                        -> nothing is added, and any noindex left in the build is taken out
 *                                          (web-route-pages.mjs then writes production's robots.txt and sitemap.xml)
 *
 * Staging is the default on purpose: a build that forgets the flag stays hidden from search engines,
 * and a production build has to say so. The Vercel project that serves production sets
 * EXPO_PUBLIC_APP_ENV=production (docs/UPGRADE_PLAN.md, Phase 10). The matching X-Robots-Tag header
 * lives in vercel.json, scoped to the staging hosts, because Vercel's header rules cannot read an
 * environment variable.
 *
 * It also writes /.well-known/security.txt (RFC 9116, task 2.13 part D) so a security researcher knows where to
 * report a problem. The contact is the support address the Support page shows (EXPO_PUBLIC_LEGAL_EMAIL, decision 14),
 * plus the Support page itself, which holds the rules. Both builds get the file.
 *
 *   node apps/mobile/scripts/web-env-guard.mjs [distFolder]
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const NOINDEX_META = '<meta name="robots" content="noindex, nofollow">';
export const ROBOTS_TXT = '# Staging copy of TaskDrop: not for search engines.\nUser-agent: *\nDisallow: /\n';

/**
 * When security.txt stops being valid (RFC 9116 wants an expiry). A build refuses to ship an expired
 * file; the monthly security check reminds the owner a month ahead ("renew security.txt" = Claude moves
 * this date one year on).
 */
export const SECURITY_TXT_EXPIRES = '2027-10-31T00:00:00.000Z';
export const DEFAULT_ORIGIN = 'https://staging.taskdrop.in';
export const SUPPORT_URL = `${DEFAULT_ORIGIN}/?page=support`;

/**
 * The address this build is served from: EXPO_PUBLIC_APP_URL, so the production site names its own address
 * (plan task 5.10) and not staging's. Unset means taskdrop.in, which is staging's.
 */
export function originOf(raw = process.env.EXPO_PUBLIC_APP_URL) {
  return namedOrigin(raw) ?? DEFAULT_ORIGIN;
}

/** The address the build was told it is served from, or null: the production sitemap and canonical links never guess. */
export function namedOrigin(raw = process.env.EXPO_PUBLIC_APP_URL) {
  const v = String(raw ?? '').trim().replace(/\/+$/, '');
  return /^https:\/\/[^\s/"'<>]+$/.test(v) ? v : null;
}

/**
 * The one public address TaskDrop shows anywhere (app, legal pages, security.txt). The owner chose
 * this Gmail on 19 Dec 2026, replacing admin@taskdrop.in. Same rule as `publicEmail` in src/legal/company.ts.
 */
export const PUBLIC_EMAIL = 'taskdropsupport@gmail.com';
/** Always PUBLIC_EMAIL: the input (an env value, even a stale admin@taskdrop.in) never changes it. */
export function publicEmail(_raw) {
  return PUBLIC_EMAIL;
}

/** The text of /.well-known/security.txt. the contact is always PUBLIC_EMAIL, whatever `email` is. */
export function securityTxt(email, now = new Date(), origin = DEFAULT_ORIGIN) {
  if (now.getTime() >= Date.parse(SECURITY_TXT_EXPIRES)) {
    throw new Error('security.txt has expired: move SECURITY_TXT_EXPIRES in apps/mobile/scripts/web-env-guard.mjs one year on');
  }
  const lines = [`Contact: mailto:${publicEmail(email)}`];
  const support = `${origin}/?page=support`;
  lines.push(`Contact: ${support}`);
  lines.push(`Expires: ${SECURITY_TXT_EXPIRES}`);
  lines.push('Preferred-Languages: en');
  lines.push(`Canonical: ${origin}/.well-known/security.txt`);
  lines.push(`Policy: ${support}`);
  return `${lines.join('\n')}\n`;
}

/** The production Android app's package name (apps/mobile/variant.cjs). Staging's app has its own, and gets no file. */
export const PRODUCTION_ANDROID_PACKAGE = 'com.taskdrop.app';
const SHA256_RE = /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/;

/**
 * The fingerprints in ANDROID_SHA256_CERT_FINGERPRINTS (comma separated, colon-hex, 32 bytes each), upper-cased.
 * Anything that is not a SHA-256 fingerprint is dropped, so a SHA-1 pasted by mistake can never end up in the file.
 */
export function fingerprintsOf(raw = process.env.ANDROID_SHA256_CERT_FINGERPRINTS) {
  return String(raw ?? '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => SHA256_RE.test(s));
}

/** The text of /.well-known/assetlinks.json, or null when there is no fingerprint to put in it. */
export function assetLinks(fingerprints) {
  if (!fingerprints.length) return null;
  return `${JSON.stringify(
    [
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: { namespace: 'android_app', package_name: PRODUCTION_ANDROID_PACKAGE, sha256_cert_fingerprints: fingerprints },
      },
    ],
    null,
    2,
  )}\n`;
}

const META_RE = /<meta name="robots" content="noindex, nofollow">/g;

/** Only a clear "production" is production; a missing or odd value is staging. */
export function isProductionBuild(env = process.env.EXPO_PUBLIC_APP_ENV) {
  return String(env ?? '').trim().toLowerCase() === 'production';
}

/** The page with the noindex tag in its <head> exactly once (staging), or without it (production). */
export function applyToHtml(html, production) {
  const clean = html.replace(META_RE, '');
  if (production) return clean;
  if (!/<\/head>/i.test(clean)) throw new Error('index.html has no </head>; cannot add the noindex tag');
  return clean.replace(/<\/head>/i, `${NOINDEX_META}</head>`);
}

/**
 * EXPO_PUBLIC_E2E_FAKE_PINS=1 swaps the map's pins for 2,000 made-up ones (src/lib/fakePins.ts). It exists only for the
 * map speed test (e2e/mapSpeed.spec.ts), so no build that people can open may carry it: a production build never,
 * and a staging build only when E2E_FAKE_PINS_BUILD=1 says this is the speed-test build.
 */
export function assertNoFakePins(production, fakePins = process.env.EXPO_PUBLIC_E2E_FAKE_PINS, speedTest = process.env.E2E_FAKE_PINS_BUILD) {
  if (String(fakePins ?? '').trim() === '') return;
  if (production) throw new Error('EXPO_PUBLIC_E2E_FAKE_PINS is set in a production build: unset it (it is for the map speed test only)');
  if (String(speedTest ?? '').trim() !== '1') {
    throw new Error('EXPO_PUBLIC_E2E_FAKE_PINS is set but E2E_FAKE_PINS_BUILD=1 is not: only the map speed-test build may carry fake pins');
  }
}

export function run(dist, env, email = process.env.EXPO_PUBLIC_LEGAL_EMAIL, origin = originOf(), fingerprintList = process.env.ANDROID_SHA256_CERT_FINGERPRINTS) {
  const production = isProductionBuild(env);
  assertNoFakePins(production);
  const indexFile = join(dist, 'index.html');
  const robotsFile = join(dist, 'robots.txt');
  if (!existsSync(indexFile)) throw new Error(`${indexFile} not found; run expo export first`);
  writeFileSync(indexFile, applyToHtml(readFileSync(indexFile, 'utf8'), production));
  if (production) rmSync(robotsFile, { force: true });
  else writeFileSync(robotsFile, ROBOTS_TXT);
  mkdirSync(join(dist, '.well-known'), { recursive: true });
  writeFileSync(join(dist, '.well-known', 'security.txt'), securityTxt(email, new Date(), origin));
  // Android app links belong to the production app only. Without a fingerprint nothing is written, so the path keeps
  // answering with the app page exactly as before (and never with a file that names the wrong certificate).
  const links = production ? assetLinks(fingerprintsOf(fingerprintList)) : null;
  const linksFile = join(dist, '.well-known', 'assetlinks.json');
  if (links) writeFileSync(linksFile, links);
  else rmSync(linksFile, { force: true });
  return production ? 'production' : 'staging';
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'dist'));
  console.log(`[web-env-guard] ${run(dist, process.env.EXPO_PUBLIC_APP_ENV)} build: ${dist}`);
}
