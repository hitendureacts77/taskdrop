// Hole H81: the site's script rule (script-src in vercel.json, copied to Cloudflare by cloudflare-headers.mjs) names
// every inline script by its SHA-256 instead of allowing all of them, so a script injected into a page does not run.
// These functions say which inline scripts a built page holds and whether the rule knows them. scripts/scan-build.mjs
// runs them on every web build, before it is published: an inline script the rule does not know stops the deploy.
import { createHash } from 'node:crypto';

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
/** A `type` the browser runs. Anything else (application/ld+json) is data: never run, so the rule does not cover it. */
const RUNS = /^(?:|module|importmap|speculationrules|(?:text|application)\/(?:x-)?(?:java|ecma)script)$/i;

/** The bodies of the inline scripts in a page that the browser would run. */
export function inlineScripts(html) {
  const out = [];
  for (const [, attrs, body] of html.matchAll(SCRIPT_RE)) {
    if (/(?:^|\s)src\s*=/i.test(attrs)) continue;
    const type = /(?:^|\s)type\s*=\s*["']?([^"'\s>]*)/i.exec(attrs)?.[1] ?? '';
    if (RUNS.test(type)) out.push(body);
  }
  return out;
}

/** The script-src source for one inline script: 'sha256-...' (quotes included). Browsers hash it with LF line ends. */
export function hashSource(body) {
  return `'sha256-${createHash('sha256').update(body.replace(/\r\n?/g, '\n'), 'utf8').digest('base64')}'`;
}

/** The sources of a policy's script-src. */
export function scriptSources(csp) {
  const rule = csp.split(';').map((d) => d.trim().split(/\s+/)).find(([name]) => name === 'script-src');
  return rule ? rule.slice(1) : [];
}

/** Every Content-Security-Policy value in a parsed vercel.json. */
export function policiesOf(config) {
  return (config.headers ?? []).flatMap((r) => r.headers).filter((h) => h.key === 'Content-Security-Policy').map((h) => h.value);
}

/**
 * The production policy for the browser tests' own server (e2e/serve-dist.mjs), so a page the real rule would break
 * fails there first. Reports are left out: a test run must not write to Sentry.
 */
export function policyForTests(config) {
  const strictest = policiesOf(config).filter((p) => !scriptSources(p).some((s) => s.includes('vercel.live')));
  if (strictest.length !== 1) throw new Error(`expected one production Content-Security-Policy in vercel.json, found ${strictest.length}`);
  return strictest[0].split(';').map((d) => d.trim()).filter((d) => d && !/^report-(?:uri|to)\b/.test(d)).join('; ');
}

/** What in this page the policies would block. Plain sentences; empty when the page is fine. */
export function blockedIn(html, policies) {
  const problems = [];
  for (const body of inlineScripts(html)) {
    const hash = hashSource(body);
    if (policies.every((p) => scriptSources(p).includes(hash))) continue;
    problems.push(`an inline script is not in script-src: add ${hash} to every Content-Security-Policy in vercel.json, or move it to a file (it starts "${body.trim().slice(0, 60)}")`);
  }
  const markup = html.replace(SCRIPT_RE, '').replace(/<style\b[\s\S]*?<\/style\s*>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  if (/<[a-z][^>]*\son[a-z]+\s*=/i.test(markup)) problems.push('an on...= attribute in the HTML will not run: use addEventListener in a script');
  if (/\b(?:href|src|action)\s*=\s*["']?\s*javascript:/i.test(markup)) problems.push('a javascript: address in the HTML will not run');
  return problems;
}
