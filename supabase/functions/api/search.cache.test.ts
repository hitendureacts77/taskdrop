// The reuse of ranked ids and of fingerprints (full app review, F9).
// node --experimental-transform-types --no-warnings --test supabase/functions/api/search.cache.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { RESULTS_KEEP_MS, SEMANTIC_MIN, type RankArgs, embed, fillEmbeddings, rankedSearch, setEmbedder, setResultCache } from "./search.ts";

const VECTOR = Array.from({ length: 384 }, () => 0.1);

/** A database whose search_posts answers the next of `answers` each time it is asked. */
function fakeDb(...answers: unknown[]) {
  const asked: Record<string, unknown>[] = [];
  const db = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      assert.equal(fn, "search_posts");
      asked.push(args);
      const data = answers[Math.min(asked.length, answers.length) - 1];
      return { data, error: null };
    },
    from: () => ({}),
  };
  return { db, asked };
}

const A: RankArgs = { kind: "request", text: "fix my tap", viewer: "viewer-1", limit: 60 };
const ONE = [{ id: "p1", score: 0.9 }];
const TWO = [{ id: "p2", score: 0.8 }];
const idsOf = async (db: Parameters<typeof rankedSearch>[0], a: RankArgs) => (await rankedSearch(db, a))!.ids.map((r) => r.id);

test.afterEach(() => {
  setResultCache(false);
  setEmbedder(null);
});

test("off unless turned on: every search asks the database", async () => {
  setEmbedder(async () => VECTOR);
  const f = fakeDb(ONE, TWO);
  assert.deepEqual(await idsOf(f.db, A), ["p1"]);
  assert.deepEqual(await idsOf(f.db, A), ["p2"]);
});

test("a repeated search reuses the ids for half a minute, then asks again", async () => {
  setEmbedder(async () => VECTOR);
  let now = 0;
  setResultCache(true, () => now);
  const f = fakeDb(ONE, TWO);
  assert.deepEqual(await idsOf(f.db, A), ["p1"]);
  now = RESULTS_KEEP_MS - 1;
  const again = await rankedSearch(f.db, A);
  assert.deepEqual(again!.ids, ONE);
  assert.deepEqual(again!.u.chips.map((c) => c.id), ["plumbing"]);
  assert.equal(f.asked.length, 1);
  // What a caller does to its copy does not change what is kept.
  again!.ids.length = 0;
  assert.deepEqual(await idsOf(f.db, A), ["p1"]);
  now = RESULTS_KEEP_MS;
  assert.deepEqual(await idsOf(f.db, A), ["p2"]);
});

test("another person, a guest, or any other filter never gets this answer", async () => {
  setEmbedder(async () => VECTOR);
  const others: Partial<RankArgs>[] = [
    { viewer: "viewer-2" }, { viewer: null }, { viewer: undefined, kind: "service" }, { text: "fix my fan" },
    { exact: true, text: "plumbr" }, { text: "plumbr" }, { drop: ["plumbing"] }, { pillar: "home" }, { minMinor: 100 },
    { maxMinor: 100 }, { box: { minLat: 1, maxLat: 2, minLng: 3, maxLng: 4 } }, { limit: 200 },
  ];
  setResultCache(true);
  const f = fakeDb(ONE);
  await rankedSearch(f.db, A);
  let asked = 1;
  for (const change of others) {
    await rankedSearch(f.db, { ...A, ...change });
    assert.equal(f.asked.length, ++asked, JSON.stringify(change));
  }
});

test("empty answers, and answers made without a fingerprint, are asked again", async () => {
  setResultCache(true);
  setEmbedder(async () => VECTOR);
  const empty = fakeDb([], ONE);
  assert.deepEqual(await idsOf(empty.db, A), []);
  assert.deepEqual(await idsOf(empty.db, A), ["p1"]);

  setResultCache(true);
  setEmbedder(async () => null);
  const noModel = fakeDb(ONE, TWO);
  const b = { ...A, text: "laptop slow" };
  assert.deepEqual(await idsOf(noModel.db, b), ["p1"]);
  assert.deepEqual(await idsOf(noModel.db, b), ["p2"]);
});

test("a post's fingerprint does not take a place among the searched words", async () => {
  let calls = 0;
  setEmbedder(async () => {
    calls++;
    return VECTOR;
  });
  const admin = {
    rpc: async () => ({ data: [{ id: "p1", title: "cache test post", category: null, description: null, source_hash: "h" }], error: null }),
    from: () => ({ upsert: async () => ({ error: null }) }),
  };
  assert.equal(await fillEmbeddings(admin, 1), 1);
  await embed("cache test post");
  assert.equal(calls, 2);
  await embed("cache test post");
  assert.equal(calls, 2);
});

test("plan 1.42: the same id twice from the database shows once, and the stricter meaning floor is asked for", async () => {
  setEmbedder(async () => VECTOR);
  const f = fakeDb([{ id: "p1", score: 0.9 }, { id: "p1", score: 0.9 }, { id: "p2", score: 0.5 }]);
  assert.deepEqual(await idsOf(f.db, A), ["p1", "p2"]);
  assert.equal(f.asked[0].p_semantic_min, SEMANTIC_MIN);
});
