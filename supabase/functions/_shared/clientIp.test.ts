/**
 * Tests for the client address helper and the per-address limit (security gap A, migration 370). Run from the repo root:
 *   node --experimental-transform-types --no-warnings --test supabase/functions/_shared/clientIp.test.ts
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { addressScope, clientAddress, passwordAddressKey, hashedKey, networkScope, signInAddressKey, signedInAddressKey } from './clientIp.ts';
import { IP_RATE_LIMITS, RATE_LIMITS, spendRateWithAddress } from '../api/ops.ts';
import type { Db } from '../api/core.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/;

test('reads cf-connecting-ip first, then the first x-forwarded-for entry', () => {
  assert.equal(clientAddress(new Headers({ 'cf-connecting-ip': ' 1.2.3.4 ', 'x-forwarded-for': '9.9.9.9' })), '1.2.3.4');
  assert.equal(clientAddress(new Headers({ 'x-forwarded-for': '5.6.7.8, 9.9.9.9' })), '5.6.7.8');
  assert.equal(clientAddress(new Headers()), '');
});

test('never reads the headers a caller can set freely', () => {
  const spoofed = new Headers({
    'cf-connecting-ip': '1.2.3.4',
    'true-client-ip': '6.6.6.6',
    'x-real-ip': '6.6.6.6',
    forwarded: 'for=6.6.6.6',
    'x-client-ip': '6.6.6.6',
  });
  assert.equal(clientAddress(spoofed), '1.2.3.4');
  // With no platform header at all, the spoofable ones still do not count.
  assert.equal(clientAddress(new Headers({ 'true-client-ip': '6.6.6.6', 'x-real-ip': '6.6.6.6', forwarded: 'for=6.6.6.6' })), '');
});

test('IPv6 counts by /64 and /48; mapped IPv4 counts as IPv4', () => {
  assert.equal(addressScope('2001:db8:1:2:aaaa::1'), addressScope('2001:db8:1:2:bbbb::9'));
  assert.notEqual(addressScope('2001:db8:1:2::1'), addressScope('2001:db8:1:3::1'));
  assert.equal(addressScope('::ffff:10.0.0.1'), '10.0.0.1');
  assert.equal(networkScope('203.0.113.7'), '203.0.113.0/24');
  assert.equal(networkScope('2001:db8:1:2::1'), '2001:db8:1::/48');
});

test('the keyed hash is stable, uuid-shaped, differs by secret, and is not the plain hash', async () => {
  const a = await hashedKey('user-ip|203.0.113.7', 's1');
  assert.match(a, UUID);
  assert.equal(await hashedKey('user-ip|203.0.113.7', 's1'), a);
  assert.notEqual(await hashedKey('user-ip|203.0.113.7', 's2'), a);
  assert.notEqual(await hashedKey('user-ip|203.0.113.7'), a);
  assert.notEqual(await hashedKey('user-ip|203.0.113.8', 's1'), a);
  // The address itself never appears in the key.
  assert.ok(!a.includes('203'));
});

test('a signed-in address key: one per /64, none when no address is known', async () => {
  const k = await signedInAddressKey('2001:db8:1:2::1', 'secret');
  assert.match(k ?? '', UUID);
  assert.equal(await signedInAddressKey('2001:db8:1:2::ffff', 'secret'), k);
  assert.equal(await signedInAddressKey('', 'secret'), null);
  assert.equal(await signedInAddressKey('   ', 'secret'), null);
});

test('the address limits: four people worth of reads and writes, three of uploads', () => {
  assert.equal(IP_RATE_LIMITS.read, RATE_LIMITS.read * 4);
  assert.equal(IP_RATE_LIMITS.write, RATE_LIMITS.write * 4);
  assert.equal(IP_RATE_LIMITS.upload, RATE_LIMITS.upload * 3);
  for (const b of ['read', 'write', 'upload'] as const) assert.ok(IP_RATE_LIMITS[b] > RATE_LIMITS[b]);
});

type Call = { fn: string; args: Record<string, unknown> };
function fakeDb(answers: Record<string, { data: unknown; error: { message: string; code?: string } | null }>, calls: Call[]): Db {
  return {
    rpc: (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return Promise.resolve(answers[fn] ?? { data: null, error: { message: 'no answer' } });
    },
  } as unknown as Db;
}

test('one database call carries both limits', async () => {
  const calls: Call[] = [];
  const db = fakeDb({ api_rate_spend_ip: { data: 'ok', error: null } }, calls);
  const r = await spendRateWithAddress(db, 'u1', 'k1', 'write', 3);
  assert.deepEqual(r, { verdict: 'ok', error: null });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    fn: 'api_rate_spend_ip',
    args: { p_user: 'u1', p_bucket: 'write', p_limit: 60, p_cost: 3, p_ip: 'k1', p_ip_limit: 240 },
  });
});

test('passes on which limit refused', async () => {
  for (const v of ['user', 'ip'] as const) {
    const r = await spendRateWithAddress(fakeDb({ api_rate_spend_ip: { data: v, error: null } }, []), 'u', 'k', 'read', 1);
    assert.equal(r.verdict, v);
  }
});

test('falls back to the person limit alone while migration 370 is missing', async () => {
  const calls: Call[] = [];
  const db = fakeDb({
    api_rate_spend_ip: { data: null, error: { message: 'Could not find the function public.api_rate_spend_ip', code: 'PGRST202' } },
    api_rate_spend: { data: false, error: null },
  }, calls);
  const r = await spendRateWithAddress(db, 'u', 'k', 'read', 1);
  assert.deepEqual(r, { verdict: 'user', error: null });
  assert.deepEqual(calls.map((c) => c.fn), ['api_rate_spend_ip', 'api_rate_spend']);
});

test('no address key: the old person-only call, nothing else', async () => {
  const calls: Call[] = [];
  const r = await spendRateWithAddress(fakeDb({ api_rate_spend: { data: true, error: null } }, calls), 'u', null, 'upload', 1);
  assert.deepEqual(r, { verdict: 'ok', error: null });
  assert.deepEqual(calls.map((c) => c.fn), ['api_rate_spend']);
});

test('any other error is handed back (the api lets the call through and logs it, as before)', async () => {
  const calls: Call[] = [];
  const db = fakeDb({ api_rate_spend_ip: { data: null, error: { message: 'timeout', code: '57014' } } }, calls);
  const r = await spendRateWithAddress(db, 'u', 'k', 'read', 1);
  assert.equal(r.verdict, null);
  assert.equal(r.error?.message, 'timeout');
  assert.equal(calls.length, 1);
  const odd = await spendRateWithAddress(fakeDb({ api_rate_spend_ip: { data: 42, error: null } }, []), 'u', 'k', 'read', 1);
  assert.equal(odd.verdict, null);
});

test('sign-in address keys: hashed, IPv6 by /64, labels kept apart, never the address (migration 373)', async () => {
  const a = await signInAddressKey('auth-send', '2001:db8:1:2:aaaa::1', 's');
  assert.match(a, UUID);
  assert.ok(!a.includes('2001'));
  // A phone line rotating inside its /64 keeps one budget.
  assert.equal(await signInAddressKey('auth-send', '2001:db8:1:2:bbbb::9', 's'), a);
  assert.notEqual(await signInAddressKey('auth-send', '2001:db8:1:3::1', 's'), a);
  // Different labels and the api's own keys never meet.
  assert.notEqual(await signInAddressKey('wa-start', '2001:db8:1:2:aaaa::1', 's'), a);
  assert.notEqual(await signedInAddressKey('2001:db8:1:2:aaaa::1', 's'), a);
  // Keyed: another secret gives another key.
  assert.notEqual(await signInAddressKey('auth-send', '2001:db8:1:2:aaaa::1', 't'), a);
  // No address: one shared budget, as before.
  assert.equal(await signInAddressKey('auth-send', '', 's'), await hashedKey('auth-send|unknown', 's'));
});

test('password lockout key: an IPv4 address or an IPv6 /64, hashed; null without one', async () => {
  const k = await passwordAddressKey('pw-ip', ' 203.0.113.5 ', 's');
  assert.match(k ?? '', UUID);
  assert.equal(k, await passwordAddressKey('pw-ip', '203.0.113.5', 's'));
  // An IPv4 address keeps the key it had before 412, so its counts carry on.
  assert.equal(k, await hashedKey('pw-ip|203.0.113.5', 's'));
  assert.equal(await passwordAddressKey('pw-ip', '2001:db8::1', 's'), await passwordAddressKey('pw-ip', '2001:db8::2', 's'));
  assert.notEqual(await passwordAddressKey('pw-ip', '2001:db8::1', 's'), await passwordAddressKey('pw-ip', '2001:db8:0:1::1', 's'));
  assert.equal(await passwordAddressKey('pw-ip', null, 's'), null);
  assert.equal(await passwordAddressKey('pw-ip', '  ', 's'), null);
});
