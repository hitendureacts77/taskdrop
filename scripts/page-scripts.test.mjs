// Hole H81: the website's script rule allows no inline script and no eval; each inline script we ship is named by its
// hash. Run from the repo root: node --test scripts/page-scripts.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { run as buildPages } from '../apps/mobile/scripts/web-route-pages.mjs';
import { razorpayRouteProvider } from '../supabase/functions/_shared/money/razorpayRoute.ts';
import { renderHeadersFile } from './lib/cloudflare-headers.mjs';
import { blockedIn, hashSource, inlineScripts, policiesOf, policyForTests, scriptSources } from './lib/page-scripts.mjs';
import { scanPages } from './scan-build.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const vercel = JSON.parse(read('vercel.json'));
const cloudflare = ['staging', 'production'].map((t) => /Content-Security-Policy: (.*)/.exec(renderHeadersFile(vercel, t))[1]);
const policies = [...policiesOf(vercel), ...cloudflare];
const OFFLINE = read('apps/mobile/public/offline.html');

/** A build folder as the export leaves it, with the real page scripts added by web-route-pages.mjs. */
function build(production, extraHead = '') {
  const dist = mkdtempSync(join(tmpdir(), 'td-pages-'));
  mkdirSync(join(dist, '_expo', 'static'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), `<!DOCTYPE html><html><head><title>TaskDrop</title>${extraHead}</head><body><div id="root"></div><script src="/_expo/static/js/web/index-abc.js" defer></script></body></html>`);
  writeFileSync(join(dist, 'offline.html'), OFFLINE);
  buildPages(dist, { production, origin: 'https://example.test' });
  return { dist, done: () => rmSync(dist, { recursive: true, force: true }) };
}

test('no policy, on either host, allows every inline script, eval, or a whole address family of scripts', () => {
  assert.equal(policies.length, 4);
  for (const p of policies) {
    const sources = scriptSources(p);
    assert.ok(sources.includes("'self'"));
    for (const bad of ["'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'", "'wasm-unsafe-eval'", 'data:', 'blob:', 'https:', '*']) assert.ok(!sources.includes(bad), bad);
    // www.google.com/recaptcha/ as a whole also serves a page script with AngularJS in it, a known way around a script rule.
    assert.deepEqual(sources.filter((s) => /google|gstatic|\*/.test(s)), ['https://www.google.com/recaptcha/enterprise.js', 'https://www.gstatic.com/recaptcha/releases/']);
  }
});

test('every page of a staging and a production build runs under the policy', () => {
  for (const production of [false, true]) {
    const b = build(production);
    try {
      assert.deepEqual(scanPages([b.dist]), []);
      assert.equal(inlineScripts(readFileSync(join(b.dist, 'index.html'), 'utf8')).length, production ? 1 : 0);
    } finally {
      b.done();
    }
  }
});

test('a build with an inline script the policy does not know is refused', () => {
  const b = build(false, '<script>window.x=1</script>');
  try {
    const problems = scanPages([b.dist]);
    assert.match(problems[0], /inline script is not in script-src/);
    assert.ok(problems[0].includes(hashSource('window.x=1')));
  } finally {
    b.done();
  }
});

test('the payment tab: the page the server sends is written into a tab that keeps our policy, so its script is named too', () => {
  const provider = razorpayRouteProvider({ keyId: 'k', keySecret: 's', webhookSecret: 'w' });
  const { html } = provider.checkoutPage('rzp_hosted', { orderId: 'order_1', chargedMinor: 10300, title: 'Fix "it" <b>', returnUrl: 'https://example.test/' });
  assert.equal(inlineScripts(html).length, 1);
  for (const p of policies) {
    assert.deepEqual(blockedIn(html, [p]), []);
    const action = new URL(/action="([^"]+)"/.exec(html)[1]);
    assert.ok(action.hostname.endsWith('.razorpay.com') && /form-action 'self' https:\/\/\*\.razorpay\.com;/.test(p));
  }
});

test('what counts as an inline script', () => {
  assert.deepEqual(inlineScripts('<script src="/a.js" defer></script><script type="application/ld+json">{}</script><script>a</script><script type="module">b</script><script data-src="x">c</script>'), ['a', 'b', 'c']);
  assert.equal(hashSource('a\r\nb'), hashSource('a\nb')); // a Windows checkout gives the same hash the browser sees
  assert.equal(blockedIn('<button onclick="x()">Go</button>', policies).length, 1);
  assert.equal(blockedIn('<a href="javascript:x()">Go</a>', policies).length, 1);
  assert.deepEqual(blockedIn('<!-- <b onclick="x"> --><p>only = one</p>', policies), []);
});

test('the browser tests get the production rule, without the report address', () => {
  const p = policyForTests(vercel);
  assert.ok(scriptSources(p).includes("'self'"));
  for (const loose of ["'unsafe-inline'", "'unsafe-eval'", 'https://vercel.live']) assert.ok(!scriptSources(p).includes(loose), loose);
  assert.doesNotMatch(p, /report-(uri|to)|sentry_key/);
  assert.match(p, /frame-ancestors 'none'/);
  assert.match(readFileSync(new URL('../e2e/serve-dist.mjs', import.meta.url), 'utf8'), /setHeader\("Content-Security-Policy", policy\)/);
});
