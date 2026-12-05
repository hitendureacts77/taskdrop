// Full app review D15: runs the service worker's own code (as served) against fake requests, caches and network.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { CACHE_PREFIX, PRECACHE, buildVersion, serviceWorkerSource } from './service-worker.mjs';

const ORIGIN = 'https://taskdrop.in';

/** A worker started in a fake browser. `online` decides whether the network answers. */
function startWorker(version, { online = true, oldCaches = [], redirectOffline = false } = {}) {
  const listeners = {};
  const stores = new Map(oldCaches.map((k) => [k, new Map()]));
  const fetched = [];
  const state = { online, skipped: false, claimed: false };
  const cacheFor = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    const key = (r) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).href;
    return {
      match: async (r) => m.get(key(r))?.clone(),
      put: async (r, res) => void m.set(key(r), res),
      addAll: async (list) => {
        for (const r of list) m.set(key(r), await sandbox.fetch(r));
      },
    };
  };
  const sandbox = {
    URL,
    Request: class extends Request {
      constructor(input, init) {
        super(new URL(input, ORIGIN), init);
      }
    },
    Response,
    Promise,
    self: {
      location: new URL(ORIGIN + '/sw.js'),
      addEventListener: (type, fn) => (listeners[type] = fn),
      skipWaiting: async () => void (state.skipped = true),
      clients: { claim: async () => void (state.claimed = true) },
    },
    caches: {
      open: async (name) => cacheFor(name),
      keys: async () => [...stores.keys()],
      delete: async (name) => stores.delete(name),
    },
    fetch: async (r) => {
      const url = typeof r === 'string' ? new URL(r, ORIGIN).href : r.url;
      fetched.push(url);
      if (!state.online) throw new TypeError('Failed to fetch');
      const res = new Response(`network ${url}`, { status: 200 });
      Object.defineProperty(res, 'type', { value: 'basic' });
      // Cloudflare sends /offline.html on to /offline (html_handling); the answer is then marked redirected.
      if (redirectOffline && url.endsWith('/offline.html')) Object.defineProperty(res, 'redirected', { value: true });
      return res;
    },
  };
  vm.runInNewContext(serviceWorkerSource(version), sandbox);
  const run = async (type, extra = {}) => {
    let waited = Promise.resolve();
    let answer;
    listeners[type]({ ...extra, waitUntil: (p) => (waited = p), respondWith: (p) => (answer = p) });
    await waited;
    return answer;
  };
  const request = (path, init = {}) => {
    const req = new Request(new URL(path, ORIGIN), { method: init.method ?? 'GET' });
    // A navigation's mode cannot be set on a Request built in Node, so it is given beside it.
    return Object.defineProperty(req, 'mode', { value: init.mode ?? 'cors' });
  };
  return { run, request, stores, fetched, state };
}

test('installing fetches the offline page and its icon, and takes over at once', async () => {
  const w = startWorker('ver1');
  await w.run('install');
  assert.deepEqual([...w.stores.get(CACHE_PREFIX + 'ver1').keys()].sort(), PRECACHE.map((p) => ORIGIN + p).sort());
  assert.equal(w.state.skipped, true);
});

test('on Cloudflare the offline page arrives redirected, and a plain copy is kept for page loads', async () => {
  const w = startWorker('ver1', { redirectOffline: true });
  await w.run('install');
  w.state.online = false;
  const res = await w.run('fetch', { request: w.request('/task/abc', { mode: 'navigate' }) });
  assert.equal(res.redirected, false);
  assert.equal(await res.text(), `network ${ORIGIN}/offline.html`);
});

test('a new deploy deletes every older shell cache, and leaves other caches alone', async () => {
  const w = startWorker('ver2', { oldCaches: [CACHE_PREFIX + 'ver1', CACHE_PREFIX + 'ver0', 'someone-else'] });
  await w.run('install');
  await w.run('activate');
  assert.deepEqual([...w.stores.keys()].sort(), [CACHE_PREFIX + 'ver2', 'someone-else'].sort());
  assert.equal(w.state.claimed, true);
});

test('a page always comes from the network, so an open tab gets the new deploy on its next load', async () => {
  const w = startWorker('ver1');
  await w.run('install');
  for (const path of ['/', '/wallet', '/task/abc', '/hire-pay']) {
    const res = await w.run('fetch', { request: w.request(path, { mode: 'navigate' }) });
    assert.equal(await res.text(), `network ${ORIGIN}${path}`);
  }
  // The page is never stored.
  assert.equal([...w.stores.get(CACHE_PREFIX + 'ver1').keys()].some((k) => !PRECACHE.some((p) => k === ORIGIN + p)), false);
});

test('offline, a page gets the offline page', async () => {
  const w = startWorker('ver1');
  await w.run('install');
  w.state.online = false;
  const res = await w.run('fetch', { request: w.request('/wallet', { mode: 'navigate' }) });
  assert.equal(await res.text(), `network ${ORIGIN}/offline.html`);
});

test('the app shell files are kept; API data, other sites and writes are never touched', async () => {
  const w = startWorker('ver1');
  await w.run('install');
  const shell = '/_expo/static/js/web/entry-0123456789abcdef0123456789abcdef.js';
  await w.run('fetch', { request: w.request(shell) });
  assert.ok(w.stores.get(CACHE_PREFIX + 'ver1').has(ORIGIN + shell));
  w.state.online = false;
  const again = await w.run('fetch', { request: w.request(shell) });
  assert.equal(await again.text(), `network ${ORIGIN}${shell}`, 'served from the cache while offline');

  for (const r of [
    new Request('https://wjxvingpfbfvkfqhrguj.supabase.co/functions/v1/api'),
    new Request('https://api.razorpay.com/v1/orders'),
    w.request('/api/task-og?id=1'),
    w.request('/manifest.webmanifest'),
    w.request('/sw.js'),
    w.request('/assets/unhashed-logo.png'),
    w.request('/_expo/static/js/web/entry.js?x=1'),
    w.request('/_expo/static/js/web/entry.js', { method: 'POST' }),
  ]) {
    assert.equal(await w.run('fetch', { request: r }), undefined, r.url);
  }
});

test('the version decides the worker; a bad version is refused', () => {
  const a = buildVersion({ indexHtml: 'a', files: ['x.js', 'y.js'], offlineHtml: 'o' });
  assert.equal(a, buildVersion({ indexHtml: 'a', files: ['y.js', 'x.js'], offlineHtml: 'o' }), 'file order does not matter');
  assert.notEqual(a, buildVersion({ indexHtml: 'a', files: ['x.js', 'z.js'], offlineHtml: 'o' }));
  assert.notEqual(a, buildVersion({ indexHtml: 'a', files: ['x.js', 'y.js'], offlineHtml: 'o2' }));
  assert.match(serviceWorkerSource(a), new RegExp(`const VERSION = "${a}";`));
  assert.throws(() => serviceWorkerSource('"; evil()'), /bad service worker version/);
});
