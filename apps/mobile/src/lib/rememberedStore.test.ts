import test from 'node:test';
import assert from 'node:assert/strict';
import { rememberedStore, type AsyncKeyStore } from './rememberedStore.ts';

/** A slow store that counts its reads, like SecureStore on a phone. */
function slowStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const counts = { reads: 0, writes: 0, removes: 0 };
  const wait = () => new Promise<void>((r) => setTimeout(r, 5));
  const store: AsyncKeyStore = {
    async getItem(k) {
      counts.reads += 1;
      await wait();
      return data.get(k) ?? null;
    },
    async setItem(k, v) {
      counts.writes += 1;
      await wait();
      data.set(k, v);
    },
    async removeItem(k) {
      counts.removes += 1;
      await wait();
      data.delete(k);
    },
  };
  return { store, data, counts };
}

test('the session is read from the slow store once, however many calls ask for it at once or later', async () => {
  const { store, counts } = slowStore({ session: 'token-1' });
  const s = rememberedStore(store);
  // A screen opening with five server calls asks for the session ten times.
  const all = await Promise.all(Array.from({ length: 10 }, () => s.getItem('session')));
  assert.deepEqual(new Set(all), new Set(['token-1']));
  assert.equal(await s.getItem('session'), 'token-1');
  assert.equal(counts.reads, 1);
});

test('a write is seen by the next read straight away and still reaches the real store', async () => {
  const { store, data, counts } = slowStore({ session: 'old' });
  const s = rememberedStore(store);
  assert.equal(await s.getItem('session'), 'old');
  const writing = s.setItem('session', 'new');
  assert.equal(await s.getItem('session'), 'new');
  await writing;
  assert.equal(data.get('session'), 'new');
  assert.equal(counts.reads, 1);
});

test('a write made while the first read runs wins over what that read found', async () => {
  const { store } = slowStore({ session: 'old' });
  const s = rememberedStore(store);
  const reading = s.getItem('session');
  await s.setItem('session', 'new');
  assert.equal(await reading, 'new');
  assert.equal(await s.getItem('session'), 'new');
});

test('signed out: a removal reads back as nothing without asking the store', async () => {
  const { store, data, counts } = slowStore({ session: 'token' });
  const s = rememberedStore(store);
  await s.getItem('session');
  await s.removeItem('session');
  assert.equal(await s.getItem('session'), null);
  assert.equal(data.has('session'), false);
  assert.equal(counts.reads, 1);
});

test('nothing stored is remembered too, and a failed read is asked again next time', async () => {
  const { store, counts } = slowStore();
  const s = rememberedStore(store);
  assert.equal(await s.getItem('session'), null);
  assert.equal(await s.getItem('session'), null);
  assert.equal(counts.reads, 1);

  let fail = true;
  const flaky: AsyncKeyStore = {
    ...store,
    getItem: async (k) => {
      if (fail) throw new Error('keystore busy');
      return store.getItem(k);
    },
  };
  const f = rememberedStore(flaky);
  await assert.rejects(f.getItem('session'), /keystore busy/);
  fail = false;
  assert.equal(await f.getItem('session'), null);
});

test('a failed write is not trusted: the next read asks the real store', async () => {
  const { store, counts } = slowStore({ session: 'old' });
  const s = rememberedStore({ ...store, setItem: async () => Promise.reject(new Error('disk full')) });
  await s.getItem('session');
  await assert.rejects(s.setItem('session', 'new'), /disk full/);
  assert.equal(await s.getItem('session'), 'old');
  assert.equal(counts.reads, 2);
});
