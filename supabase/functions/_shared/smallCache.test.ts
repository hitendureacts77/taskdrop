// node --experimental-transform-types --no-warnings --test supabase/functions/_shared/smallCache.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { SmallCache, cacheKey } from "./smallCache.ts";

test("an entry lasts its keep-time and no longer", () => {
  let now = 100;
  const c = new SmallCache<string>(10, 1_000, () => now);
  c.set("a", "one");
  now = 1_099;
  assert.equal(c.get("a"), "one");
  now = 1_100;
  assert.equal(c.get("a"), undefined);
  assert.equal(c.size, 0);
});

test("full: the entry asked for longest ago goes first", () => {
  const c = new SmallCache<number>(2, 1_000);
  c.set("a", 1);
  c.set("b", 2);
  assert.equal(c.get("a"), 1);
  c.set("c", 3);
  assert.equal(c.size, 2);
  assert.equal(c.get("b"), undefined);
  assert.equal(c.get("a"), 1);
  assert.equal(c.get("c"), 3);
});

test("a key is a hash: equal parts give equal keys, and the words are not in it", async () => {
  const a = await cacheKey(["madhapur", null, 1]);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, await cacheKey(["madhapur", null, 1]));
  assert.notEqual(a, await cacheKey(["madhapur", "x", 1]));
  assert.ok(!a.includes("madhapur"));
});
