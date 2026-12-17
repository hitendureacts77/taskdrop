#!/usr/bin/env node
/**
 * Test logins (username + password) for the app and the admin panel, on staging and production.
 *
 *   node scripts/test-logins.mjs staging       create or refresh the staging test logins, then check them
 *   node scripts/test-logins.mjs production    the same on production
 *   node scripts/test-logins.mjs <env> --check only check that every test login signs in
 *
 * Accounts (same usernames on both databases, separate passwords):
 *   test_poster  app: posts tasks          test-poster@taskdrop.test
 *   test_worker  app: does tasks           test-worker@taskdrop.test
 *   test_admin   app + admin panel         test-admin@taskdrop.test (staff role: admin on staging, viewer on production)
 *
 * The repos are public, so passwords never go into git or the plan. The script keeps them in
 * .env.all-secrets (git-ignored) as TEST_LOGIN_<ENV>_<NAME>_PASSWORD, generating one the first time
 * and reusing it after that, so a re-run keeps the same passwords. Nothing secret is printed.
 *
 * The admin panel also needs test-admin@taskdrop.test in its ADMIN_EMAIL allowlist (Vercel), and the
 * check signs in through the panel's own /api/auth/password route when ADMIN_URL_<ENV> is reachable.
 */
import { randomInt } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENV = process.argv[2];
const CHECK_ONLY = process.argv.includes('--check');
if (ENV !== 'staging' && ENV !== 'production') {
  console.error('Usage: node scripts/test-logins.mjs staging|production [--check]');
  process.exit(2);
}

// From a git worktree, point SECRETS_FILE at the main checkout's .env.all-secrets.
const SECRETS = process.env.SECRETS_FILE || join(dirname(fileURLToPath(import.meta.url)), '..', '.env.all-secrets');
const raw = readFileSync(SECRETS, 'utf8');
const secret = (k) => {
  const m = raw.match(new RegExp(`^${k}=(.*)$`, 'm'));
  return m ? m[1].trim().replace(/^"(.*)"$/, '$1') : '';
};

const P = ENV === 'production' ? 'PROD_' : '';
const URL = ENV === 'production' ? secret('PROD_SUPABASE_URL') : secret('EXPO_PUBLIC_SUPABASE_URL');
const SERVICE = secret(`${P}SUPABASE_SERVICE_ROLE_KEY`);
const ANON = ENV === 'production' ? secret('PROD_SUPABASE_ANON_KEY') : secret('EXPO_PUBLIC_SUPABASE_ANON_KEY');
const ADMIN_URL = ENV === 'production' ? 'https://taskdrop-admin-production.vercel.app' : 'https://admin.taskdrop.in';
if (!URL || !SERVICE || !ANON) throw new Error(`Missing ${ENV} Supabase settings in .env.all-secrets`);

const ACCOUNTS = [
  { username: 'test_poster', email: 'test-poster@taskdrop.test', name: 'Test Poster', intent: 'post' },
  { username: 'test_worker', email: 'test-worker@taskdrop.test', name: 'Test Worker', intent: 'earn' },
  { username: 'test_admin', email: 'test-admin@taskdrop.test', name: 'Test Admin', intent: 'both', staff: ENV === 'production' ? 'viewer' : 'admin' },
];

const pwKey = (a) => `TEST_LOGIN_${ENV.toUpperCase()}_${a.username.replace('test_', '').toUpperCase()}_PASSWORD`;

/** 20 characters from letters, digits and - _ . so the line is safe in an env file and in a URL-less JSON body. */
function newPassword() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_.';
  let s = '';
  while (!(/[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s) && /[-_.]/.test(s))) {
    s = Array.from({ length: 20 }, () => abc[randomInt(abc.length)]).join('');
  }
  return s;
}

let file = raw;
function passwordFor(a) {
  const k = pwKey(a);
  const have = secret(k) || (file.match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1] ?? '');
  if (have) return have;
  if (CHECK_ONLY) throw new Error(`${k} is not in .env.all-secrets: run without --check first`);
  const pw = newPassword();
  if (!file.includes('# --- Test logins')) {
    file = file.replace(/\s*$/, '\n\n# --- Test logins (scripts/test-logins.mjs). Usernames are listed in docs/ULTIMATE_PLAN.md; passwords live only here.\n');
  }
  file = file.replace(/\s*$/, `\n${k}=${pw}\n`);
  writeFileSync(SECRETS, file);
  return pw;
}

const svc = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };

async function call(path, init = {}) {
  const res = await fetch(`${URL}${path}`, { ...init, headers: { ...svc, ...(init.headers ?? {}) } });
  const text = await res.text();
  let body;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body };
}
const must = (r, what) => {
  if (r.status >= 300) throw new Error(`${what}: HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body;
};

async function findUserId(email) {
  // Profiles do not hold the email; page through the auth users (small projects).
  for (let page = 1; page < 50; page++) {
    const r = must(await call(`/auth/v1/admin/users?page=${page}&per_page=1000`), 'list users');
    const users = r.users ?? [];
    const hit = users.find((u) => (u.email ?? '').toLowerCase() === email);
    if (hit) return hit;
    if (users.length < 1000) return null;
  }
  return null;
}

async function upsertAccount(a) {
  const password = passwordFor(a);
  const stamp = new Date().toISOString();
  let user = await findUserId(a.email);
  if (!user) {
    user = must(await call('/auth/v1/admin/users', {
      method: 'POST',
      body: JSON.stringify({ email: a.email, password, email_confirm: true, app_metadata: { password_set_at: stamp, test_login: true }, user_metadata: { display_name: a.name } }),
    }), `create ${a.username}`);
  } else {
    must(await call('/rest/v1/rpc/allow_password_change', { method: 'POST', body: JSON.stringify({ p_user: user.id }) }), `allow a new password for ${a.username}`); // 435
    must(await call(`/auth/v1/admin/users/${user.id}`, {
      method: 'PUT',
      body: JSON.stringify({ password, email_confirm: true, ban_duration: 'none', app_metadata: { ...(user.app_metadata ?? {}), password_set_at: stamp, test_login: true, password_form: 0 /* the typed password, until the sign-in below moves it (429) */ } }),
    }), `update ${a.username}`);
  }
  const id = user.id;

  // A passed age check first: finishing setup needs one (migration 082).
  must(await call('/rest/v1/age_checks?on_conflict=user_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ user_id: id, birth_date: '1995-01-15', passed: true, min_age: 18 }),
  }), `age check ${a.username}`);

  // The username must be free (another account may hold it).
  const taken = must(await call(`/rest/v1/profiles?select=id&username=eq.${a.username}`), 'username lookup');
  if (taken.length && taken[0].id !== id) throw new Error(`Username ${a.username} belongs to another account (${taken[0].id})`);

  must(await call(`/rest/v1/profiles?id=eq.${id}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      username: a.username,
      display_name: a.name,
      intent: a.intent,
      bio: 'Test login for checking the app (scripts/test-logins.mjs). Not a real person.',
      onboarded_at: stamp,
      worker_onboarded_at: stamp,
      loc_lat: 17.45,
      loc_lng: 78.39,
      loc_label: 'Hyderabad, Telangana',
      languages: ['English'],
      deleted_at: null,
    }),
  }), `profile ${a.username}`);

  for (const role of ['poster', 'worker', ...(a.staff ? ['admin'] : [])]) {
    must(await call('/rest/v1/user_roles?on_conflict=user_id,role', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: id, role }),
    }), `role ${role} ${a.username}`);
  }
  if (a.staff) {
    must(await call('/rest/v1/admin_staff?on_conflict=user_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: id, staff_role: a.staff, notify: false }),
    }), `staff ${a.username}`);
  }
  // Clear any lock from earlier failed tries, so the check below is a fair one.
  await call(`/rest/v1/password_attempts?username=eq.${a.username}&ok=eq.false`, { method: 'DELETE' });
  return id;
}

async function appSignIn(a) {
  const res = await fetch(`${URL}/functions/v1/password-auth`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: a.username, password: passwordFor(a) }),
  });
  const out = await res.json().catch(() => ({}));
  if (res.status !== 200 || !out.access_token) return `FAIL (${res.status} ${out.error ?? ''})`;
  // The session works: Supabase knows who it belongs to.
  const who = await fetch(`${URL}/auth/v1/user`, { headers: { apikey: ANON, Authorization: `Bearer ${out.access_token}` } });
  if (who.status !== 200) return `FAIL (session refused: ${who.status})`;
  // Setup finished, so the app opens on Home (onboarded_at is not readable with the person's own key).
  const me = must(await call(`/rest/v1/profiles?select=onboarded_at&username=eq.${a.username}`), 'profile read');
  return me?.[0]?.onboarded_at ? 'ok (signed in, set up)' : 'ok (signed in, but setup not finished)';
}

async function adminSignIn(a) {
  try {
    const res = await fetch(`${ADMIN_URL}/api/auth/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: a.username, password: passwordFor(a) }),
      redirect: 'manual',
    });
    const out = await res.json().catch(() => ({}));
    if (res.status !== 200 || out.ok === false) return `FAIL (${res.status} ${out.message ?? ''})`;
    const cookies = res.headers.getSetCookie?.() ?? [];
    const jar = cookies.map((c) => c.split(';')[0]).join('; ');
    const page = await fetch(`${ADMIN_URL}/`, { headers: { cookie: jar }, redirect: 'manual' });
    const where = page.headers.get('location') ?? '';
    if (page.status >= 300 && page.status < 400 && /login|not-authorized/.test(where)) return `FAIL (signed in, but the panel sent it to ${where})`;
    return `ok (signed in, panel home ${page.status})`;
  } catch (e) {
    return `not checked (${e.message})`;
  }
}

const switches = must(await call('/rest/v1/app_controls?select=signin_password&limit=1'), 'read sign-in switch');
console.log(`${ENV}: username + password sign-in switch is ${switches?.[0]?.signin_password ? 'ON' : 'OFF'}`);

if (!CHECK_ONLY) {
  for (const a of ACCOUNTS) {
    await upsertAccount(a);
    console.log(`  ready   ${a.username}${a.staff ? ` (admin panel, staff role ${a.staff})` : ''}`);
  }
}
let failed = 0;
for (const a of ACCOUNTS) {
  const app = await appSignIn(a);
  if (!app.startsWith('ok')) failed++;
  console.log(`  app     ${a.username.padEnd(12)} ${app}`);
  if (a.staff) {
    const adm = await adminSignIn(a);
    if (adm.startsWith('FAIL')) failed++;
    console.log(`  admin   ${a.username.padEnd(12)} ${adm}`);
  }
}
console.log(failed ? `${failed} check(s) failed` : 'All test logins work.');
process.exit(failed ? 1 : 0);
