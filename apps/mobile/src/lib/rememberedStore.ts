/**
 * A key-value store that keeps what it read or wrote in memory, so the same key is read from the slow store once.
 *
 * Why (4 Dec 2026 video notes, worker task page and profile slow on Android): supabase-js reads the stored session
 * on every getSession(), and the app asks for it twice per server call (the signed-in check in data/api.ts and the
 * token supabase.functions.invoke attaches). On a phone that store is SecureStore: a session is 3 to 4 chunks, each a
 * Keystore decrypt, and every read waits its turn behind the others. A screen that opens with 5 calls made about 35
 * decrypts one after another, seconds of spinner while the server answered each call in about 100 ms, and the calls
 * trickled out too far apart to travel as one batch (lib/batcher.ts).
 *
 * The session is already in JavaScript memory inside supabase-js, so keeping the stored string here exposes nothing
 * new. Writes and removals still reach the real store, in order; only reads are served from memory. One app process
 * owns the session (no background JS task writes it), so the memory copy cannot go stale behind its back.
 * The store underneath must run its calls one at a time (lib/inOrder.ts), or an old read could be kept.
 *
 * No React Native imports, so this is tested from Node.
 */
export type AsyncKeyStore = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

export function rememberedStore(store: AsyncKeyStore): AsyncKeyStore {
  // A key present here is known: its value, or null for "nothing stored".
  const known = new Map<string, string | null>();
  // One read per key at a time: callers that arrive while it is running share it.
  const reading = new Map<string, Promise<string | null>>();

  return {
    getItem(key) {
      if (known.has(key)) return Promise.resolve(known.get(key) ?? null);
      const running = reading.get(key);
      if (running) return running;
      const read: Promise<string | null> = store.getItem(key).then(
        (value) => {
          if (reading.get(key) === read) reading.delete(key);
          // A write or removal made while this read ran is newer than what it found.
          if (!known.has(key)) known.set(key, value);
          return known.get(key) ?? null;
        },
        (e: unknown) => {
          if (reading.get(key) === read) reading.delete(key);
          throw e;
        },
      );
      reading.set(key, read);
      return read;
    },
    setItem(key, value) {
      known.set(key, value);
      reading.delete(key);
      // A failed write leaves the real store unknown: the next read asks it again.
      return store.setItem(key, value).catch((e: unknown) => {
        if (known.get(key) === value) known.delete(key);
        throw e;
      });
    },
    removeItem(key) {
      known.set(key, null);
      reading.delete(key);
      return store.removeItem(key).catch((e: unknown) => {
        if (known.get(key) === null) known.delete(key);
        throw e;
      });
    },
  };
}
