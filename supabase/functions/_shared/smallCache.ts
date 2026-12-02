// A small cache in an Edge Function instance's memory, for answers that are cheap to lose: each instance has its
// own, and it is gone when the instance is recycled. Every entry has a keep-time, and the cache has a size cap.
// Keys come from cacheKey (a hash), so no typed words, account ids or points are held as keys.

export class SmallCache<V> {
  private entries = new Map<string, { value: V; until: number }>();
  private max: number;
  private keepMs: number;
  private now: () => number;

  constructor(max: number, keepMs: number, now: () => number = Date.now) {
    this.max = max;
    this.keepMs = keepMs;
    this.now = now;
  }

  get size(): number {
    return this.entries.size;
  }

  get(key: string): V | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    this.entries.delete(key);
    if (this.now() >= hit.until) return undefined;
    // Back in at the end, so what is asked for often is the last to be dropped.
    this.entries.set(key, hit);
    return hit.value;
  }

  set(key: string, value: V): void {
    this.entries.delete(key);
    while (this.entries.size >= this.max) this.entries.delete(this.entries.keys().next().value as string);
    this.entries.set(key, { value, until: this.now() + this.keepMs });
  }

  clear(): void {
    this.entries.clear();
  }
}

/** SHA-256 (hex) of the parts of a question: equal questions give equal keys, and the key does not spell them out. */
export async function cacheKey(parts: unknown[]): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(parts))));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
