import { test } from "node:test";
import assert from "node:assert/strict";
import { HOME_FEED_RADIUS_KM, HOME_FEED_REMOTE_MAX, nearThenRemote } from "./home.ts";
import { OPS, rateBucket, runBatch, runOp } from "./ops.ts";
import { API_GROUPS } from "./routes.ts";
import * as app from "../../../apps/mobile/src/lib/homePlace.ts";
import { BATCHABLE_OPS } from "../../../apps/mobile/src/lib/batcher.ts";
import { NEVER_REUSE } from "../../../apps/mobile/src/lib/freshness.ts";

const UID = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";
const NEAR1 = "22222222-2222-4222-8222-222222222222";
const NEAR2 = "33333333-3333-4333-8333-333333333333";
const REMOTE = "44444444-4444-4444-8444-444444444444";
const MINE_HIDDEN = "55555555-5555-4555-8555-555555555555";

type Step = [string, unknown[]];
type Call = { table?: string; rpc?: string; args?: unknown; steps: Step[] };
type Reply = { data: unknown; error: unknown };

/** A fake client: records every query and answers each from `answer(call)` when awaited. */
function fake(answer: (c: Call) => Reply) {
  const calls: Call[] = [];
  const signed: string[][] = [];
  const chain = (rec: Call) => {
    const p: unknown = new Proxy(function () {}, {
      get(_t, name) {
        if (name === "then") return (res: (v: Reply) => unknown, rej: (e: unknown) => unknown) => Promise.resolve().then(() => answer(rec)).then(res, rej);
        return (...args: unknown[]) => {
          rec.steps.push([String(name), args]);
          return p;
        };
      },
    });
    return p;
  };
  const db = {
    from: (table: string) => {
      const rec: Call = { table, steps: [] };
      calls.push(rec);
      return chain(rec);
    },
    rpc: async (fn: string, args?: unknown) => {
      const rec: Call = { rpc: fn, args, steps: [] };
      calls.push(rec);
      return answer(rec);
    },
    storage: {
      from: () => ({
        createSignedUrls: async (paths: string[]) => {
          signed.push(paths);
          return { data: paths.map((p) => ({ path: p, signedUrl: `https://x/sign/${p}` })), error: null };
        },
      }),
    },
  };
  return { calls, signed, db };
}
const ctx = (f: ReturnType<typeof fake>) => ({ db: f.db as never, userId: UID, now: () => new Date("2026-12-01T10:00:00Z") });
const has = (c: Call, name: string, ...args: unknown[]) => c.steps.some(([n, a]) => n === name && JSON.stringify(a) === JSON.stringify(args));

const task = (id: string, lat: number | null, lng: number | null, extra: Record<string, unknown> = {}) =>
  ({ id, poster_id: OTHER, status: "OPEN", loc_lat: lat, loc_lng: lng, created_at: "2026-11-30T00:00:00Z", ...extra });

/** A database with a home place, two near posts, one remote post and pictures on two of them. */
function world(opts: { home?: boolean; promoted?: unknown } = {}) {
  const near = [task(NEAR2, 12.99, 77.6, { media_path: "a/2.jpg" }), task(NEAR1, 12.971, 77.6, { media_path: "a/1.jpg" })];
  const remote = [task(REMOTE, null, null)];
  return fake((c) => {
    if (c.table === "profiles" && c.steps.some(([n]) => n === "maybeSingle")) {
      return { data: opts.home === false ? { loc_lat: null, loc_lng: null } : { loc_lat: 12.97, loc_lng: 77.6 }, error: null };
    }
    if (c.table === "profiles") return { data: [{ id: OTHER, display_name: "Ravi" }], error: null };
    if (c.rpc === "promoted_live") return { data: opts.promoted ?? [{ task_id: NEAR1, top: true }], error: null };
    if (c.table === "tasks" && c.steps.some(([n, a]) => n === "is" && a[0] === "loc_lat")) return { data: remote, error: null };
    if (c.table === "tasks" && c.steps.some(([n]) => n === "in")) {
      // attachPosters: the asked ids, back from the database in its own order.
      const ids = c.steps.find(([n]) => n === "in")![1][1] as string[];
      return { data: [...near, ...remote].filter((t) => ids.includes(t.id)).reverse(), error: null };
    }
    if (c.table === "tasks") return { data: opts.home === false ? [...near, ...remote] : near, error: null };
    return { data: [], error: null };
  });
}

test("the server's Home reach matches the app's", () => {
  assert.equal(HOME_FEED_RADIUS_KM, app.HOME_FEED_RADIUS_KM);
  assert.equal(HOME_FEED_REMOTE_MAX, app.HOME_FEED_REMOTE_MAX);
  const at = { lat: 12.97, lng: 77.6 };
  const near = [task(NEAR2, 12.99, 77.6), task(NEAR1, 12.971, 77.6)];
  const wide = [task(REMOTE, null, null), task(NEAR1, 12.971, 77.6)];
  assert.deepEqual(nearThenRemote(near, wide, at).map((t) => t.id), app.nearThenRemote(near, wide, at).map((t) => t.id));
});

test("homeFeed: near posts nearest first, then remote ones, with posters, picture links and the auction, in one call", async () => {
  const f = world();
  const r = await runOp("homeFeed", { kind: "service", around: true, promo: true }, ctx(f) as never);
  assert.ok(r.ok, JSON.stringify(r));
  const out = r.data as { at: unknown; rows: { id: string; poster: { id: string } | null }[]; media: Record<string, string>; promoted: unknown };
  assert.deepEqual(out.at, { lat: 12.97, lng: 77.6 });
  assert.deepEqual(out.rows.map((x) => x.id), [NEAR1, NEAR2, REMOTE]);
  assert.ok(out.rows.every((x) => x.poster?.id === OTHER));
  assert.deepEqual(out.media, { "a/1.jpg": "https://x/sign/a/1.jpg", "a/2.jpg": "https://x/sign/a/2.jpg" });
  assert.deepEqual(out.promoted, [{ task_id: NEAR1, top: true }]);

  // Only the caller's own home place is read, and only the place.
  const own = f.calls.find((c) => c.table === "profiles" && c.steps.some(([n]) => n === "maybeSingle"))!;
  assert.ok(has(own, "select", "loc_lat, loc_lng") && has(own, "eq", "id", UID));
  // Every task read keeps searchTasks' rules: open posts of the asked kind, never the caller's own.
  for (const c of f.calls.filter((x) => x.table === "tasks" && !x.steps.some(([n]) => n === "in"))) {
    assert.ok(has(c, "eq", "status", "OPEN") && has(c, "eq", "kind", "service") && has(c, "neq", "poster_id", UID), JSON.stringify(c.steps));
  }
  // The remote read asks for no more than Home shows (the old wide read took 60 rows).
  const remote = f.calls.find((c) => c.table === "tasks" && c.steps.some(([n, a]) => n === "is" && a[0] === "loc_lat"))!;
  assert.ok(has(remote, "limit", HOME_FEED_REMOTE_MAX));
  // The auction runs for exactly the rows shown, on the home surface, around the home place.
  const auction = f.calls.find((c) => c.rpc === "promoted_live")!.args as Record<string, unknown>;
  assert.deepEqual(auction, { p_kind: "service", p_lat: 12.97, p_lng: 77.6, p_radius_km: 10, p_surface: "home", p_task_ids: [NEAR1, NEAR2, REMOTE] });
});

test("homeFeed: no auction unless asked; without a home place it is the plain newest read", async () => {
  const f = world({ home: false });
  const r = await runOp("homeFeed", { kind: "request", around: true }, ctx(f) as never);
  assert.ok(r.ok);
  const out = r.data as { at: unknown; rows: { id: string }[]; promoted: unknown };
  assert.equal(out.at, null);
  assert.equal(out.promoted, null);
  assert.equal(f.calls.filter((c) => c.rpc === "promoted_live").length, 0);
  assert.equal(out.rows.length, 3);
  // Plain read: no remote-only query.
  assert.equal(f.calls.filter((c) => c.table === "tasks" && c.steps.some(([n, a]) => n === "is" && a[0] === "loc_lat")).length, 0);
});

test("homeFeed: a refused part never shows more than the single op would", async () => {
  // The rows the caller may not see (row rules) never come back from attachPosters, so they are not in the answer
  // and their pictures are not signed.
  const f = fake((c) => {
    if (c.table === "profiles" && c.steps.some(([n]) => n === "maybeSingle")) return { data: { loc_lat: null, loc_lng: null }, error: null };
    if (c.table === "profiles") return { data: [], error: null };
    if (c.table === "tasks" && c.steps.some(([n]) => n === "in")) return { data: [], error: null };
    if (c.table === "tasks") return { data: [task(MINE_HIDDEN, null, null, { media_path: "x/secret.jpg" })], error: null };
    return { data: [], error: null };
  });
  const r = await runOp("homeFeed", { kind: "request" }, ctx(f) as never);
  assert.ok(r.ok);
  assert.deepEqual(r.data, { at: null, rows: [], media: {}, promoted: null });
  assert.equal(f.signed.length, 0);
});

test("homeFeed checks its arguments before asking the database", async () => {
  const f = world();
  const bad = await runOp("homeFeed", { kind: "everything" }, ctx(f) as never);
  assert.ok(!bad.ok && bad.error.code === "BAD_ARGS");
  assert.equal(f.calls.length, 0);
});

test("homeFeed is a read, has an endpoint, may travel in a batch and is never reused", async () => {
  assert.ok(Object.prototype.hasOwnProperty.call(OPS, "homeFeed"));
  assert.equal(rateBucket("homeFeed"), "read");
  assert.ok((API_GROUPS.tasks as readonly string[]).includes("homeFeed"));
  for (const op of ["homeFeed", "nearbyPulse", "promotedLive"]) assert.ok(BATCHABLE_OPS.has(op), op);
  assert.ok(NEVER_REUSE.has("homeFeed"));
  const res = await runBatch({ calls: [{ op: "homeFeed", args: { kind: "service", around: true } }, { op: "getProfile", args: { userId: UID } }] }, ctx(world()) as never);
  assert.ok(res.ok);
  assert.ok((res.data as { ok: boolean }[]).every((x) => x.ok));
});

test("listWithPosters: the list in its own order with posters and its own fields, in one call", async () => {
  const listed = [
    { ...task(NEAR2, 12.99, 77.6), km: 2.2 },
    { ...task(NEAR1, 12.971, 77.6), km: 0.1 },
  ];
  const f = fake((c) => {
    if (c.table === "profiles") return { data: [{ id: OTHER, display_name: "Ravi" }], error: null };
    if (c.rpc === "tasks_near") return { data: listed, error: null };
    // attachPosters: the database answers in its own order, and one row is no longer visible.
    if (c.table === "tasks" && c.steps.some(([n]) => n === "in")) return { data: [task(NEAR1, 12.971, 77.6, { title: "full" })], error: null };
    return { data: listed, error: null };
  });
  const r = await runOp("listWithPosters", { op: "tasksNear", args: { lat: 12.97, lng: 77.6, radiusKm: 10, limit: 30 } }, ctx(f) as never);
  assert.ok(r.ok, JSON.stringify(r));
  const out = r.data as { id: string; km: number; title: string; poster: { id: string } | null }[];
  assert.deepEqual(out.map((x) => [x.id, x.title, x.poster?.id]), [[NEAR1, "full", OTHER]]);
  // tasksNear's own field (its distance) is kept.
  assert.ok(out[0]!.km > 0.1 && out[0]!.km < 0.12);
});

test("listWithPosters runs only Earn Home's lists, and checks the list's own arguments", async () => {
  for (const op of ["getWallet", "listMyBids", "attachPosters", "homeFeed", "batch", "listWithPosters"]) {
    const f = world();
    const r = await runOp("listWithPosters", { op, args: {} }, ctx(f) as never);
    assert.ok(!r.ok && r.error.code === "BAD_ARGS", op);
    assert.equal(f.calls.length, 0, op);
  }
  const f = world();
  const bad = await runOp("listWithPosters", { op: "tasksNear", args: { lat: 999, lng: 0, radiusKm: 5 } }, ctx(f) as never);
  assert.ok(!bad.ok && bad.error.code === "BAD_ARGS");
  assert.equal(rateBucket("listWithPosters"), "read");
  assert.ok((API_GROUPS.tasks as readonly string[]).includes("listWithPosters"));
  for (const op of ["listWithPosters", "myBidTaskIds"]) assert.ok(BATCHABLE_OPS.has(op), op);
});
