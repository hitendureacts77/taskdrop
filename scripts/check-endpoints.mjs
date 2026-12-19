#!/usr/bin/env node
/**
 * Every server function has a lock and a limit, or a written reason (task 2.13 part A).
 *
 * Each folder in supabase/functions is a door anyone on the internet can knock on. This lists
 * them and puts each in one of four kinds. A function on none of them fails `npm test`, so a new
 * door cannot be merged until somebody decides what protects it:
 *
 *   login       checks the signed-in caller AND counts a hit per person (the shared limiter)
 *   login+guest login, plus the no-account door (guest mode, design D15): guests are only the exact public key,
 *               their reads have their own cost-weighted limit that fails bounded, and the tests that keep every
 *               guest operation a read are still there (hunt round 2, H66); signed-in calls are also limited per
 *               network address (api_rate_spend_ip, migration 370), so many accounts from one machine share a budget
 *   own-limits  public because it is how people sign in, or a form for visitors (area-request); limits by phone
 *               number and network address, or by network address alone
 *   signature   public because a provider calls it (or the app, without a session); checks the signature or signing key
 *   public      open on purpose, with the reason written below
 *
 * Every function, whatever its kind: never read the caller's address from a header the caller can set freely
 * (true-client-ip, x-real-ip, x-client-ip, forwarded). Use supabase/functions/_shared/clientIp.ts.
 *
 *   node scripts/check-endpoints.mjs      prints every problem, exit 1 if there is one
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** @type {Record<string, { kind: 'login' | 'login+guest' | 'own-limits' | 'signature' | 'public', why?: string }>} */
export const FUNCTIONS = {
  api: { kind: 'login+guest' },
  razorpay: { kind: 'login' },
  money: { kind: 'login' },
  'places-search': { kind: 'login' },
  'ai-helper': { kind: 'login' },
  'phone-auth': { kind: 'own-limits' },
  'password-auth': { kind: 'own-limits' },
  'razorpay-webhook': { kind: 'signature' },
  'money-webhook': { kind: 'signature' },
  inngest: { kind: 'signature' },
  'whatsapp-webhook': { kind: 'signature' },
  'photo-upload': { kind: 'signature' },
  'area-request': { kind: 'own-limits' },
  'app-config': { kind: 'public', why: 'tells the app what the admin switched (maintenance, minimum version, banner); read before sign-in and holds nothing secret' },
  'app-media': { kind: 'public', why: 'the onboarding demo videos, played before sign-in; only redirects to a signed link (at most an hour) for a fixed list of file names in the private app-media bucket, holds no secret' },
  'app-download': { kind: 'public', why: 'the website Download button (and QR) for visitors with no account; only redirects to the newest build under https://expo.dev/artifacts/, caches 60 s, holds no secret' },
};

// checkCaller (supabase/functions/_shared/caller.ts, full app review F3) asks the auth service AND counts the
// per-person limit (its rate argument is required), so it counts as both.
const LOGIN = /\bauth\s*\.\s*(getUser|getClaims)\s*\(|\bcheckCaller\s*\(/;
const LIMIT = /_shared\/rateLimit|\bcheckCaller\s*\(|\bapi_rate_(hit|spend)\b|\btake_places_(quota|search)\b/;
const OWN_LIMIT = /\bhit_auth_send_ip\b|\btake_password_attempt\b|\bawait allowed\(admin\b/;
const SIGNATURE = /x-razorpay-signature|INNGEST_SIGNING_KEY|handleWebhook\s*\(|x-hub-signature-256|\buploadPlace\s*\(/;

/** What the no-account door must keep (supabase/functions/api/guest.ts, migration 154). */
export const GUEST_DOOR = [
  [/\bisGuestToken\s*\(/, 'guests must be recognised only as the exact public key with nobody behind it (isGuestToken)'],
  [/\bapi_guest_spend\b/, 'no guest limit per network address and for all guests together (api_guest_spend)'],
  [/\bGuestLocalLimit\b/, 'the guest limit must fail bounded, not open, when the counter is down (GuestLocalLimit)'],
];
/** What the signed-in door must keep besides the per-person limit (security gap A, migration 370). */
export const ADDRESS_LIMIT = [
  [/\bapi_rate_spend_ip\b/, 'no per-address limit for signed-in calls (api_rate_spend_ip, migration 370)'],
];
/** Address headers a caller can set to anything: a limit keyed on them can be dodged, or pinned on someone else. */
export const SPOOFABLE_ADDRESS = /\.get\(\s*["'`](true-client-ip|x-real-ip|x-client-ip|forwarded)["'`]/i;
/** The tests that keep the guest door to reads only, by name (supabase/functions/api/api.test.ts). */
export const GUEST_TESTS = [
  'guest: every guest operation is a read on the server',
  "guest: the app's account and quiet write lists are exactly the server's writes, with no overlap",
  'guest: a write or an unknown name answers NEEDS_ACCOUNT and never touches the database',
];

/**
 * Problems with one function.
 * @param {string} name the folder name
 * @param {string} text all of the function's own source, joined
 * @param {string} config the text of supabase/config.toml
 * @param {string} [tests] the function's own test files, joined (for login+guest)
 */
export function problemsFor(name, text, config, tests = '') {
  const door = FUNCTIONS[name];
  if (!door) return [`${name}: is not on the list in scripts/check-endpoints.mjs. Add it as login, own-limits, signature or public (with a reason)`];
  const out = [];
  if (SPOOFABLE_ADDRESS.test(text)) out.push(`${name}: reads the caller's address from a header the caller can set (use _shared/clientIp.ts)`);
  const publicInConfig = new RegExp(`\\[functions\\.${name}\\][^\\[]*verify_jwt\\s*=\\s*false`).test(config);
  if (door.kind === 'login' || door.kind === 'login+guest') {
    if (!LOGIN.test(text)) out.push(`${name}: no check of the signed-in caller (auth.getUser / getClaims)`);
    if (!LIMIT.test(text)) out.push(`${name}: no per-person limit (use _shared/rateLimit.ts)`);
    if (publicInConfig) out.push(`${name}: marked verify_jwt = false in supabase/config.toml but listed as login`);
    if (door.kind === 'login+guest') {
      for (const [re, why] of GUEST_DOOR) if (!re.test(text)) out.push(`${name}: ${why}`);
      for (const [re, why] of ADDRESS_LIMIT) if (!re.test(text)) out.push(`${name}: ${why}`);
      for (const title of GUEST_TESTS) if (!tests.includes(title)) out.push(`${name}: the guest test "${title}" is missing`);
    }
  } else {
    // These callers hold no Supabase login, so a new project must start with the platform check off (H73, task 2.18).
    if (!publicInConfig) out.push(`${name}: needs verify_jwt = false in supabase/config.toml, or its callers are refused`);
    if (door.kind === 'own-limits') {
      if (!OWN_LIMIT.test(text)) out.push(`${name}: no limit by phone number or network address`);
    } else if (door.kind === 'signature') {
      if (!SIGNATURE.test(text)) out.push(`${name}: no check of the provider's signature or signing key`);
    } else if (!door.why) {
      out.push(`${name}: marked public with no reason`);
    }
  }
  return out;
}

const SOURCE = /\.(ts|tsx|js|mjs)$/;
const TEST = /\.test\.[jt]s$/;

/** One function's own source files, tests left out (or only its tests), joined. */
export function functionText(dir, onlyTests = false) {
  const parts = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (SOURCE.test(f) && TEST.test(f) === onlyTests) parts.push(readFileSync(p, 'utf8'));
    }
  };
  walk(dir);
  return parts.join('\n');
}

/** Problems across every function folder, including a listed one that no longer exists. */
export function scanFunctions(functionsDir, config) {
  const names = readdirSync(functionsDir).filter((n) => !n.startsWith('_') && statSync(join(functionsDir, n)).isDirectory());
  const out = names.flatMap((n) => problemsFor(n, functionText(join(functionsDir, n)), config, functionText(join(functionsDir, n), true)));
  for (const n of Object.keys(FUNCTIONS)) {
    if (!names.includes(n)) out.push(`${n}: is on the list but the function no longer exists. Remove it from scripts/check-endpoints.mjs`);
  }
  return out;
}

const HERE = dirname(fileURLToPath(import.meta.url));
export const FUNCTIONS_DIR = resolve(HERE, '../supabase/functions');
export const CONFIG_FILE = resolve(HERE, '../supabase/config.toml');
export const readConfig = () => (existsSync(CONFIG_FILE) ? readFileSync(CONFIG_FILE, 'utf8') : '');

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = scanFunctions(FUNCTIONS_DIR, readConfig());
  for (const p of problems) console.log(p);
  console.log(problems.length ? `\n${problems.length} problem(s).` : 'Every server function has a lock and a limit, or a written reason.');
  process.exit(problems.length ? 1 : 0);
}
