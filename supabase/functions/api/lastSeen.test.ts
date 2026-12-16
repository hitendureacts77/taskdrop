/**
 * H65: nobody's exact last-seen time leaves the server except their own, and the app's words still come out right.
 *
 *   node --experimental-transform-types supabase/functions/api/lastSeen.test.ts
 */

import assert from "node:assert/strict";
import { ACTIVE_WINDOW_MS as APP_WINDOW, presenceOf } from "../../../apps/mobile/src/lib/presence.ts";
import type { Ctx, Db } from "./core.ts";
import { runGuestOp } from "./guest.ts";
import { ACTIVE_WINDOW_MS, coarseSeen, hideExactSeen } from "./lastSeen.ts";
import { runOp } from "./ops.ts";

let passed = 0;
const test = async (name: string, fn: () => unknown) => {
  await fn();
  passed++;
  console.log("ok -", name);
};

const NOW = Date.parse("2026-12-16T09:37:21.345Z");
const MIN = 60_000;
const H = 60 * MIN;
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const ME = "11111111-1111-4111-8111-111111111111";
const THEM = "22222222-2222-4222-8222-222222222222";

await test("everyone active now gets the same time, and the app still says Active now", () => {
  assert.equal(ACTIVE_WINDOW_MS, APP_WINDOW);
  const a = coarseSeen(ago(1_234), NOW);
  for (const ms of [0, 59_999, 2 * MIN, 3 * MIN - 1, -5_000]) assert.equal(coarseSeen(ago(ms), NOW), a);
  assert.equal(presenceOf(a, NOW).label, "Active now");
});

await test("away: a quarter of an hour within the hour, then the hour, never back to Active now", () => {
  assert.equal(coarseSeen("2026-12-16T09:31:07.9Z", NOW), "2026-12-16T09:30:00.000Z");
  assert.equal(coarseSeen("2026-12-16T09:14:59Z", NOW), "2026-12-16T09:00:00.000Z");
  assert.equal(coarseSeen("2026-12-16T05:58:12Z", NOW), "2026-12-16T05:00:00.000Z");
  for (let ms = 3 * MIN; ms < 50 * H; ms += 41_000) {
    const out = coarseSeen(ago(ms), NOW) as string;
    assert.equal(presenceOf(out, NOW).online, false);
    assert.equal(new Date(out).getUTCMinutes() % 15, 0);
    const older = NOW - ms - Date.parse(out);
    assert.ok(older >= 0 && older < H, `${ms}: ${older}`);
  }
});

await test("null and odd values pass through", () => {
  assert.equal(coarseSeen(null, NOW), null);
  assert.equal(coarseSeen(undefined, NOW), undefined);
  assert.equal(coarseSeen("soon", NOW), "soon");
});

await test("found at any depth, own row left exact, nothing changed in place", () => {
  const exact = ago(7 * MIN);
  const card = { id: THEM, last_seen_at: exact, updated_at: exact, created_at: exact };
  const data = { tasks: [{ id: "t", updated_at: exact, poster: card }, { id: "u" }], me: { id: ME, last_seen_at: exact, updated_at: exact }, n: 3 };
  const before = structuredClone(data);
  const out = hideExactSeen(data, ME, NOW);
  assert.deepEqual(data, before, "a shared answer must not change");
  assert.equal(out.tasks[0].poster!.last_seen_at, "2026-12-16T09:30:00.000Z");
  assert.equal(out.tasks[0].poster!.updated_at, "2026-12-16T09:30:00.000Z", "updated_at moves with every heartbeat");
  assert.equal(out.tasks[0].poster!.created_at, exact);
  assert.equal(out.tasks[0].updated_at, exact, "a task's own time is not a person's");
  assert.equal(out.tasks[1], data.tasks[1], "untouched rows are the same objects");
  assert.deepEqual(out.me, data.me);
  // A guest is nobody: every person is someone else.
  assert.notEqual(hideExactSeen(data, null, NOW).me.last_seen_at, exact);
  for (const v of [null, 5, "x", true, []]) assert.equal(hideExactSeen(v, ME, NOW), v);
});

/** A database where every profile read and guest_profile gives one person, seen 7 minutes ago. */
const db = (id: string) => {
  const row = { data: { id, display_name: "A", last_seen_at: ago(7 * MIN), updated_at: ago(7 * MIN) }, error: null };
  const q: Record<string, unknown> = { maybeSingle: () => Promise.resolve(row) };
  q.select = q.eq = () => q;
  return { from: () => q, rpc: () => Promise.resolve(row) } as unknown as Db;
};
const ctx = (id: string) => ({ db: db(id), userId: ME, now: () => new Date(NOW) }) as unknown as Ctx;

await test("getProfile: someone else is coarse for members and guests, yourself is exact", async () => {
  const seen = async (run: typeof runOp, id: string) => {
    const r = await run("getProfile", { userId: id }, ctx(id));
    assert.ok(r.ok, JSON.stringify(r));
    return (r.data as { last_seen_at: string }).last_seen_at;
  };
  assert.equal(await seen(runOp, THEM), "2026-12-16T09:30:00.000Z");
  assert.equal(await seen(runGuestOp, THEM), "2026-12-16T09:30:00.000Z");
  assert.equal(await seen(runOp, ME), ago(7 * MIN));
});

console.log(`lastSeen: ${passed} passed`);
