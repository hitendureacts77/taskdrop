// node --experimental-strip-types --test apps/mobile/src/lib/googleRedirect.test.ts
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { captureGoogleReturn, readGoogleReturn, startGoogleRedirect, takeGoogleReturn } from './googleRedirect.ts';

const pending = JSON.stringify({ state: 's1', nonce: 'n1', at: 1_000 });

test('a matching answer gives the token and the raw nonce', () => {
  assert.deepEqual(readGoogleReturn('#state=s1&id_token=tok', pending, 2_000), { idToken: 'tok', nonce: 'n1' });
});

test('an answer this tab did not ask for never signs in', () => {
  const refused = { error: 'state' };
  assert.deepEqual(readGoogleReturn('#state=other&id_token=tok', pending, 2_000), refused);
  assert.deepEqual(readGoogleReturn('#state=s1&id_token=tok', null, 2_000), refused);
  assert.deepEqual(readGoogleReturn('#id_token=tok', pending, 2_000), refused);
  assert.deepEqual(readGoogleReturn('#state=s1&id_token=tok', 'not json', 2_000), refused);
  assert.equal(readGoogleReturn('#section-2', pending, 2_000), null);
});

test('errors and late answers are reported, never signed in', () => {
  assert.deepEqual(readGoogleReturn('#state=s1&error=access_denied', pending, 2_000), { error: 'access_denied' });
  assert.deepEqual(readGoogleReturn('#state=s1&id_token=tok', pending, 1_000 + 11 * 60 * 1000), { error: 'expired' });
});

function fakeWindow(hash = '') {
  const store = new Map<string, string>();
  const went: string[] = [];
  const replaced: string[] = [];
  const win = {
    location: { origin: 'https://taskdrop.in', pathname: '/', search: '', hash, assign: (u: string) => went.push(u) },
    history: { state: null, replaceState: (_s: unknown, _t: string, url: string) => replaced.push(url) },
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  };
  (globalThis as { window?: unknown }).window = win;
  return { win, store, went, replaced };
}

test('with no client id nothing happens, so the Supabase redirect is used', async () => {
  const { went } = fakeWindow();
  assert.equal(await startGoogleRedirect(''), false);
  assert.equal(went.length, 0);
});

test('out to Google and back: the hash of the nonce goes out, the token is scrubbed and taken once', async () => {
  const { win, store, went, replaced } = fakeWindow();
  assert.equal(await startGoogleRedirect('client-1'), true);
  const asked = new URL(went[0]);
  const saved = JSON.parse(store.get('td:google-oidc')!) as { state: string; nonce: string };
  assert.equal(asked.origin, 'https://accounts.google.com');
  assert.equal(asked.searchParams.get('redirect_uri'), 'https://taskdrop.in/');
  assert.equal(asked.searchParams.get('response_type'), 'id_token');
  assert.equal(asked.searchParams.get('state'), saved.state);
  assert.equal(asked.searchParams.get('nonce'), createHash('sha256').update(saved.nonce).digest('hex'));

  win.location.hash = `#state=${saved.state}&id_token=tok`;
  captureGoogleReturn();
  assert.deepEqual(replaced, ['/']);
  assert.equal(store.has('td:google-oidc'), false);
  assert.deepEqual(takeGoogleReturn(), { idToken: 'tok', nonce: saved.nonce });
  assert.equal(takeGoogleReturn(), null);
});

test('a made-up return link is scrubbed and refused', () => {
  const { replaced } = fakeWindow('#state=x&id_token=attacker');
  captureGoogleReturn();
  assert.deepEqual(replaced, ['/']);
  assert.deepEqual(takeGoogleReturn(), { error: 'state' });
});
