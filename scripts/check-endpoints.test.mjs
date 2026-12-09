// node --test scripts/check-endpoints.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { FUNCTIONS_DIR, GUEST_TESTS, problemsFor, readConfig, scanFunctions } from './check-endpoints.mjs';

const config = '[functions.api]\nverify_jwt = true\n\n[functions.app-config]\nverify_jwt = false\n';

/** A config in which these functions have the platform login check off. */
const noLogin = (...names) => names.map((n) => `[functions.${n}]\nverify_jwt = false\n`).join('\n');

test('every server function today has a lock and a limit, or a reason', () => {
  assert.deepEqual(scanFunctions(FUNCTIONS_DIR, readConfig()), []);
});

test('a function that is on no list fails', () => {
  const p = problemsFor('brand-new', 'Deno.serve(() => new Response("hi"))', config);
  assert.equal(p.length, 1);
  assert.match(p[0], /not on the list/);
});

test('a login function needs the caller check and the limit', () => {
  const both = 'await admin.auth.getUser(jwt); import { withinRate } from "../_shared/rateLimit.ts";';
  assert.deepEqual(problemsFor('razorpay', both, config), []);
  assert.equal(problemsFor('razorpay', 'await admin.auth.getUser(jwt);', config).length, 1);
  assert.equal(problemsFor('razorpay', 'import { withinRate } from "../_shared/rateLimit.ts";', config).length, 1);
  assert.equal(problemsFor('razorpay', '', config).length, 2);
  // _shared/caller.ts asks the auth service and counts the per-person limit in one call (full app review F3).
  assert.deepEqual(problemsFor('razorpay', 'const caller = await checkCaller(admin, req, "razorpay", { bucket: "razorpay", perMinute: 10 });', config), []);
});

test('the places search keeps counting its quota', () => {
  assert.deepEqual(problemsFor('places-search', 'auth.getUser(); admin.rpc("take_places_quota")', config), []);
});

test('a door whose callers hold no login must say so in the config', () => {
  const signed = 'x-razorpay-signature';
  const open = '[functions.razorpay-webhook]\nverify_jwt = false\n';
  assert.deepEqual(problemsFor('razorpay-webhook', signed, open), []);
  const p = problemsFor('razorpay-webhook', signed, config);
  assert.equal(p.length, 1);
  assert.match(p[0], /verify_jwt = false/);
});

test('a login function may not be switched to public in the config', () => {
  const both = 'await admin.auth.getUser(jwt); api_rate_hit';
  assert.equal(problemsFor('places-search', both, '[functions.places-search]\nverify_jwt = false\n').length, 1);
  assert.deepEqual(problemsFor('places-search', both, config), []);
});

test('the api also keeps its guest door: exact public key, its own bounded limit, and the read-only tests', () => {
  const door = 'await db.auth.getClaims(jwt); api_rate_spend; rpc("api_rate_spend_ip"); isGuestToken(jwt, anonKey, c); rpc("api_guest_spend"); new GuestLocalLimit()';
  const tests = GUEST_TESTS.join('\n');
  assert.deepEqual(problemsFor('api', door, config, tests), []);
  assert.equal(problemsFor('api', door, '[functions.api]\nverify_jwt = false\n', tests).length, 1);
  assert.equal(problemsFor('api', door.replace('GuestLocalLimit', 'Nothing'), config, tests).length, 1, 'a limiter that fails open');
  assert.equal(problemsFor('api', door.replace('api_guest_spend', 'nothing'), config, tests).length, 1);
  assert.equal(problemsFor('api', door.replace('isGuestToken', 'anyToken'), config, tests).length, 1);
  assert.equal(problemsFor('api', door, config, tests.split('\n').slice(1).join('\n')).length, 1, 'a guest read-only test was removed');
  assert.equal(problemsFor('api', door, config).length, GUEST_TESTS.length);
});

test('the api keeps its per-address limit for signed-in calls (security gap A)', () => {
  const door = 'await db.auth.getClaims(jwt); api_rate_spend; rpc("api_rate_spend_ip"); isGuestToken(jwt, anonKey, c); rpc("api_guest_spend"); new GuestLocalLimit()';
  const tests = GUEST_TESTS.join('\n');
  assert.deepEqual(problemsFor('api', door, config, tests), []);
  const p = problemsFor('api', door.replace('api_rate_spend_ip', 'nothing'), config, tests);
  assert.equal(p.length, 1);
  assert.match(p[0], /per-address/);
});

test('no function reads the address from a header the caller can set', () => {
  const ok = 'await admin.auth.getUser(jwt); import { withinRate } from "../_shared/rateLimit.ts";';
  for (const h of ['true-client-ip', 'X-Real-IP', 'x-client-ip', 'forwarded']) {
    const p = problemsFor('razorpay', ok + ` req.headers.get("${h}")`, config);
    assert.equal(p.length, 1, h);
    assert.match(p[0], /can set/);
  }
  assert.deepEqual(problemsFor('razorpay', ok + ' req.headers.get("cf-connecting-ip"); req.headers.get("x-forwarded-for")', config), []);
});

test('a webhook needs its signature check', () => {
  assert.deepEqual(problemsFor('razorpay-webhook', 'req.headers.get("x-razorpay-signature")', noLogin('razorpay-webhook')), []);
  assert.equal(problemsFor('razorpay-webhook', 'return json({ ok: true })', noLogin('razorpay-webhook')).length, 1);
  assert.equal(problemsFor('inngest', 'serve({ client })', noLogin('inngest')).length, 1);
});

test('the sign-in functions need their own limits', () => {
  assert.deepEqual(problemsFor('phone-auth', 'admin.rpc("hit_auth_send_ip")', noLogin('phone-auth')), []);
  assert.equal(problemsFor('password-auth', 'signIn()', noLogin('password-auth')).length, 1);
});
