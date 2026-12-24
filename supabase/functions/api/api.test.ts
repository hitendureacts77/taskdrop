/**
 * Tests for the api function's operations, against a fake database.
 *
 * Run from the repo root with Node 22+:
 *   node --experimental-transform-types --no-warnings supabase/functions/api/api.test.ts
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  BUSY_CODE, GUEST_ALL_HARD_PER_MINUTE, GUEST_ALL_SOFT_PER_MINUTE, GUEST_COST, GUEST_HELPERS_NEAR_MAX, GUEST_LIMIT_MAX, GUEST_MAX_IDS, GUEST_MAX_OFFSET, GUEST_OPS,
  GUEST_NEAR_KM_MAX, GUEST_NET_PER_MINUTE, GUEST_READS_PER_MINUTE, GuestCeiling, GuestLocalLimit, NEEDS_ACCOUNT, NEEDS_ACCOUNT_CODE, guestAddress, guestBusy, guestCost,
  guestNetKey, guestNetScope, guestRateKey, guestRateScope, guestSpend, isGuestOp, isGuestToken, isHeavyGuestOp, runGuestBatch, runGuestOp,
} from "./guest.ts";
import { WRITE_OPS } from "./writes.ts";
import { nearBox } from "./reads.ts";
import { MEDIA_OPS } from "./media.ts";
import { type Db, MAX_BATCH, OPS, Overlapping, RATE_LIMITS, RecentlyLimited, batchCalls, rateBucket, rateCost, runBatch, runOp, spendRate } from "./ops.ts";
import {
  ControlsCache, featureOffMessage, OPEN_CONFIG, needsUpdate, parseControls, publicConfig, readClient, refusalFor, type Controls,
} from "../_shared/controls.ts";
import { StandingCache, TEXT_MAX, callerFromClaims, cutoffOf, endedBefore, standingOf, tokenFacts } from "./core.ts";
import { dedupesItself } from "./chat.ts";
import { MAX_BODY_BYTES, REQUEST_ID_HEADER, readBody, requestIdFrom, withGatewayHeaders } from "./http.ts";
import {
  IN_PROGRESS, KEY_REUSED, OUTCOME_UNKNOWN, REPEAT_KEY_HEADER, type RepeatStore, repeatKeyFrom, requestHash, runOnce, stableJson as repeatStableJson,
} from "./repeat.ts";
import * as serverRules from "../_shared/rules.ts";
import type { ImageKitConfig } from "../_shared/imagekit.ts";
import { createHmac } from "node:crypto";
import * as packageRules from "../../../packages/rules/src/index.ts";
import { BATCHABLE_OPS } from "../../../apps/mobile/src/lib/batcher.ts";
import { GROUP_OF } from "./routes.ts";

const UID = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";
const TASK = "22222222-2222-4222-8222-222222222222";
const TASK2 = "44444444-4444-4444-8444-444444444444";
const BID = "33333333-3333-4333-8333-333333333333";

type Step = [string, unknown[]];
type Call = { table?: string; rpc?: string; args?: unknown; steps: Step[]; bucket?: string };
type Reply = { data: unknown; error: unknown; count?: number | null };

/** A fake client: records every query, and answers each from `answer(call)` when awaited. */
function fake(answer: (c: Call) => Reply = () => ({ data: [{ id: "row" }], error: null })) {
  const calls: Call[] = [];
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
  const storageCalls: Call[] = [];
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
      from: (bucket: string) => ({
        createSignedUploadUrl: async (path: string) => {
          storageCalls.push({ bucket, steps: [["createSignedUploadUrl", [path]]] });
          return { data: { signedUrl: `https://x/upload/${path}?token=t` }, error: null };
        },
        createSignedUrls: async (paths: string[]) => {
          storageCalls.push({ bucket, steps: [["createSignedUrls", [paths]]] });
          return { data: paths.map((p) => ({ path: p, signedUrl: `https://x/sign/${p}` })), error: null };
        },
        remove: async (paths: string[]) => {
          storageCalls.push({ bucket, steps: [["remove", [paths]]] });
          return { data: null, error: null };
        },
      }),
    },
  };
  return { calls, storageCalls, db };
}

const ctx = (f: ReturnType<typeof fake>, extra: Record<string, unknown> = {}) =>
  ({ db: f.db as never, userId: UID, now: () => new Date("2026-10-05T10:00:00Z"), functionsUrl: "https://ref.supabase.co/functions/v1", ...extra });
const steps = (c: Call, name: string) => c.steps.filter(([n]) => n === name).map(([, a]) => a);
const inserted = (c: Call) => steps(c, "insert")[0][0] as Record<string, unknown>;

let passed = 0;
async function t(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log("ok  -", name);
}

// ------------------------------------------------------------------ surface --

await t("every operation the app asks for exists on the server", () => {
  const root = join(import.meta.dirname, "../../../apps/mobile/src");
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(f)) files.push(p);
    }
  };
  walk(root);
  const asked = new Set<string>();
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/\b(?:act|ask|quietly|callApi)(?:<[^>()]*(?:<[^>]*>[^>()]*)*>)?\(\s*'([A-Za-z]+)'/g)) asked.add(m[1]);
  }
  assert.ok(asked.size > 80, `found only ${asked.size} op names; the scan is broken`);
  const missing = [...asked].filter((n) => !Object.prototype.hasOwnProperty.call(OPS, n));
  assert.deepEqual(missing, [], `the app calls ops the server lacks: ${missing.join(", ")}`);
});

await t("the server's copy of the money rules matches packages/rules", () => {
  assert.deepEqual({ ...serverRules.FEES }, {
    WORKER_COMMISSION_PCT: packageRules.FEES.WORKER_COMMISSION_PCT,
    POSTER_SERVICE_FEE_PCT: packageRules.FEES.POSTER_SERVICE_FEE_PCT,
    POST_START_CANCEL_PENALTY_PCT: packageRules.FEES.POST_START_CANCEL_PENALTY_PCT,
  });
  for (const v of [0, 1, 99, 1000, 12345, 999999]) assert.equal(serverRules.workerNetPayout(v), packageRules.workerNetPayout(v));
  const a = { lat: 17.44, lng: 78.35 }, b = { lat: 17.39, lng: 78.49 };
  assert.equal(serverRules.distanceKm(a, b), packageRules.distanceKm(a, b));
  assert.equal(serverRules.distanceKm(a, { lat: null, lng: 1 }), null);
});

await t("unknown and prototype op names are refused", async () => {
  for (const name of ["nope", "__proto__", "toString", "constructor", undefined, 42]) {
    const r = await runOp(name, {}, ctx(fake()));
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.error.code, "UNKNOWN_OP");
  }
});

// ------------------------------------------------------------- identity --

await t("writes take the caller from the session, never from the request", async () => {
  let f = fake();
  await runOp("placeBid", { taskId: TASK, workerId: OTHER, priceMinor: 5000, timeLimitMinutes: 60, message: " hi there friend " }, ctx(f));
  assert.equal(inserted(f.calls[0]).worker_id, UID);
  assert.equal(inserted(f.calls[0]).message, "hi there friend");

  f = fake();
  await runOp("createTask", { posterId: OTHER, pillar: "services", title: "Fix tap", benchmarkMinor: 5000, timeLimitMinutes: 30 }, ctx(f));
  assert.equal(inserted(f.calls[0]).poster_id, UID);

  f = fake();
  await runOp("sendMessage", { taskId: TASK, senderId: OTHER, body: "yo" }, ctx(f));
  assert.equal(inserted(f.calls.find((c) => c.table === "messages")!).sender_id, UID);

  f = fake();
});

await t("'my' reads filter on the session id even when the app sends another", async () => {
  for (const [op, col] of [["listMyTasks", "poster_id"], ["listMyBids", "worker_id"], ["listMyAssignments", "worker_id"], ["listNotifications", "user_id"]] as const) {
    const f = fake(() => ({ data: [], error: null }));
    await runOp(op, { userId: OTHER }, ctx(f));
    assert.deepEqual(steps(f.calls[0], "eq").find(([c]) => c === col), [col, UID], op);
  }
});

await t("profile edits only touch the caller's row, and only known columns", async () => {
  const f = fake(() => ({ data: [{ id: UID }], error: null }));
  await runOp("updateProfile", { displayName: "Ann", onboarded: true, rating: 5, id: OTHER }, ctx(f));
  const patch = steps(f.calls[0], "update")[0][0] as Record<string, unknown>;
  assert.deepEqual(Object.keys(patch).sort(), ["display_name", "onboarded_at"]);
  assert.deepEqual(steps(f.calls[0], "eq")[0], ["id", UID]);
});

await t("why someone earns is saved as one of three answers, and nothing else (migration 179)", async () => {
  for (const earnGoal of ["business", "gig", "other", null]) {
    const f = fake(() => ({ data: [{ id: UID }], error: null }));
    assert.equal((await runOp("updateProfileExtras", { earnGoal }, ctx(f))).ok, true, String(earnGoal));
    assert.deepEqual(steps(f.calls[0], "update")[0][0], { earn_goal: earnGoal });
    assert.deepEqual(steps(f.calls[0], "eq")[0], ["id", UID]);
  }
  const bad = fake();
  assert.equal((await runOp("updateProfileExtras", { earnGoal: "scam" }, ctx(bad))).ok, false);
  assert.equal(bad.calls.length, 0, "an unknown answer never reaches the database");
});

await t("the legacy payout_upi is never written (migration 073 closed the column)", async () => {
  const f = fake(() => ({ data: [{ id: UID }], error: null }));
  await runOp("updateProfile", { displayName: "Ann", payoutUpi: "ann@upi" }, ctx(f));
  const patch = steps(f.calls[0], "update")[0][0] as Record<string, unknown>;
  assert.deepEqual(Object.keys(patch), ["display_name"]);
});

await t("contact details are refused on the server, whatever the app does (Phase 3)", async () => {
  const PHONE = "call me on 98765 43210";
  const refused = async (op: string, args: Record<string, unknown>, f = fake()) => {
    const r = await runOp(op, args, ctx(f));
    assert.equal(r.ok, false, op);
    if (!r.ok) assert.equal(r.error.code, "CONTACT_DETAILS", op);
    assert.equal(f.calls.length, 0, op + " must not reach the database");
  };
  await refused("placeBid", { taskId: TASK, priceMinor: 5000, timeLimitMinutes: 60, message: PHONE });
  await refused("updateBid", { bidId: BID, priceMinor: 5000, timeLimitMinutes: 60, message: "mail me a@b.com" });
  await refused("createTask", { pillar: "services", title: "Fix tap", benchmarkMinor: 5000, timeLimitMinutes: 30, description: PHONE });
  await refused("createTask", { pillar: "services", title: "Fix tap at flat 12B", benchmarkMinor: 5000, timeLimitMinutes: 30 });
  await refused("updateListing", { id: TASK, title: "Tap repair", description: "www.example.com", priceMinor: 100, deliveryDays: 1 });
  await refused("submitProof", { taskId: TASK, summary: PHONE, files: [] });
  await refused("updateProfile", { displayName: "98765 43210 ravi" });
  await refused("updateProfileExtras", { bio: PHONE });
  await refused("updateProfileExtras", { workerBio: PHONE });
  await refused("updateProfileExtras", { username: "a@b.com" });
  // Labels shown to everyone follow the same rule.
  await refused("createTask", { pillar: "services", title: "Fix tap", benchmarkMinor: 5000, timeLimitMinutes: 30, category: PHONE });
  await refused("createTask", { pillar: "services", title: "Fix tap", benchmarkMinor: 5000, timeLimitMinutes: 30, skills: ["Plumbing", "a@b.com"] });
  await refused("updateListing", { id: TASK, title: "Tap repair", description: "", priceMinor: 100, deliveryDays: 1, category: "www.example.com" });
  await refused("updateProfile", { skills: ["Plumbing", PHONE] });
  await refused("updateProfileExtras", { languages: ["Telugu", "@ravi_fixes"] });
  // N1: the place label is public, so a phone number typed into it is refused; a real address is not.
  const TASKARGS = { pillar: "services", title: "Fix tap", benchmarkMinor: 5000, timeLimitMinutes: 30 };
  await refused("createTask", { ...TASKARGS, locLabel: "call 9876543210, Kondapur" });
  await refused("createTask", { ...TASKARGS, locLabel: "98765_43210, Kondapur" });
  await refused("updateListing", { id: TASK, title: "Tap repair", description: "", priceMinor: 100, deliveryDays: 1, locLabel: "call 9876543210, Kondapur" });
  await refused("updateProfile", { locLabel: "call 9876543210, Kondapur" });
  // T38: the board and questions use the shared check.
  await refused("postFeedbackIdea", { title: "Add a dark mode", body: "call me 98765_43210", category: "feature" });
  await refused("postFeedbackIdea", { title: "Add dark mode 98/76/54/32/10", body: "", category: "feature" });
  await refused("commentFeedbackIdea", { postId: TASK, body: "mail me a@b.com" });
  await refused("askTaskQuestion", { taskId: TASK, body: "ring 98765\u200b43210 please" });
  await refused("answerTaskQuestion", { questionId: TASK, answer: "wa.me/919876543210" });
  {
    const fa = fake(() => ({ data: null, error: null }));
    for (const [op, args] of [
      ["createTask", { ...TASKARGS, locLabel: "Flat 12/3, 5th Cross, Indiranagar, Bengaluru, Karnataka 560038" }],
      ["createTask", { ...TASKARGS, locLabel: "12/10/2026 Kondapur" }],
      ["askTaskQuestion", { taskId: TASK, body: "Can you start on 12/10/2026 or 14/12/2026 - 10:30, budget 1,50,000?" }],
    ] as const) {
      const r = await runOp(op, { ...args }, ctx(fa));
      assert.ok(r.ok || r.error.code !== "CONTACT_DETAILS", op + " " + JSON.stringify(args) + " must not be refused as a contact");
    }
  }
  // The round-7 walk texts (W2-2, W2-21).
  await refused("placeBid", { taskId: TASK, priceMinor: 5000, timeLimitMinutes: 60, message: "I can do it. Call me 9876543210 or mail a@b.com <script>x</script>" });
  await refused("updateProfileExtras", { workerBio: "I fix things. WhatsApp me on 98765 43210 <script>alert(1)</script> emoji" });
  // Ordinary text goes through, and the app's own already-masked text is fine.
  const f = fake(() => ({ data: [{ id: "row" }], error: null }));
  const ok = await runOp("placeBid", { taskId: TASK, priceMinor: 5000, timeLimitMinutes: 60, message: "Can do it tomorrow, ••• for details" }, ctx(f));
  assert.equal(ok.ok, true);
  const skills = await runOp("updateProfile", { skills: ["WhatsApp marketing", "Flat 3D design", "Block printing"] }, ctx(f));
  assert.equal(skills.ok, true, "the name of an app or a craft is not a contact detail");
});

await t("a text longer than any field takes is refused before the operation reads it; a description is cut as before", async () => {
  const long = "a".repeat(TEXT_MAX + 1);
  for (const [op, args] of [
    ["updateProfileExtras", { bio: long }], ["placeBid", { taskId: TASK, message: long }], ["searchTasks", { query: long }],
    ["updateProfile", { skills: [long] }], ["createTask", { title: long }], ["lockBid", { bidId: BID, expectedDueAt: long }],
  ] as const) {
    const f = fake();
    const r = await runOp(op, args as Record<string, unknown>, ctx(f));
    assert.equal(r.ok, false, op);
    if (!r.ok) assert.equal(r.error.code, "BAD_ARGS", op);
    assert.equal(f.calls.length, 0, op);
  }
  const f = fake(() => ({ data: [{ id: TASK }], error: null }));
  const made = await runOp("createTask", { pillar: "services", title: "Fix tap", benchmarkMinor: 5000, timeLimitMinutes: 30, description: long }, ctx(f));
  assert.equal(made.ok, true);
  assert.equal((steps(f.calls[0], "insert")[0][0] as { description: string }).description.length, TEXT_MAX);
});

await t("chat: contact details are refused until the work starts, and allowed after", async () => {
  const early = fake((c) => (c.table === "tasks" ? { data: [{ status: "LOCKED" }], error: null } : { data: { id: "m" }, error: null }));
  const r = await runOp("sendMessage", { taskId: TASK, body: "my number is 98765 43210" }, ctx(early));
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error.code, "CONTACT_DETAILS");
  assert.equal(early.calls.some((c) => c.table === "messages"), false);

  const started = fake((c) => (c.table === "tasks" ? { data: [{ status: "TASK_STARTED" }], error: null } : { data: { id: "m" }, error: null }));
  const ok = await runOp("sendMessage", { taskId: TASK, body: "my number is 98765 43210" }, ctx(started));
  assert.equal(ok.ok, true);

  // Plain chat is one round trip: the insert alone (F6). The chat window is the insert policy's job.
  const plain = fake(() => ({ data: { id: "m" }, error: null }));
  await runOp("sendMessage", { taskId: TASK, body: "On my way" }, ctx(plain));
  assert.deepEqual(plain.calls.map((c) => c.table ?? c.rpc), ["messages"]);
});

await t("chat: a file path is only the name an upload makes, with nothing after it (H92)", async () => {
  const f = fake(() => ({ data: { id: "m" }, error: null }));
  const good = await runOp("sendMessage", { taskId: TASK, body: `::media::${UID}/1765612345678-a1b2c3d4e5.jpg` }, ctx(f));
  assert.equal(good.ok, true);
  for (const body of [
    `::media::${UID}/x call 98765 43210`,
    `::media::${UID}/1765612345678-a1b2c3d4e5.jpg wa.me/919876543210`,
    `::media::${UID}/1765612345678-a1b2c3d4e5.html`,
    `::media::${OTHER}/1765612345678-a1b2c3d4e5.jpg`,
  ]) {
    const r = await runOp("sendMessage", { taskId: TASK, body }, ctx(f));
    assert.ok(!r.ok && r.error.code === "BAD_ARGS", body);
  }
  assert.equal(f.calls.filter((c) => c.table === "messages").length, 1);
});

await t("the task page passes on the exact address and pin only as the database gives them (24 Dec 2026)", async () => {
  const task = { id: TASK, poster_id: OTHER, status: "TASK_STARTED", loc_lat: 17.45, loc_lng: 78.39 };
  const read = async (row: Record<string, unknown> | null) => {
    const f = fake((c) => {
      if (c.table === "tasks") return { data: task, error: null };
      if (c.table === "task_private") return { data: row, error: null };
      return { data: c.table === "assignments" ? [] : null, error: null };
    });
    const r = await runOp("getTaskDetail", { taskId: TASK }, ctx(f));
    assert.ok(r.ok);
    const d = r.data as { address: unknown; pin: unknown; task: Record<string, unknown> };
    assert.equal(d.task.loc_lat, 17.45, "the task keeps its rounded place");
    return [d.address, d.pin];
  };
  assert.deepEqual(await read({ address: "Flat 302", loc_lat: 17.450612, loc_lng: 78.392845 }), ["Flat 302", { lat: 17.450612, lng: 78.392845 }]);
  assert.deepEqual(await read({ address: null, loc_lat: 17.450612, loc_lng: 78.392845 }), [null, { lat: 17.450612, lng: 78.392845 }]);
  assert.deepEqual(await read({ address: "Flat 302", loc_lat: null, loc_lng: null }), ["Flat 302", null]);
  // Row-level security hides the row (not hired, not started, finished and paid) or there is none (online): nothing.
  assert.deepEqual(await read(null), [null, null]);
});

await t("task reads: only a live hold counts as hired, so a dropped worker gets no money fields (H91)", async () => {
  const task = { id: TASK, poster_id: OTHER, status: "LOCKED", locked_minor: 50000, funding_payment_id: "pay_x" };
  const f = fake((c) => {
    if (c.table === "tasks") return { data: task, error: null };
    if (c.table === "assignments") {
      return { data: [{ task_id: TASK, worker_id: UID, status: "refunded" }, { task_id: TASK, worker_id: "w2", status: "assigned" }], error: null };
    }
    return { data: null, error: null };
  });
  const r = await runOp("getTaskDetail", { taskId: TASK }, ctx(f));
  assert.ok(r.ok);
  const got = (r.data as { task: Record<string, unknown> }).task;
  assert.equal(got.locked_minor, undefined);
  assert.equal(got.funding_payment_id, undefined);

  const g = fake((c) => (c.table === "tasks" ? { data: task, error: null } : { data: [], error: null }));
  await runOp("getTask", { taskId: TASK }, ctx(g));
  const held = g.calls.find((c) => c.table === "assignments")!;
  assert.ok(held.steps.some(([n, args]) => n === "in" && args[0] === "status" && !(args[1] as string[]).includes("refunded")));
});

// ------------------------------------------------- chat window (1.19 row B, migration 215) --

/** The database's answer for TASK: one task_chat_states row. */
const chatRow = (state: string, can_send: boolean, reason: string | null, closes_at: string | null = null, delete_after: string | null = null) =>
  ({ task_id: TASK, state, can_send, reason, closes_at, delete_after });
/** The insert policy (migration 215) refuses a send the state says cannot be sent, as Postgres would. */
const RLS_REFUSAL = { code: "42501", message: "new row violates row-level security policy for table \"messages\"" };
const chatDb = (row: ReturnType<typeof chatRow> | null) =>
  fake((c) =>
    c.rpc === "task_chat_states"
      ? { data: row ? [row] : [], error: null }
      : c.table === "messages" && !(row?.can_send ?? false)
        ? { data: null, error: RLS_REFUSAL }
        : { data: { id: "m1" }, error: null });

await t("chat window: a send before the task is locked is refused with CHAT_CLOSED and never inserted", async () => {
  const f = chatDb(chatRow("closed", false, "not_locked"));
  const r = await runOp("sendMessage", { taskId: TASK, body: "Hi, are you free?" }, ctx(f));
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.error.code, "CHAT_CLOSED");
    assert.equal(r.error.details, "not_locked");
    assert.match(r.error.message, /once this task is locked/);
  }
  // The insert is tried first and refused by the policy; only then is the reason read (F6).
  assert.deepEqual(f.calls.map((c) => c.table ?? c.rpc), ["messages", "task_chat_states"]);
  const ask = f.calls.find((c) => c.rpc === "task_chat_states")!;
  assert.deepEqual(ask.args, { p_task_ids: [TASK] });
});

await t("chat window: a send while the task is live goes through", async () => {
  const f = chatDb(chatRow("open", true, null));
  const r = await runOp("sendMessage", { taskId: TASK, body: "On my way" }, ctx(f));
  assert.ok(r.ok);
  assert.equal(inserted(f.calls.find((c) => c.table === "messages")!).task_id, TASK);
});

await t("chat window: a send inside the 48 hours after completion goes through", async () => {
  const f = chatDb(chatRow("closing", true, null, "2026-10-06T09:00:00Z", "2026-10-06T09:00:00Z"));
  const r = await runOp("sendMessage", { taskId: TASK, body: "Thanks, all good" }, ctx(f));
  assert.ok(r.ok);
  assert.ok(f.calls.some((c) => c.table === "messages"));
});

await t("chat window: a send after the 48 hours, or on a cancelled task, is refused with its reason", async () => {
  for (const [reason, words] of [["window_ended", /closed 2 days after the task was completed/], ["cancelled", /cancelled/], ["not_participant", /Only the poster and the hired helper/]] as const) {
    const f = chatDb(chatRow("closed", false, reason, "2026-10-04T09:00:00Z", "2026-10-04T09:00:00Z"));
    const r = await runOp("sendMessage", { taskId: TASK, body: "one more thing" }, ctx(f));
    assert.equal(r.ok, false, reason);
    if (!r.ok) {
      assert.equal(r.error.code, "CHAT_CLOSED", reason);
      assert.equal(r.error.details, reason);
      assert.match(r.error.message, words);
    }
    assert.deepEqual(f.calls.map((c) => c.table ?? c.rpc), ["messages", "task_chat_states"], reason);
  }
});

await t("chat window: a policy refusal the state cannot explain keeps the plain permission error", async () => {
  const f = chatDb(null);
  const r = await runOp("sendMessage", { taskId: TASK, body: "hello" }, ctx(f));
  assert.ok(!r.ok && r.error.code === "FORBIDDEN" && /permission/.test(r.error.message));
});

await t("chat window: a closed chat is named before a contact-details refusal, as before", async () => {
  const f = fake((c) =>
    c.rpc === "task_chat_states" ? { data: [chatRow("closed", false, "cancelled")], error: null } : { data: [{ status: "LOCKED" }], error: null });
  const r = await runOp("sendMessage", { taskId: TASK, body: "call me on 98765 43210" }, ctx(f));
  assert.ok(!r.ok && r.error.code === "CHAT_CLOSED");
  assert.ok(!f.calls.some((c) => c.table === "messages"));
});

// ----------------------------------------------- chat send with the phone's own id (B4, migration 278) --

const CLIENT = "55555555-5555-4555-8555-555555555555";

await t("chat send: a clientId is saved as client_id; without one nothing changes", async () => {
  const f = fake(() => ({ data: { id: "m1" }, error: null }));
  assert.ok((await runOp("sendMessage", { taskId: TASK, body: "hi", clientId: CLIENT }, ctx(f))).ok);
  assert.equal(inserted(f.calls[0]).client_id, CLIENT);
  const g = fake(() => ({ data: { id: "m1" }, error: null }));
  await runOp("sendMessage", { taskId: TASK, body: "hi" }, ctx(g));
  assert.equal("client_id" in inserted(g.calls[0]), false);
  const bad = fake();
  const r = await runOp("sendMessage", { taskId: TASK, body: "hi", clientId: "not-an-id" }, ctx(bad));
  assert.ok(!r.ok && r.error.code === "BAD_ARGS");
  assert.equal(bad.calls.length, 0);
});

await t("chat send: the same clientId sent again gets the row already saved, never a second message", async () => {
  const saved = { id: "m1", task_id: TASK, sender_id: UID, body: "hi", created_at: "2026-12-01T10:00:00Z", client_id: CLIENT };
  const f = fake((c) =>
    c.steps.some(([n]) => n === "insert") ? { data: null, error: { code: "23505", message: "duplicate key value" } } : { data: saved, error: null });
  const r = await runOp("sendMessage", { taskId: TASK, body: "hi", clientId: CLIENT }, ctx(f));
  assert.ok(r.ok);
  assert.deepEqual(r.ok && r.data, saved);
  const look = f.calls[1];
  assert.deepEqual(look.steps.filter(([n]) => n === "eq"), [["eq", ["sender_id", UID]], ["eq", ["client_id", CLIENT]]]);
  // The same id on another task is not a repeat: refused, not answered with the other task's row.
  const other = fake((c) =>
    c.steps.some(([n]) => n === "insert") ? { data: null, error: { code: "23505", message: "duplicate key value" } } : { data: { ...saved, task_id: TASK2 }, error: null });
  const o = await runOp("sendMessage", { taskId: TASK, body: "hi", clientId: CLIENT }, ctx(other));
  assert.ok(!o.ok && o.error.code === "BAD_ARGS");
});

await t("chat guard: it reads the saved text, not the sent text (T39)", async () => {
  const saved = { id: "m1", task_id: TASK, sender_id: UID, body: "first words", created_at: "2026-12-01T10:00:00Z", client_id: CLIENT };
  const seen: [string, string][] = [];
  const f = fake((c) =>
    c.steps.some(([n]) => n === "insert") ? { data: null, error: { code: "23505", message: "duplicate key value" } } : { data: saved, error: null });
  const r = await runOp("sendMessage", { taskId: TASK, body: "pay me directly in cash", clientId: CLIENT }, { ...ctx(f), chatGuard: (id: string, body: string) => seen.push([id, body]) });
  assert.ok(r.ok);
  assert.deepEqual(seen, [["m1", "first words"]]);
});

await t("change note: the payment-dodge rules read it too, and an ordinary note is not looked up (T39)", async () => {
  const seen: [string, string][] = [];
  const guard = (id: string, body: string) => seen.push([id, body]);
  const f = fake(() => ({ data: [{ id: "m9", body: "Changes asked: pay me directly in cash" }], error: null }));
  const hit = await runOp("requestRevision", { taskId: TASK, note: "pay me directly in cash" }, { ...ctx(f), chatGuard: guard });
  assert.ok(hit.ok);
  assert.deepEqual(seen, [["m9", "Changes asked: pay me directly in cash"]]);
  seen.length = 0;
  const g = fake(() => ({ data: [{ id: "m9", body: "x" }], error: null }));
  const plain = await runOp("requestRevision", { taskId: TASK, note: "please redo the corner tiles" }, { ...ctx(g), chatGuard: guard });
  assert.ok(plain.ok);
  assert.deepEqual(seen, []);
  assert.equal(g.calls.length, 1, "one call: the revision itself");
});

await t("chat send: only a sendMessage with a clientId skips the repeat-key store", () => {
  assert.equal(dedupesItself("sendMessage", { taskId: TASK, body: "x", clientId: CLIENT }), true);
  assert.equal(dedupesItself("sendMessage", { taskId: TASK, body: "x" }), false);
  assert.equal(dedupesItself("placeBid", { clientId: CLIENT }), false);
  assert.equal(dedupesItself("sendMessage", null), false);
});

await t("chat window: chatState gives the app open/closing/closed, the reason, a sentence and the times", async () => {
  const closing = await runOp("chatState", { taskId: TASK }, ctx(chatDb(chatRow("closing", true, null, "2026-10-06T09:00:00Z", "2026-10-06T09:00:00Z"))));
  assert.ok(closing.ok);
  assert.deepEqual(closing.ok && closing.data, {
    taskId: TASK, open: true, state: "closing", reason: null,
    message: "Task completed. You can keep chatting for 2 days after completion, then the chat closes and its messages are deleted.",
    closesAt: "2026-10-06T09:00:00Z", deleteAfter: "2026-10-06T09:00:00Z",
  });
  const live = await runOp("chatState", { taskId: TASK }, ctx(chatDb(chatRow("open", true, null))));
  assert.deepEqual(live.ok && live.data, { taskId: TASK, open: true, state: "open", reason: null, message: null, closesAt: null, deleteAfter: null });
  const ended = await runOp("chatState", { taskId: TASK }, ctx(chatDb(chatRow("closed", false, "window_ended", "2026-10-04T09:00:00Z", "2026-10-04T09:00:00Z"))));
  assert.ok(ended.ok);
  const e = ended.ok ? (ended.data as Record<string, unknown>) : {};
  assert.equal(e.open, false);
  assert.equal(e.state, "closed");
  assert.equal(e.reason, "window_ended");
  assert.equal(e.closesAt, "2026-10-04T09:00:00Z");
  // No answer from the database (someone else's task, or unknown) reads as closed, not a participant.
  const none = await runOp("chatState", { taskId: TASK }, ctx(chatDb(null)));
  assert.equal(none.ok && (none.data as { reason: string }).reason, "not_participant");
  assert.equal(none.ok && (none.data as { open: boolean }).open, false);
  // A bad id never reaches the database.
  const badId = fake();
  const b = await runOp("chatState", { taskId: "nope" }, ctx(badId));
  assert.ok(!b.ok && b.error.code === "BAD_ARGS");
  assert.equal(badId.calls.length, 0);
});

await t("chat window: every listThreads row carries its chat state, and a failed check leaves it null", async () => {
  const answer = (failChat: boolean) => (c: Call): Reply =>
    c.rpc === "my_thread_latest"
      ? { data: [{ task_id: TASK, body: "see you", created_at: "2026-10-05T08:00:00Z", sender_id: OTHER }], error: null }
      : c.rpc === "task_chat_states"
        ? failChat ? { data: null, error: { message: "boom" } } : { data: [chatRow("closing", true, null, "2026-10-06T09:00:00Z", "2026-10-06T09:00:00Z")], error: null }
        : c.table === "tasks" ? { data: [{ id: TASK, title: "Fix tap", status: "COMPLETED", updated_at: "2026-10-05T08:00:00Z" }], error: null } : { data: [], error: null };
  const ok = await runOp("listThreads", {}, ctx(fake(answer(false))));
  assert.ok(ok.ok);
  const row = (ok.ok ? (ok.data as Record<string, unknown>[]) : [])[0];
  assert.equal((row.chat as { state: string }).state, "closing");
  assert.equal((row.chat as { closesAt: string }).closesAt, "2026-10-06T09:00:00Z");
  const failed = await runOp("listThreads", {}, ctx(fake(answer(true))));
  assert.ok(failed.ok, "listThreads still answers");
  assert.equal((failed.ok ? (failed.data as Record<string, unknown>[]) : [])[0].chat, null);
});

const BLOCK_TASK_B = "7b1d2c30-5a4e-4c1b-9f0a-2d3e4f5a6b7c";
await t("chat window: a private chat with a blocked person leaves the list, and says so when opened (439)", async () => {
  const blocked = fake((c) =>
    c.rpc === "my_thread_latest"
      ? { data: [TASK, BLOCK_TASK_B].map((id) => ({ task_id: id, body: "see you", created_at: "2026-10-05T08:00:00Z", sender_id: OTHER })), error: null }
      : c.rpc === "task_chat_states"
        ? { data: [chatRow("closed", false, "blocked"), { ...chatRow("open", true, null), task_id: BLOCK_TASK_B }], error: null }
        : { data: [], error: null });
  const list = await runOp("listThreads", {}, ctx(blocked));
  assert.deepEqual(list.ok && (list.data as { taskId: string }[]).map((x) => x.taskId), [BLOCK_TASK_B]);
  const one = await runOp("chatState", { taskId: TASK }, ctx(chatDb(chatRow("closed", false, "blocked"))));
  assert.equal(one.ok && (one.data as { reason: string }).reason, "blocked");
  assert.match(one.ok ? String((one.data as { message: string }).message) : "", /Messages are off between the two of you/);
});

await t("chat window: the migration closes writing outside the window and schedules the purge", () => {
  const dir = join(import.meta.dirname, "../../migrations");
  const file = readdirSync(dir).find((f) => /_215_chat_window\.sql$/.test(f));
  assert.ok(file, "migration 215 exists");
  const sql = readFileSync(join(dir, file!), "utf8");
  assert.match(sql, /alter policy messages_insert_participant on public\.messages[\s\S]*private\.can_send_task_message\(task_id/);
  assert.match(sql, /interval '48 hours'/);
  assert.match(sql, /when 'chat-purge' then\s+return private\.purge_ended_chats/);
  assert.match(sql, /cron\.schedule\('chat-purge', '37 \* \* \* \*'/);
  assert.match(sql, /select private\.run_cron_job\('chat-purge'\)/);
  // A dispute, an open report and money still moving all pause deletion.
  assert.match(sql, /v_status = 'DISPUTED'/);
  assert.match(sql, /r\.status = 'open'/);
  assert.match(sql, /'held', 'release_asked', 'refund_asked', 'split_asked', 'failed'/);
  // can_use_task_thread is not redefined: chat photos still read through it.
  assert.doesNotMatch(sql, /function private\.can_use_task_thread/);
});

await t("the feed never offers the caller their own posts, and keeps posts whose date passed (plan 1.19 J)", async () => {
  const f = fake(() => ({ data: [], error: null }));
  await runOp("listOpenTasks", { kind: "request" }, ctx(f));
  assert.deepEqual(steps(f.calls.find((c) => c.table === "tasks")!, "neq")[0], ["poster_id", UID]);
  assert.ok(!steps(f.calls.find((c) => c.table === "tasks")!, "or").some((args) => String(args[0]).includes("due_at")));
});

await t("an offer can carry the worker's own finish date (plan 1.19 J); a past one is refused", async () => {
  const at = new Date(Date.now() + 3 * 86_400_000).toISOString();
  let f = fake();
  await runOp("placeBid", { taskId: TASK, priceMinor: 5000, timeLimitMinutes: 60, message: "I can do this well", proposedDueAt: at }, ctx(f));
  assert.equal(inserted(f.calls[0]).proposed_due_at, at);
  f = fake();
  await runOp("placeBid", { taskId: TASK, priceMinor: 5000, timeLimitMinutes: 60, message: "I can do this well" }, ctx(f));
  assert.ok(!("proposed_due_at" in inserted(f.calls[0])));
  const past = await runOp("placeBid", { taskId: TASK, priceMinor: 5000, timeLimitMinutes: 60, message: "I can do this well", proposedDueAt: new Date(Date.now() - 86_400_000).toISOString() }, ctx(fake()));
  assert.ok(!past.ok);
});

// ------------------------------------------------------------- validation --

await t("bad ids and out-of-range values never reach the database", async () => {
  const f = fake();
  const bad = async (op: string, args: Record<string, unknown>) => {
    const r = await runOp(op, args, ctx(f));
    assert.equal(r.ok, false, op);
    if (!r.ok) assert.equal(r.error.code, "BAD_ARGS", op);
  };
  await bad("startTask", { taskId: "not-a-uuid" });
  await bad("submitReview", { taskId: TASK, rating: 6 });
  await bad("startPromotion", { taskId: TASK, days: 31, amountMinor: 10 });
  await bad("createTask", { pillar: "x", title: "t", benchmarkMinor: 1, timeLimitMinutes: 1, media: { kind: "image", path: `${OTHER}/a.jpg` } });
  await bad("countBidsByTask", { taskIds: ["x"] });
  await bad("searchTasks", { near: { lat: 999, lng: 0, radiusKm: 1 } });
  assert.equal(f.calls.length, 0);
});

await t("smart search: the words go to search_posts as values, and the rows are read back best first with why", async () => {
  const SINK = "55555555-5555-4555-8555-555555555555";
  const f = fake((c) => {
    if (c.rpc === "search_posts") return { data: [{ id: SINK, score: 0.9 }, { id: TASK, score: 0.4 }], error: null };
    if (c.table === "tasks") {
      return {
        data: [
          { id: TASK, poster_id: OTHER, status: "OPEN", loc_lat: null, loc_lng: null, title: "Fix a leaking bathroom tap" },
          { id: SINK, poster_id: OTHER, status: "OPEN", loc_lat: null, loc_lng: null, title: "Kitchen sink is leaking, need a plumber today" },
        ],
        error: null,
      };
    }
    return { data: null, error: null };
  });
  const reply = (await runOp("searchTasks", { q: "fix my tap),status.eq.CANCELLED,(title" }, ctx(f))) as { ok: boolean; data: { id: string; match_why: string | null }[] };
  assert.ok(reply.ok, JSON.stringify(reply));
  const out = reply.data;
  const call = f.calls.find((c) => c.rpc === "search_posts")!;
  const args = call.args as { p_words: string[]; p_expanded: string[]; p_viewer: string; p_kind: string };
  assert.equal(args.p_kind, "request");
  assert.equal(args.p_viewer, UID);
  assert.ok(args.p_words.includes("tap") && !args.p_words.includes("fix"), String(args.p_words));
  assert.ok(args.p_expanded.includes("plumber"));
  // Nothing typed reaches PostgREST's filter grammar on the smart path.
  const read = f.calls.find((c) => c.table === "tasks")!;
  assert.equal(steps(read, "or").some(([x]) => String(x).includes("ilike")), false);
  assert.deepEqual(out.map((r) => r.id), [SINK, TASK]);
  assert.equal(out[0].match_why, "Same need: plumber, leak");
});

await t("search text cannot break out of the filter grammar (old word match, before migration 223)", async () => {
  const f = fake((c) => (c.rpc === "search_posts" ? { data: null, error: { code: "PGRST202", message: "missing" } } : { data: [], error: null }));
  await runOp("searchTasks", { q: "tap),status.eq.CANCELLED,(title" }, ctx(f));
  const ors = steps(f.calls.find((c) => c.table === "tasks")!, "or").map(([x]) => String(x));
  const search = ors.find((x) => x.startsWith("title.ilike.%"))!;
  assert.ok(search && !/[(),]/.test(search.replace(/^title\.ilike\.%|,description\.ilike\.%|%$/g, "").replace(/%,description\.ilike\.%/, "")), search);
});

await t("searchTasksWithPosters answers what searchTasks then attachPosters would, in one call", async () => {
  const tasks = [
    { id: TASK, poster_id: OTHER, status: "OPEN", loc_lat: null, loc_lng: null },
    { id: TASK2, poster_id: OTHER, status: "OPEN", loc_lat: null, loc_lng: null },
  ];
  const f = fake((c) => (c.table === "profiles" ? { data: [{ id: OTHER, display_name: "Ravi" }], error: null } : { data: tasks, error: null }));
  const r = await runOp("searchTasksWithPosters", { q: "tap", limit: 60, kind: "request" }, ctx(f));
  assert.ok(r.ok);
  const out = r.data as Array<{ id: string; poster: { id: string } | null }>;
  assert.deepEqual(out.map((x) => [x.id, x.poster?.id]), [[TASK, OTHER], [TASK2, OTHER]]);
  // Same filters as searchTasks (never the caller's own posts), and one profiles read for both tasks.
  assert.deepEqual(steps(f.calls.find((c) => c.table === "tasks")!, "neq")[0], ["poster_id", UID]);
  assert.equal(f.calls.filter((c) => c.table === "profiles").length, 1);
  assert.equal(rateBucket("searchTasksWithPosters"), "read");
  // Bad arguments are refused the same way, before the database is asked.
  const g = fake();
  const bad = await runOp("searchTasksWithPosters", { near: { lat: 999, lng: 0, radiusKm: 1 } }, ctx(g));
  assert.ok(!bad.ok && bad.error.code === "BAD_ARGS");
  assert.equal(g.calls.length, 0);
  // Nothing found: no profiles read.
  const h = fake(() => ({ data: [], error: null }));
  assert.deepEqual((await runOp("searchTasksWithPosters", {}, ctx(h))).ok, true);
  assert.equal(h.calls.filter((c) => c.table === "profiles").length, 0);
});

await t("dropUnpaidHire needs a task id and calls the drop function with it", async () => {
  const bad = await runOp("dropUnpaidHire", {}, ctx(fake()));
  assert.equal(bad.ok, false);
  const f = fake(() => ({ data: { id: TASK }, error: null }));
  assert.ok((await runOp("dropUnpaidHire", { taskId: TASK }, ctx(f))).ok);
});

await t("inviteHelpers sends each offer with the price the poster saw, in order (292)", async () => {
  const f = fake(() => ({ data: { status: "awaiting_payment" }, error: null }));
  const r = await runOp("inviteHelpers", { taskId: TASK, invites: [{ bidId: BID, priceMinor: 50000 }, { bidId: TASK2, priceMinor: 40000 }] }, ctx(f));
  assert.ok(r.ok);
  assert.equal(f.calls[0].rpc, "plan_b_invite");
  assert.deepEqual(f.calls[0].args, { p_task_id: TASK, p_bid_ids: [BID, TASK2], p_prices: [50000, 40000] });
  for (const invites of [[], [{ bidId: BID }], [{ bidId: "nope", priceMinor: 1 }], Array.from({ length: 11 }, () => ({ bidId: BID, priceMinor: 1 })), "x"]) {
    const g = fake();
    const bad = await runOp("inviteHelpers", { taskId: TASK, invites }, ctx(g));
    assert.ok(!bad.ok && bad.error.code === "BAD_ARGS", JSON.stringify(invites));
    assert.equal(g.calls.length, 0);
  }
});

await t("cancelInvite takes one helper or none (all); accept and decline need only the task (292)", async () => {
  const one = fake(() => ({ data: {}, error: null }));
  assert.ok((await runOp("cancelInvite", { taskId: TASK, workerId: BID }, ctx(one))).ok);
  assert.deepEqual(one.calls[0].args, { p_task_id: TASK, p_worker: BID });
  const all = fake(() => ({ data: {}, error: null }));
  assert.ok((await runOp("cancelInvite", { taskId: TASK }, ctx(all))).ok);
  assert.deepEqual(all.calls[0].args, { p_task_id: TASK, p_worker: null });
  {
    const w = fake(() => ({ data: {}, error: null }));
    assert.ok((await runOp("withdrawOffer", { taskId: TASK }, ctx(w))).ok);
    assert.deepEqual(w.calls[0].args, { p_task_id: TASK });
    const d = fake(() => ({ data: {}, error: null }));
    assert.ok((await runOp("declineOffer", { bidId: BID }, ctx(d))).ok);
    assert.deepEqual(d.calls[0].args, { p_bid_id: BID });
    assert.equal((await runOp("declineOffer", {}, ctx(fake()))).ok, false);
  }
  for (const op of ["acceptInvite", "declineInvite", "getTaskInvites"]) {
    const g = fake(() => ({ data: {}, error: null }));
    assert.ok((await runOp(op, { taskId: TASK }, ctx(g))).ok, op);
    assert.deepEqual(g.calls[0].args, { p_task_id: TASK }, op);
    assert.equal((await runOp(op, {}, ctx(fake()))).ok, false, op);
  }
});

// ------------------------------------------------------- safe error text --

await t("a message a SQL function wrote on purpose passes through, with its detail", async () => {
  const r = await runOp("lockBid", { bidId: BID }, ctx(fake(() => ({ data: null, error: { message: "Not enough money in your wallet", code: "P0001", details: "2500" } }))));
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.error.message, "Not enough money in your wallet");
    assert.equal(r.error.details, "2500");
  }
});

await t("B53: lockBid passes the price the poster saw, and old callers keep the two-argument call", async () => {
  const f = fake(() => ({ data: { id: TASK }, error: null }));
  assert.ok((await runOp("lockBid", { bidId: BID, expectedPriceMinor: 120000 }, ctx(f))).ok);
  assert.deepEqual(f.calls[0].args, { p_bid_id: BID, p_payout_mode: "one_time", p_expected_price_minor: 120000 });
  const g = fake(() => ({ data: { id: TASK }, error: null }));
  assert.ok((await runOp("lockBid", { bidId: BID }, ctx(g))).ok);
  assert.deepEqual(g.calls[0].args, { p_bid_id: BID, p_payout_mode: "one_time" });
  for (const bad of [-1, 1.5, "100"]) {
    const h = fake();
    const r = await runOp("lockBid", { bidId: BID, expectedPriceMinor: bad }, ctx(h));
    assert.ok(!r.ok && r.error.code === "BAD_ARGS", String(bad));
    assert.equal(h.calls.length, 0);
  }
});

await t("B53: a changed offer comes back as OFFER_CHANGED in plain words", async () => {
  const r = await runOp("lockBid", { bidId: BID, expectedPriceMinor: 100000 },
    ctx(fake(() => ({ data: null, error: { message: "The offer changed. Please review the new price.", code: "P0001" } }))));
  assert.ok(!r.ok);
  if (!r.ok) {
    assert.equal(r.error.code, "OFFER_CHANGED");
    assert.equal(r.error.message, "The offer changed. Please review the new price.");
  }
});

await t("227: lockBid checks the finish date the poster saw only when the app sends one", async () => {
  const due = "2026-12-01T10:30:00.000Z";
  const f = fake(() => ({ data: { id: TASK }, error: null }));
  assert.ok((await runOp("lockBid", { bidId: BID, expectedPriceMinor: 120000, expectedDueAt: due }, ctx(f))).ok);
  assert.deepEqual(f.calls[0].args, {
    p_bid_id: BID, p_payout_mode: "one_time", p_expected_price_minor: 120000, p_check_due: true, p_expected_due_at: due,
  });
  // null = the offer the poster saw had no date: still checked.
  const g = fake(() => ({ data: { id: TASK }, error: null }));
  assert.ok((await runOp("lockBid", { bidId: BID, expectedDueAt: null }, ctx(g))).ok);
  assert.deepEqual(g.calls[0].args, {
    p_bid_id: BID, p_payout_mode: "one_time", p_expected_price_minor: null, p_check_due: true, p_expected_due_at: null,
  });
  for (const bad of ["soon", 5, true]) {
    const h = fake();
    const r = await runOp("lockBid", { bidId: BID, expectedDueAt: bad }, ctx(h));
    assert.ok(!r.ok && r.error.code === "BAD_ARGS", String(bad));
    assert.equal(h.calls.length, 0);
  }
  const r = await runOp("lockBid", { bidId: BID, expectedPriceMinor: 100000, expectedDueAt: due },
    ctx(fake(() => ({ data: null, error: { message: "The helper changed their finish time. Please look again.", code: "P0001" } }))));
  assert.ok(!r.ok);
  if (!r.ok) {
    assert.equal(r.error.code, "OFFER_DUE_CHANGED");
    assert.equal(r.error.message, "The helper changed their finish time. Please look again.");
  }
});

await t("internal database wording never leaves the server", async () => {
  const leaky = [
    { message: 'new row violates row-level security policy for table "bids"', code: "42501", details: null },
    { message: 'duplicate key value violates unique constraint "bids_task_worker_key"', code: "23505", details: "Key (task_id, worker_id)=(a, b) already exists." },
    { message: 'relation "secret_table" does not exist', code: "42P01", details: "internal" },
  ];
  for (const err of leaky) {
    for (const [op, args] of [["startTask", { taskId: TASK }], ["listMyTasks", {}], ["getTaskDetail", { taskId: TASK }]] as const) {
      const r = await runOp(op, args, ctx(fake(() => ({ data: null, error: err }))));
      const text = JSON.stringify(r);
      assert.equal(r.ok, false);
      for (const word of ["bids", "policy", "constraint", "secret_table", "Key (", "internal"]) {
        assert.ok(!text.includes(word), `${op} leaked "${word}" in ${text}`);
      }
    }
  }
});

await t("myTaskPeople: my tasks only, the hired person, the hold and my own review (migration 284)", async () => {
  const W = "55555555-5555-4555-8555-555555555555";
  const f = fake((c) => {
    if (c.table === "tasks") return { data: [{ id: TASK, poster_id: UID }, { id: TASK2, poster_id: OTHER }], error: null };
    if (c.table === "assignments") {
      return {
        data: [
          { task_id: TASK, worker_id: W, status: "released", escrow_minor: 82400 },
          { task_id: TASK2, worker_id: OTHER, status: "released", escrow_minor: 5000 },
        ],
        error: null,
      };
    }
    if (c.table === "reviews") return { data: [{ task_id: TASK, rating: 5, comment: null, created_at: "2026-11-27T11:48:22Z" }], error: null };
    if (c.table === "profiles") return { data: [{ id: W, display_name: "Fatima Al Mansoori" }], error: null };
    return { data: [], error: null };
  });
  const r = await runOp("myTaskPeople", { taskIds: [TASK, TASK2] }, ctx(f));
  assert.equal(r.ok, true);
  const list = (r as { data: { taskId: string; worker: { display_name: string } | null; hired: boolean; escrowMinor: number; myReview: { rating: number } | null }[] }).data;
  // TASK2 is someone else's task with someone else hired: left out.
  assert.deepEqual(list.map((x) => x.taskId), [TASK]);
  assert.equal(list[0].worker?.display_name, "Fatima Al Mansoori");
  assert.equal(list[0].hired, true);
  assert.equal(list[0].escrowMinor, 82400);
  assert.equal(list[0].myReview?.rating, 5);
  // Only my own reviews are read.
  const rev = f.calls.find((c) => c.table === "reviews")!;
  assert.deepEqual(steps(rev, "eq")[0], ["author_id", UID]);
  // No ids, no reads.
  const g = fake();
  assert.deepEqual(((await runOp("myTaskPeople", { taskIds: [] }, ctx(g))) as { data: unknown }).data, []);
  assert.equal(g.calls.length, 0);
});

await t("refused quotes and username clashes are worded for people", async () => {
  const rls = await runOp("placeBid", { taskId: TASK, priceMinor: 2000, timeLimitMinutes: 1 }, ctx(fake(() => ({ data: null, error: { message: 'new row violates row-level security policy for table "bids"', code: "42501" } }))));
  assert.ok(!rls.ok && /your own request, or it is no longer open/.test(rls.error.message));
  const dup = await runOp("updateProfileExtras", { username: "ann" }, ctx(fake(() => ({ data: null, error: { message: 'duplicate key value violates unique constraint "profiles_username_key"', code: "23505" } }))));
  assert.ok(!dup.ok && dup.error.message === "That username is taken");
});

await t("one offer per task: a second send is a DUPLICATE, a late edit is CLOSED", async () => {
  const sendWith = (error: { message: string; code: string }) =>
    runOp("placeBid", { taskId: TASK, priceMinor: 2000, timeLimitMinutes: 1 }, ctx(fake(() => ({ data: null, error }))));
  for (const error of [
    { message: "You have already sent an offer for this task", code: "P0001" },
    { message: "An offer cannot be taken back. You can change it until the customer picks someone.", code: "P0001" },
    { message: 'duplicate key value violates unique constraint "bids_task_id_worker_id_key"', code: "23505" },
  ]) {
    const r = await sendWith(error);
    assert.ok(!r.ok && r.error.code === "DUPLICATE", error.message);
    assert.ok(!r.ok && /You can edit it, but not send a second one/.test(r.error.message), error.message);
  }
  const late = "This task is no longer taking offers, so your offer cannot be changed";
  const edit = await runOp("updateBid", { bidId: BID, priceMinor: 2000, timeLimitMinutes: 1 },
    ctx(fake(() => ({ data: null, error: { message: late, code: "P0001" } }))));
  assert.ok(!edit.ok && edit.error.code === "CLOSED" && edit.error.message === late);
});

await t("myBidTaskIds answers only for the caller and checks its ids", async () => {
  const bad = async (args: Record<string, unknown>) => {
    const f = fake();
    const r = await runOp("myBidTaskIds", args, ctx(f));
    assert.ok(!r.ok && r.error.code === "BAD_ARGS", JSON.stringify(args).slice(0, 40));
    assert.equal(f.calls.length, 0);
  };
  const empty = await runOp("myBidTaskIds", { taskIds: [] }, ctx(fake()));
  assert.ok(empty.ok);
  assert.deepEqual(empty.data, []);
  const many = Array.from({ length: 101 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
  await bad({ taskIds: many });
  await bad({ taskIds: ["not-a-uuid"] });
  const f = fake(() => ({ data: [{ task_id: TASK }, { task_id: TASK2 }], error: null }));
  const r = await runOp("myBidTaskIds", { taskIds: [TASK, TASK2, OTHER] }, ctx(f));
  assert.ok(r.ok);
  assert.deepEqual(r.data, [TASK, TASK2]);
  assert.ok(f.calls.some((c) => c.table === "bids"), "reads the offers table");
});

await t("an unexpected crash is hidden and reported", async () => {
  const boom = { rpc: async () => { throw new Error("secret stack detail"); }, from: () => { throw new Error("x"); }, storage: { from: () => ({}) } };
  let seen: unknown = null;
  const r = await runOp("startTask", { taskId: TASK }, { db: boom as never, userId: UID }, (e) => { seen = e; });
  assert.ok(!r.ok && r.error.code === "INTERNAL");
  assert.ok(!JSON.stringify(r).includes("secret"));
  assert.ok(seen instanceof Error);
});

// -------------------------------------------------------------- logic moved --

await t("escrow held counts only paid-for jobs, for the side asked", async () => {
  const data = [
    { id: "e1", escrow_minor: 100, worker_id: UID, tasks: { poster_id: OTHER, funded_at: "x" } },
    { id: "e2", escrow_minor: 40, worker_id: OTHER, tasks: { poster_id: UID, funded_at: "x" } },
    { id: "e3", escrow_minor: 7, worker_id: UID, tasks: { poster_id: OTHER, funded_at: null } },
  ];
  const run = async (side: string | null) => {
    const r = await runOp("getEscrowHeld", { side }, ctx(fake(() => ({ data, error: null }))));
    return r.ok ? r.data : null;
  };
  assert.equal(await run(null), 140);
  assert.equal(await run("worker"), 100);
  assert.equal(await run("poster"), 40);
});

await t("Plan B money reads call the caller's own RPCs with checked arguments", async () => {
  const mode = { flow: "plan_b", provider: "simulated", paused: false, payee: null };
  const f = fake(() => ({ data: mode, error: null }));
  const m = await runOp("getMoneyMode", {}, ctx(f));
  assert.ok(m.ok);
  assert.deepEqual(m.data, mode);
  assert.equal(f.calls[0].rpc, "my_money_mode");

  const h = fake(() => ({ data: null, error: null }));
  const hold = await runOp("getTaskHold", { taskId: TASK }, ctx(h));
  assert.ok(hold.ok);
  assert.equal(hold.data, null);
  assert.deepEqual(h.calls[0].args, { p_task_id: TASK });
  assert.equal((await runOp("getTaskHold", { taskId: "nope" }, ctx(fake()))).ok, false);
  assert.equal((await runOp("getTaskHold", {}, ctx(fake()))).ok, false);

  const l = fake(() => ({ data: { totals: {}, rows: [] }, error: null }));
  assert.ok((await runOp("getMoneyLedger", {}, ctx(l))).ok);
  assert.deepEqual(l.calls[0].args, { p_limit: 100 });
  const l2 = fake(() => ({ data: { totals: {}, rows: [] }, error: null }));
  await runOp("getMoneyLedger", { limit: 20 }, ctx(l2));
  assert.deepEqual(l2.calls[0].args, { p_limit: 20 });
});

await t("canQuoteOn explains each refusal", async () => {
  const run = async (task: unknown, bid: unknown = null, declined: unknown = null) => {
    const f = fake((c) => (c.table === "tasks" ? { data: task, error: null } : c.table === "offer_declines" ? { data: declined, error: null } : { data: bid, error: null }));
    const r = await runOp("canQuoteOn", { taskId: TASK }, ctx(f));
    return r.ok ? (r.data as { allowed: boolean; code?: string }) : null;
  };
  assert.equal((await run({ poster_id: UID, status: "OPEN", kind: "request" }))?.code, "own");
  assert.equal((await run({ poster_id: OTHER, status: "OPEN", kind: "service" }))?.code, "closed");
  assert.equal((await run({ poster_id: OTHER, status: "LOCKED", kind: "request" }))?.code, "closed");
  assert.equal((await run({ poster_id: OTHER, status: "OPEN", kind: "request" }, { id: BID }))?.code, "duplicate");
  assert.equal((await run({ poster_id: OTHER, status: "OPEN", kind: "request" }, null, { task_id: TASK }))?.code, "declined");
  assert.equal((await run({ poster_id: OTHER, status: "OPEN", kind: "request" }))?.allowed, true);
  const hunt = await run({ poster_id: OTHER, status: "OPEN", kind: "request", hunt_window: "2h" });
  assert.equal(hunt?.code, "closed");
  assert.equal((await run({ poster_id: OTHER, status: "OPEN", kind: "request", hunt_window: null }))?.allowed, true);
});

await t("counts come back as plain objects, and notification sides are worked out server-side", async () => {
  let r = await runOp("countBidsByTask", { taskIds: [TASK, TASK2] }, ctx(fake(() => ({ data: [{ task_id: TASK }, { task_id: TASK }, { task_id: TASK2 }], error: null }))));
  assert.ok(r.ok);
  assert.deepEqual(r.data, { [TASK]: 2, [TASK2]: 1 });
  const N1 = "55555555-5555-4555-8555-555555555555", N2 = "66666666-6666-4666-8666-666666666666", N3 = "77777777-7777-4777-8777-777777777777";
  r = await runOp("notificationSides", { rows: [{ id: N1, task_id: TASK }, { id: N2, task_id: TASK2 }, { id: N3, task_id: null }] },
    ctx(fake(() => ({ data: [{ id: TASK, poster_id: UID }, { id: TASK2, poster_id: OTHER }], error: null }))));
  assert.ok(r.ok);
  assert.deepEqual(r.data, { [N1]: "poster", [N2]: "worker", [N3]: "both" });
});

await t("tasks near a point are filtered and ordered by distance on the server", async () => {
  const here = { lat: 17.44, lng: 78.35 };
  const f = fake(() => ({ data: [
    { id: "far", poster_id: OTHER, status: "OPEN", loc_lat: 19.07, loc_lng: 72.87 },
    { id: "near", poster_id: OTHER, status: "OPEN", loc_lat: 17.45, loc_lng: 78.36 },
    { id: "mid", poster_id: OTHER, status: "OPEN", loc_lat: 17.39, loc_lng: 78.49 },
  ], error: null }));
  const r = await runOp("tasksNear", { ...here, radiusKm: 50, limit: 5 }, ctx(f));
  assert.ok(r.ok);
  assert.deepEqual((r.data as { id: string }[]).map((x) => x.id), ["near", "mid"]);
});

/**
 * A fake that runs the simple filters (eq, neq, gte, lte, is, not is, in, filter neq {}, order, limit) on in-memory
 * rows, so a test can show what a capped read leaves out (B34, B68). Other steps (select, or) pass every row.
 */
function tableFake(tables: Record<string, Record<string, unknown>[]>) {
  return fake((c) => {
    let list = [...(tables[c.table ?? ""] ?? [])];
    let cap = Infinity;
    for (const [name, args] of c.steps) {
      const [col, a, b] = args as [string, unknown, unknown];
      if (name === "eq") list = list.filter((r) => r[col] === a);
      else if (name === "neq") list = list.filter((r) => r[col] !== a);
      else if (name === "gte") list = list.filter((r) => r[col] != null && (r[col] as number) >= (a as number));
      else if (name === "lte") list = list.filter((r) => r[col] != null && (r[col] as number) <= (a as number));
      else if (name === "is" && a === null) list = list.filter((r) => r[col] == null);
      else if (name === "not" && a === "is" && b === null) list = list.filter((r) => r[col] != null);
      else if (name === "in") list = list.filter((r) => (a as unknown[]).includes(r[col]));
      else if (name === "filter" && a === "neq" && b === "{}") list = list.filter((r) => Array.isArray(r[col]) && (r[col] as unknown[]).length > 0);
      else if (name === "order") {
        const asc = (a as { ascending?: boolean } | undefined)?.ascending !== false;
        list.sort((x, y) => (String(x[col] ?? "") < String(y[col] ?? "") ? -1 : String(x[col] ?? "") > String(y[col] ?? "") ? 1 : 0) * (asc ? 1 : -1));
      } else if (name === "limit") cap = Math.min(cap, args[0] as number);
    }
    return { data: list.slice(0, cap), error: null };
  });
}

/** B34: `n` open posts far away (Mumbai), all newer than the one near post (Kondapur). */
const KONDAPUR = { lat: 17.44, lng: 78.35 };
function farAndNear(n: number, extra: Record<string, unknown> = {}) {
  const far = Array.from({ length: n }, (_, i) => ({
    id: `far-${i}`, poster_id: OTHER, status: "OPEN", kind: "request", loc_lat: 19.07, loc_lng: 72.87,
    created_at: `2026-10-05T09:${String(i % 60).padStart(2, "0")}:00Z`, ...extra,
  }));
  const near = { id: "near", poster_id: OTHER, status: "OPEN", kind: "request", loc_lat: 17.46, loc_lng: 78.36, created_at: "2026-09-01T00:00:00Z", ...extra };
  return [...far, near];
}

await t("B34: a radius search finds an older nearby task behind 25 newer far-away ones", async () => {
  const f = tableFake({ tasks: farAndNear(25) });
  const r = await runOp("searchTasks", { near: { ...KONDAPUR, radiusKm: 5 }, limit: 20, kind: "request" }, ctx(f));
  assert.ok(r.ok);
  assert.deepEqual((r.data as { id: string }[]).map((x) => x.id), ["near"]);
  // No point given: newest first, capped, as before.
  const plain = await runOp("searchTasks", { limit: 20, kind: "request" }, ctx(tableFake({ tasks: farAndNear(25) })));
  assert.equal((plain.data as unknown[]).length, 20);
});

await t("B34: tasksNear finds an older nearby task behind 210 newer far-away ones", async () => {
  const f = tableFake({ tasks: farAndNear(210) });
  const r = await runOp("tasksNear", { ...KONDAPUR, radiusKm: 5, limit: 5 }, ctx(f));
  assert.ok(r.ok);
  assert.deepEqual((r.data as { id: string }[]).map((x) => x.id), ["near"]);
});

await t("B34: workersNear finds a nearby helper behind 310 more recently seen far-away ones", async () => {
  const far = Array.from({ length: 310 }, (_, i) => ({
    id: `far-${i}`, onboarded_at: "2026-01-01", deleted_at: null, skills: ["Cleaning"], loc_lat: 19.07, loc_lng: 72.87,
    last_seen_at: `2026-10-05T09:${String(i % 60).padStart(2, "0")}:00Z`,
  }));
  const near = { id: "near", onboarded_at: "2026-01-01", deleted_at: null, skills: ["Plumbing"], loc_lat: 17.46, loc_lng: 78.36, last_seen_at: "2026-09-01T00:00:00Z" };
  const f = tableFake({ profiles: [...far, near], tasks: [] });
  const r = await runOp("workersNear", { ...KONDAPUR, radiusKm: 5, limit: 12 }, ctx(f));
  assert.ok(r.ok);
  assert.deepEqual((r.data as { id: string }[]).map((x) => x.id), ["near"]);
});

/** B156: open requests around India, as staging had them: Pune, Kuala Lumpur, Gurugram, two near Kondapur, two remote. */
const B156_TASKS = [
  { id: "pune", title: "Buy fresh vegetables", skills: ["errands"], flag: "urgent", loc_lat: 18.507, loc_lng: 73.807, created_at: "2026-10-05T09:59:00Z", due_at: "2026-10-05T11:00:00Z" },
  { id: "kl", title: "Maths tuition", skills: ["tutoring"], flag: "urgent", loc_lat: 3.13, loc_lng: 101.67, created_at: "2026-10-05T09:58:00Z", due_at: "2026-10-05T11:10:00Z" },
  { id: "gurugram", title: "Passport office queue", skills: ["errands"], flag: "urgent", loc_lat: 28.49, loc_lng: 77.09, created_at: "2026-10-05T09:57:00Z", due_at: "2026-10-05T11:20:00Z" },
  { id: "kondapur", title: "Pick up groceries", skills: ["errands"], flag: "urgent", loc_lat: 17.46, loc_lng: 78.36, created_at: "2026-09-01T00:00:00Z", due_at: "2026-10-05T12:00:00Z" },
  { id: "kondapur-later", title: "Run errands", skills: ["errands"], flag: "none", loc_lat: 17.45, loc_lng: 78.34, created_at: "2026-09-02T00:00:00Z", due_at: null },
  { id: "remote", title: "Proofread errands list", skills: ["errands"], flag: "urgent", loc_lat: null, loc_lng: null, created_at: "2026-10-01T00:00:00Z", due_at: "2026-10-05T13:00:00Z" },
  { id: "remote-plain", title: "Design a logo", skills: ["design"], flag: "none", loc_lat: null, loc_lng: null, created_at: "2026-10-02T00:00:00Z", due_at: null },
].map((x) => ({ ...x, poster_id: OTHER, status: "OPEN", kind: "request", category: null, description: "" }));

await t("B156: recommendedTasks with near keeps in-person jobs within the radius and remote jobs from anywhere", async () => {
  const r = await runOp("recommendedTasks", { skills: ["errands"], limit: 10, near: { ...KONDAPUR, radiusKm: 10 } }, ctx(tableFake({ tasks: B156_TASKS })));
  assert.ok(r.ok);
  const ids = (r.data as { id: string }[]).map((x) => x.id);
  assert.deepEqual([...ids].sort(), ["kondapur", "kondapur-later", "remote", "remote-plain"]);
  // Best skills match first, newest first among equals.
  assert.deepEqual(ids, ["remote", "kondapur-later", "kondapur", "remote-plain"]);
  // No point given: every open request, as before (older apps keep working).
  const all = await runOp("recommendedTasks", { skills: ["errands"], limit: 10 }, ctx(tableFake({ tasks: B156_TASKS })));
  assert.equal((all.data as unknown[]).length, B156_TASKS.length);
});

await t("row K: workForYou ranks by learned skills, says why, skips posts already offered on and hidden skills", async () => {
  const tasks = [
    { id: "fix", title: "Fix the door", category: "Repairs & Maintenance", created_at: "2026-11-01T00:00:00Z" },
    { id: "fix-old", title: "Fix a shelf", category: "Repairs & Maintenance", created_at: "2026-10-01T00:00:00Z" },
    { id: "bake", title: "Bake a cake", category: "Other", created_at: "2026-11-20T00:00:00Z" },
    { id: "clean", title: "Clean the flat", category: "Home Services", created_at: "2026-11-21T00:00:00Z" },
  ].map((x) => ({ ...x, poster_id: OTHER, status: "OPEN", kind: "request", loc_lat: null, loc_lng: null, skills: [], description: "" }));
  const learned = [
    { worker_id: UID, category_key: "repair maintenance", category: "Repairs & Maintenance", skill: "Repairs", jobs_done: 3, last_done_at: "2026-11-25T00:00:00Z", hidden: false },
    { worker_id: UID, category_key: "home service", category: "Home Services", skill: null, jobs_done: 9, last_done_at: "2026-11-25T00:00:00Z", hidden: true },
  ];
  const bids = [{ task_id: "fix-old", worker_id: UID }];
  const r = await runOp("workForYou", { limit: 10 }, ctx(tableFake({ tasks, worker_learned_skills: learned, bids, profiles: [] })));
  assert.ok(r.ok);
  const out = r.data as { id: string; match_why: string | null }[];
  assert.deepEqual(out.map((x) => x.id), ["fix", "clean", "bake"]);
  assert.equal(out[0].match_why, "You did 3 Repairs jobs");
  assert.equal(out[1].match_why, null);
});

await t("B156: urgentTasks with near leaves out urgent jobs in other cities, soonest due first", async () => {
  const r = await runOp("urgentTasks", { limit: 6, near: { ...KONDAPUR, radiusKm: 10 } }, ctx(tableFake({ tasks: B156_TASKS })));
  assert.ok(r.ok);
  assert.deepEqual((r.data as { id: string }[]).map((x) => x.id), ["kondapur", "remote"]);
  const all = await runOp("urgentTasks", { limit: 6 }, ctx(tableFake({ tasks: B156_TASKS })));
  assert.deepEqual((all.data as { id: string }[]).map((x) => x.id), ["pune", "kl", "gurugram", "kondapur", "remote"]);
});

await t("migration 267: only a request can be an emergency, and an emergency stays in the urgent list", async () => {
  const task = { pillar: "x", title: "Puncture", benchmarkMinor: 25000, timeLimitMinutes: 120 };
  const f = fake(() => ({ data: [{ id: "t1" }], error: null }));
  assert.ok((await runOp("createTask", { ...task, flag: "emergency" }, ctx(f))).ok);
  const saved = f.calls.find((c) => c.table === "tasks" && steps(c, "insert").length > 0)!;
  assert.equal(inserted(saved).flag, "emergency");
  const g = fake(() => ({ data: [{ id: "t1" }], error: null }));
  const service = await runOp("createTask", { ...task, kind: "service", flag: "emergency" }, ctx(g));
  assert.ok(!service.ok && service.error.code === "BAD_ARGS");
  assert.ok(!g.calls.some((c) => c.table === "tasks" && steps(c, "insert").length > 0), "the listing is not saved");
  const tasks = [
    ...B156_TASKS,
    { ...B156_TASKS[0]!, id: "emergency", flag: "emergency", due_at: "2026-10-05T10:30:00Z" },
    { ...B156_TASKS[0]!, id: "plain", flag: "none", due_at: "2026-10-05T10:00:00Z" },
  ];
  const all = await runOp("urgentTasks", { limit: 8 }, ctx(tableFake({ tasks })));
  assert.deepEqual((all.data as { id: string }[]).map((x) => x.id), ["emergency", "pune", "kl", "gurugram", "kondapur", "remote"]);
});

await t("B156: a near job behind 70 newer far-away ones still matches the worker's skills", async () => {
  const f = tableFake({ tasks: farAndNear(70, { title: "Errand", skills: ["errands"], description: "" }) });
  const r = await runOp("recommendedTasks", { skills: ["errands"], near: { ...KONDAPUR, radiusKm: 5 } }, ctx(f));
  assert.deepEqual((r.data as { id: string }[]).map((x) => x.id), ["near"]);
});

await t("B156: a bad near is refused before any read", async () => {
  for (const near of ["here", { lat: 200, lng: 78, radiusKm: 5 }, { lat: 17, lng: 78 }]) {
    const f = fake();
    for (const op of ["recommendedTasks", "urgentTasks"]) {
      const r = await runOp(op, { near }, ctx(f));
      assert.ok(!r.ok && r.error.code === "BAD_ARGS", `${op} ${JSON.stringify(near)}`);
    }
    assert.equal(f.calls.length, 0);
  }
});

await t("B156 guest: recommendedTasks and urgentTasks with near read pinned posts in the box and remote ones", async () => {
  type A = { p_flag: string | null; p_pinned: boolean | null; p_limit: number; p_min_lat?: number; p_max_lat?: number; p_min_lng?: number | null; p_max_lng?: number | null };
  const f = fake((c) => {
    if (c.rpc !== "guest_open_posts" && c.rpc !== "guest_open_posts_near") return { data: [], error: null };
    const a = c.args as A;
    const list = B156_TASKS
      .filter((r) => a.p_flag == null || r.flag === a.p_flag)
      .filter((r) => a.p_pinned == null || (r.loc_lat !== null) === a.p_pinned)
      .filter((r) => a.p_min_lat === undefined || (r.loc_lat !== null && r.loc_lat >= a.p_min_lat && r.loc_lat <= a.p_max_lat!
        && (a.p_min_lng == null || (r.loc_lng! >= a.p_min_lng && r.loc_lng! <= a.p_max_lng!))))
      .sort((x, y) => (x.created_at < y.created_at ? 1 : -1))
      .slice(0, a.p_limit);
    return { data: list.map((x) => ({ ...x, poster: null })), error: null };
  });
  const near = { ...KONDAPUR, radiusKm: 10 };
  const rec = await runGuestOp("recommendedTasks", { skills: ["errands"], near }, ctx(f));
  assert.deepEqual((rec as { data: { id: string }[] }).data.map((x) => x.id), ["remote", "kondapur-later", "kondapur", "remote-plain"]);
  const urg = await runGuestOp("urgentTasks", { limit: 6, near }, ctx(f));
  assert.deepEqual((urg as { data: { id: string }[] }).data.map((x) => x.id), ["kondapur", "remote"]);
  assert.ok(f.calls.some((c) => c.rpc === "guest_open_posts_near"));
});

await t("B34: the search box holds the whole circle, and is dropped where it would wrap or be huge", () => {
  const b = nearBox({ lat: 17.44, lng: 78.35 }, 5)!;
  assert.ok(b.minLat < 17.44 - 5 / 111.2 && b.maxLat > 17.44 + 5 / 111.2);
  assert.ok(b.minLng !== null && b.maxLng !== null && b.minLng < 78.35 && b.maxLng > 78.35);
  // Every point on a 5 km circle is inside the box.
  for (let deg = 0; deg < 360; deg += 5) {
    const r = (deg * Math.PI) / 180;
    const dLat = (5 / 111.195) * Math.cos(r);
    const dLng = (5 / (111.195 * Math.cos((17.44 * Math.PI) / 180))) * Math.sin(r);
    const p = { lat: 17.44 + dLat * 0.999, lng: 78.35 + dLng * 0.999 };
    assert.ok(p.lat >= b.minLat && p.lat <= b.maxLat && p.lng >= b.minLng! && p.lng <= b.maxLng!, `point at ${deg} deg`);
  }
  const wrap = nearBox({ lat: 10, lng: 179.99 }, 50)!;
  assert.equal(wrap.minLng, null);
  assert.equal(wrap.maxLng, null);
  const pole = nearBox({ lat: 89.9, lng: 10 }, 50)!;
  assert.equal(pole.maxLat, 90);
  assert.equal(pole.minLng, null);
  assert.equal(nearBox({ lat: 17, lng: 78 }, 20000), null);
});

await t("helpers near a point come back nearest first, inside the radius, with only map-card fields", async () => {
  const here = { lat: 17.44, lng: 78.35 };
  const f = fake(() => ({ data: [
    { id: "far", skills: ["Cleaning"], loc_lat: 19.07, loc_lng: 72.87 },
    { id: "mid", skills: ["Plumbing"], loc_lat: 17.39, loc_lng: 78.49 },
    { id: "near", skills: ["Delivery"], loc_lat: 17.45, loc_lng: 78.36 },
  ], error: null }));
  const r = await runOp("workersNear", { ...here, radiusKm: 50, limit: 5 }, ctx(f));
  assert.ok(r.ok);
  assert.deepEqual((r.data as { id: string }[]).map((x) => x.id), ["near", "mid"]);
  const bad = await runOp("workersNear", { lat: 200, lng: 78, radiusKm: 5 }, ctx(f));
  assert.ok(!bad.ok && bad.error.code === "BAD_ARGS");
});

await t("helpers near a point carry their newest open service, and sellers without skills count too", async () => {
  const here = { lat: 17.44, lng: 78.35 };
  const f = fake((c) => {
    if (c.table === "tasks") {
      return { data: [
        { id: "s-new", poster_id: "near", title: "AC service", benchmark_minor: 39900, category: "Repairs" },
        { id: "s-old", poster_id: "near", title: "Fridge fix", benchmark_minor: 54900, category: "Repairs" },
        { id: "s-seller", poster_id: "seller", title: "Logo design", benchmark_minor: 99900, category: "Design" },
      ], error: null };
    }
    const asked = c.steps.find(([name]) => name === "in");
    if (asked) return { data: [{ id: "seller", skills: [], loc_lat: 17.43, loc_lng: 78.37 }], error: null };
    return { data: [{ id: "near", skills: ["AC repair"], loc_lat: 17.45, loc_lng: 78.36 }, { id: "plain", skills: ["Plumbing"], loc_lat: 17.46, loc_lng: 78.35 }], error: null };
  });
  const r = await runOp("workersNear", { ...here, radiusKm: 50, limit: 5 }, ctx(f));
  assert.ok(r.ok);
  const list = r.data as { id: string; top_service: { id: string; price_minor: number } | null; service_count: number }[];
  const byId = Object.fromEntries(list.map((x) => [x.id, x]));
  assert.deepEqual(Object.keys(byId).sort(), ["near", "plain", "seller"]);
  assert.equal(byId.near!.top_service?.id, "s-new");
  assert.equal(byId.near!.service_count, 2);
  assert.equal(byId.seller!.top_service?.price_minor, 99900);
  assert.equal(byId.plain!.top_service, null);
  assert.equal(byId.plain!.service_count, 0);
  // Only open, unexpired services, never the caller's own.
  const tasks = f.calls.find((c) => c.table === "tasks")!;
  assert.ok(tasks.steps.some(([n, args]) => n === "eq" && args[0] === "status" && args[1] === "OPEN"));
  assert.ok(tasks.steps.some(([n, args]) => n === "neq" && args[0] === "poster_id"));
});

await t("B86: every list of open tasks leaves out a City Hunt that has stopped taking finds", async () => {
  const f = fake(() => ({ data: [], error: null }));
  await runOp("listOpenTasks", {}, ctx(f));
  await runOp("recommendedTasks", { skills: ["tap"] }, ctx(f));
  await runOp("remoteTasks", {}, ctx(f));
  const reads = f.calls.filter((x) => x.table === "tasks");
  assert.ok(reads.length >= 3);
  for (const c of reads) {
    assert.ok(
      c.steps.some(([n, args]) => n === "or" && String(args[0]).startsWith("hunt_until.is.null,hunt_until.gt.")),
      "a read of open tasks must ask for hunt_until empty or ahead",
    );
  }
});

await t("B68: workersNear finds a nearby seller's older listing behind 600 newer far-away ones, and keeps unpinned listings", async () => {
  const listing = (id: string, poster: string, at: { lat: number; lng: number } | null, created: string) => ({
    id, poster_id: poster, status: "OPEN", kind: "service", title: id, benchmark_minor: 50000, category: null,
    loc_lat: at?.lat ?? null, loc_lng: at?.lng ?? null, created_at: created,
  });
  const far = Array.from({ length: 600 }, (_, i) =>
    listing(`far-${i}`, `far-seller-${i}`, { lat: 19.07, lng: 72.87 }, `2026-10-05T09:${String(i % 60).padStart(2, "0")}:00Z`));
  const person = (id: string, skills: string[], lat: number, lng: number) =>
    ({ id, onboarded_at: "2026-01-01", deleted_at: null, skills, loc_lat: lat, loc_lng: lng, last_seen_at: "2026-09-01T00:00:00Z" });
  const f = tableFake({
    profiles: [person("seller", [], 17.45, 78.36), person("helper", ["Plumbing"], 17.46, 78.35)],
    tasks: [
      ...far,
      ...Array.from({ length: 600 }, (_, i) => listing(`remote-${i}`, `remote-seller-${i}`, null, `2026-10-04T09:${String(i % 60).padStart(2, "0")}:00Z`)),
      listing("near-old", "seller", { lat: 17.45, lng: 78.36 }, "2026-08-01T00:00:00Z"),
      listing("unpinned", "helper", null, "2026-10-05T10:00:00Z"),
    ],
  });
  const r = await runOp("workersNear", { ...KONDAPUR, radiusKm: 5, limit: 12 }, ctx(f));
  assert.ok(r.ok);
  const byId = Object.fromEntries((r.data as { id: string; top_service: { id: string } | null }[]).map((x) => [x.id, x]));
  assert.deepEqual(Object.keys(byId).sort(), ["helper", "seller"]);
  assert.equal(byId.seller!.top_service?.id, "near-old");
  assert.equal(byId.helper!.top_service?.id, "unpinned");
});

await t("B68: workersNear asks for sellers 100 ids at a time", async () => {
  const sellers = Array.from({ length: 250 }, (_, i) => `seller-${i}`);
  const f = fake((c) => {
    if (c.table === "tasks") return { data: sellers.map((s) => ({ id: `s-${s}`, poster_id: s, title: "x", benchmark_minor: 100 })), error: null };
    const asked = steps(c, "in")[0];
    if (asked) return { data: (asked[1] as string[]).map((id) => ({ id, skills: [], loc_lat: 17.45, loc_lng: 78.36 })), error: null };
    return { data: [], error: null };
  });
  const r = await runOp("workersNear", { ...KONDAPUR, radiusKm: 5, limit: 50 }, ctx(f));
  assert.ok(r.ok);
  const asks = f.calls.filter((c) => c.table === "profiles" && steps(c, "in").length > 0).map((c) => (steps(c, "in")[0]![1] as string[]).length);
  assert.deepEqual(asks, [100, 100, 50]);
  assert.equal((r.data as unknown[]).length, 50);
});

await t("B69: usernameAvailable says a reserved name is taken, as saving it would fail", async () => {
  const f = fake(() => ({ data: null, error: null }));
  for (const name of ["admin", "Admin", " support ", "taskdrop"]) {
    const r = await runOp("usernameAvailable", { username: name }, ctx(f));
    assert.ok(r.ok);
    assert.equal(r.data, false, name);
  }
  assert.equal(f.calls.length, 0);
  const free = await runOp("usernameAvailable", { username: "asha_k" }, ctx(f));
  assert.ok(free.ok);
  assert.equal(free.data, true);
});

await t("a review goes through the contact check of posts and bios; ordinary praise passes", async () => {
  const send = async (comment: string | null) => {
    const f = fake(() => ({ data: { id: "r1" }, error: null }));
    return { r: await runOp("submitReview", { taskId: TASK, rating: 5, comment }, ctx(f)), calls: f.calls };
  };
  for (const comment of ["Call him on 98765 43210", "Write to asha@example.com", "See www.example.com", "Lives at flat 302, 2nd floor"]) {
    const { r, calls } = await send(comment);
    assert.ok(!r.ok, comment);
    assert.equal(r.error.code, "CONTACT_DETAILS", comment);
    assert.match(r.error.message, /^A review is public\./);
    assert.equal(calls.length, 0, comment);
  }
  for (const comment of [null, "Came on time and fixed 2 taps in 30 minutes. Paid 500.",
    "On time · Great communication · Fair price · Went the extra mile · Careful work"]) {
    const { r, calls } = await send(comment);
    assert.ok(r.ok, String(comment));
    assert.deepEqual(calls[0]?.args, { p_task_id: TASK, p_rating: 5, p_comment: comment });
  }
});

await t("409: a hidden person's username shows as taken; if that cannot be asked, saving decides", async () => {
  const ask = async (answer: { data: unknown; error: unknown }) => {
    const f = fake((c) => (c.rpc === "username_taken" ? answer : { data: null, error: null }) as never);
    const r = await runOp("usernameAvailable", { username: "Asha_K" }, ctx(f));
    assert.ok(r.ok);
    assert.deepEqual(f.calls.find((c) => c.rpc === "username_taken")?.args, { p_username: "asha_k" });
    return r.data;
  };
  assert.equal(await ask({ data: true, error: null }), false);
  assert.equal(await ask({ data: false, error: null }), true);
  assert.equal(await ask({ data: null, error: { code: "PGRST202", message: "no function" } }), true);
});

await t("a helper's services are their open listings, asked by id", async () => {
  const f = fake(() => ({ data: [{ id: "s1", poster_id: OTHER, kind: "service" }], error: null }));
  const r = await runOp("workerServices", { userId: OTHER }, ctx(f));
  assert.ok(r.ok);
  const q = f.calls[0]!;
  assert.ok(q.steps.some(([n, args]) => n === "eq" && args[0] === "poster_id" && args[1] === OTHER));
  assert.ok(q.steps.some(([n, args]) => n === "eq" && args[0] === "kind" && args[1] === "service"));
  const bad = await runOp("workerServices", { userId: "nope" }, ctx(f));
  assert.ok(!bad.ok && bad.error.code === "BAD_ARGS");
});

// ------------------------------------------------------------------- media --

await t("uploads go to a server-chosen path in the caller's own folder", async () => {
  const f = fake();
  const r = await runOp("createUpload", { purpose: "proof", ext: "PDF" }, ctx(f));
  assert.ok(r.ok);
  const out = r.data as { path: string; url: string };
  assert.match(out.path, new RegExp(`^${UID}/proof-\\d+-[a-z0-9]{10}\\.pdf$`));
  assert.equal(f.storageCalls[0].bucket, "task-media");
  const badExt = await runOp("createUpload", { purpose: "task", ext: "../x" }, ctx(f));
  assert.ok(!badExt.ok && badExt.error.code === "BAD_ARGS");
});

await t("uploads take only the file types the bucket holds (H95)", async () => {
  const f = fake();
  for (const ext of ["jpg", "mp4", "pdf", "docx", "csv"]) {
    assert.ok((await runOp("createUpload", { purpose: "task", ext }, ctx(f))).ok, ext);
  }
  for (const ext of ["html", "svg", "exe", "js"]) {
    const r = await runOp("createUpload", { purpose: "task", ext }, ctx(f));
    assert.ok(!r.ok && r.error.code === "UPLOAD", ext);
  }
});

await t("a file can only be removed from the caller's own folder", async () => {
  const f = fake();
  assert.ok((await runOp("removeMedia", { path: `${UID}/a.jpg` }, ctx(f))).ok);
  for (const path of [`${OTHER}/a.jpg`, `${UID}/../${OTHER}/a.jpg`]) {
    const r = await runOp("removeMedia", { path }, ctx(f));
    assert.ok(!r.ok && r.error.code === "BAD_ARGS", path);
  }
  assert.equal(f.storageCalls.length, 1);
});

await t("signing many files is one call, answered as { path: url }", async () => {
  const f = fake();
  const r = await runOp("signMedia", { paths: ["a/1.jpg", "a/2.jpg", "a/1.jpg"] }, ctx(f));
  assert.ok(r.ok);
  assert.deepEqual(r.data, { "a/1.jpg": "https://x/sign/a/1.jpg", "a/2.jpg": "https://x/sign/a/2.jpg" });
  assert.equal(f.storageCalls.length, 1);
});

// Made-up keys for the test only; they open nothing.
const IK: ImageKitConfig = { publicKey: "public_testkey", privateKey: "private_testkey", urlEndpoint: "https://ik.imagekit.io/demo", env: "local" };
const MEDIA_ID = "55555555-5555-4555-8555-555555555555";
const MEDIA_PATH = `/local/u/${UID}/${MEDIA_ID}.jpg`;

await t("a picture upload gets an address for one server-chosen path and a pending registry row", async () => {
  const f = fake();
  const r = await runOp("createUpload", { purpose: "task", kind: "image", mime: "image/jpeg", ext: "jpg" }, ctx(f, { imagekit: IK }));
  assert.ok(r.ok);
  const out = r.data as { provider: string; id: string; ref: string; upload: Record<string, unknown> };
  assert.equal(out.provider, "imagekit");
  assert.equal(out.ref, `media:${out.id}`);
  const u = out.upload;
  assert.equal(u.folder, `/local/u/${UID}`);
  assert.equal(u.fileName, `${out.id}.jpg`);
  assert.equal(u.publicKey, "public_testkey");
  const place = `/local/u/${UID}/${out.id}.jpg`;
  const signature = createHmac("sha256", IK.privateKey).update(`photo-upload\n${place}\n${u.expire}`).digest("hex");
  assert.equal(u.url, `https://ref.supabase.co/functions/v1/photo-upload${place}?e=${u.expire}&s=${signature}`);
  // Nothing ImageKit itself would take is given out.
  assert.notEqual(u.signature, createHmac("sha1", IK.privateKey).update(`${u.token}${u.expire}`).digest("hex"));
  assert.ok(JSON.stringify(out).indexOf(IK.privateKey) < 0, "the private key must never be sent to the app");
  assert.equal(f.storageCalls.length, 0, "nothing goes to Supabase Storage");
  const begin = f.calls.find((c) => c.rpc === "media_begin")!;
  assert.deepEqual(begin.args, {
    p_id: out.id, p_provider: "imagekit", p_purpose: "task", p_kind: "image", p_mime: "image/jpeg", p_path: `/local/u/${UID}/${out.id}.jpg`,
  });
  for (const bad of [{ mime: "image/svg+xml" }, { mime: "application/pdf" }, {}]) {
    const x = await runOp("createUpload", { purpose: "task", kind: "image", ...bad }, ctx(fake(), { imagekit: IK }));
    assert.ok(!x.ok && x.error.code === "BAD_ARGS", JSON.stringify(bad));
  }
});

await t("without ImageKit's keys, or for videos and documents, uploads go to Supabase as before and are recorded", async () => {
  const noKeys = fake();
  const a = await runOp("createUpload", { purpose: "task", kind: "image", mime: "image/jpeg", ext: "jpg" }, ctx(noKeys));
  assert.ok(a.ok && typeof (a.data as { url?: string }).url === "string");
  assert.equal(noKeys.storageCalls.length, 1);
  const video = fake();
  const b = await runOp("createUpload", { purpose: "task", kind: "video", ext: "mp4" }, ctx(video, { imagekit: IK }));
  assert.ok(b.ok && (b.data as { path: string }).path.startsWith(`${UID}/`));
  const rec = video.calls.find((c) => c.rpc === "media_begin")!.args as Record<string, unknown>;
  assert.equal(rec.p_provider, "supabase");
  assert.equal(rec.p_kind, "video");
  // An old app sends no kind; it is worked out from the extension.
  const old = fake();
  await runOp("createUpload", { purpose: "proof", ext: "pdf" }, ctx(old));
  assert.equal((old.calls.find((c) => c.rpc === "media_begin")!.args as Record<string, unknown>).p_kind, "file");
  // No record, no upload: the bucket takes only files that are on the list (migration 416).
  const broken = fake((c) => (c.rpc === "media_begin" ? { data: null, error: { message: "no such function" } } : { data: [], error: null }));
  const refused = await runOp("createUpload", { purpose: "task", ext: "jpg" }, ctx(broken));
  assert.ok(!refused.ok && refused.error.code === "UPLOAD");
  assert.equal(broken.storageCalls.length, 0, "no upload address is made");
});

await t("in production a picture never goes to Supabase Storage, however it is labelled; staging, videos and documents still do (H38)", async () => {
  const prod = parseControls({ platform: "android", environment: "production" })!;
  const staging = parseControls({ platform: "android", environment: "staging" })!;
  for (const args of [
    { purpose: "task", kind: "image", mime: "image/jpeg", ext: "jpg" }, // ImageKit not configured
    { purpose: "task", ext: "jpg" }, // an old app sends no kind
    { purpose: "task", ext: "PNG" },
    { purpose: "task", kind: "video", ext: "jpg" }, // a picture called a video
    { purpose: "proof", kind: "file", ext: "heic" }, // a picture called a document
  ]) {
    const f = fake();
    const r = await runOp("createUpload", args, ctx(f, { controls: prod }));
    assert.ok(!r.ok && r.error.code === "UPLOAD", JSON.stringify(args));
    assert.equal(f.storageCalls.length, 0, "no upload URL is handed out");
    assert.equal(f.calls.filter((c) => c.rpc === "media_begin").length, 0);
  }
  // With ImageKit set, a production picture still goes to ImageKit.
  const viaIk = await runOp("createUpload", { purpose: "task", kind: "image", mime: "image/jpeg", ext: "jpg" }, ctx(fake(), { controls: prod, imagekit: IK }));
  assert.ok(viaIk.ok && (viaIk.data as { provider: string }).provider === "imagekit");
  // Videos and documents are not pictures.
  for (const args of [{ purpose: "task", kind: "video", ext: "mp4" }, { purpose: "proof", kind: "file", ext: "pdf" }]) {
    assert.ok((await runOp("createUpload", args, ctx(fake(), { controls: prod }))).ok, JSON.stringify(args));
  }
  // Staging keeps the fallback.
  assert.ok((await runOp("createUpload", { purpose: "task", ext: "jpg" }, ctx(fake(), { controls: staging }))).ok);
});

await t("a daily upload limit written by media_begin stops the upload, for pictures and for files; other failures do not leak", async () => {
  const limit = { message: "You have reached today's upload limit. Please try again tomorrow.", code: "P0001" };
  const refuse = () => fake((c) => (c.rpc === "media_begin" ? { data: null, error: limit } : { data: [], error: null }));
  for (const [args, opts] of [
    [{ purpose: "task", kind: "image", mime: "image/jpeg" }, { imagekit: IK }],
    [{ purpose: "proof", kind: "video", ext: "mp4" }, {}],
  ] as const) {
    const r = await runOp("createUpload", args, ctx(refuse(), opts));
    assert.ok(!r.ok && r.error.message === limit.message, JSON.stringify(args));
  }
  // A picture whose registry write fails for another reason still gets the plain message, not the database's.
  const other = fake((c) => (c.rpc === "media_begin" ? { data: null, error: { message: "relation media does not exist", code: "42P01" } } : { data: [], error: null }));
  const r = await runOp("createUpload", { purpose: "task", kind: "image", mime: "image/jpeg" }, ctx(other, { imagekit: IK }));
  assert.ok(!r.ok && r.error.message === "Could not start the upload");
});

const pendingRow = { id: MEDIA_ID, path: MEDIA_PATH, provider: "imagekit", status: "pending", provider_file_id: null };
const goodFile = { fileId: "f1", filePath: MEDIA_PATH, fileType: "image", size: 2_000_000, isPrivateFile: true };

function ikFetch(details: Record<string, unknown> | null) {
  const calls: { url: string; method: string }[] = [];
  const fetcher = async (url: string, init?: { method?: string }) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method });
    if (method === "DELETE") return { ok: true, status: 204, json: async () => null };
    return details
      ? { ok: true, status: 200, json: async () => details }
      : { ok: false, status: 404, json: async () => null };
  };
  return { fetcher, calls };
}
const attachDb = (row: Record<string, unknown> | null) =>
  fake((c) => {
    if (c.table === "media") return { data: row ? [row] : [], error: null };
    if (c.rpc === "media_attach") return { data: `media:${MEDIA_ID}`, error: null };
    return { data: null, error: null };
  });

await t("attaching checks with ImageKit that the file is the one we named, private, a picture and not too big", async () => {
  const ik = ikFetch(goodFile);
  const f = attachDb(pendingRow);
  const r = await runOp("attachMedia", { id: MEDIA_ID, fileId: "f1" }, ctx(f, { imagekit: IK, fetcher: ik.fetcher }));
  assert.ok(r.ok);
  assert.deepEqual(r.data, { ref: `media:${MEDIA_ID}`, bytes: 2_000_000 });
  assert.deepEqual(f.calls.find((c) => c.rpc === "media_attach")!.args, { p_id: MEDIA_ID, p_provider_file_id: "f1", p_bytes: 2_000_000 });
  assert.equal(ik.calls[0].url, "https://api.imagekit.io/v1/files/f1/details");
  const row = f.calls.find((c) => c.table === "media")!;
  assert.deepEqual(steps(row, "eq"), [["id", MEDIA_ID], ["owner", UID]], "only the caller's own upload");
});

await t("a fileId that points somewhere else is refused and nothing is deleted", async () => {
  const ik = ikFetch({ ...goodFile, filePath: `/local/u/${OTHER}/theirs.jpg` });
  const f = attachDb(pendingRow);
  const r = await runOp("attachMedia", { id: MEDIA_ID, fileId: "f1" }, ctx(f, { imagekit: IK, fetcher: ik.fetcher }));
  assert.ok(!r.ok && r.error.code === "UPLOAD");
  assert.ok(!ik.calls.some((c) => c.method === "DELETE"), "somebody else's file is never touched");
  assert.ok(!f.calls.some((c) => c.rpc === "media_attach"));
});

await t("our own file that is not acceptable (not a picture, public, or too big) is removed and refused", async () => {
  for (const bad of [{ fileType: "non-image" }, { isPrivateFile: false }, { size: 16 * 1024 * 1024 }, { size: 0 }]) {
    const ik = ikFetch({ ...goodFile, ...bad });
    const f = attachDb(pendingRow);
    const r = await runOp("attachMedia", { id: MEDIA_ID, fileId: "f1" }, ctx(f, { imagekit: IK, fetcher: ik.fetcher }));
    assert.ok(!r.ok && r.error.code === "UPLOAD", JSON.stringify(bad));
    assert.ok(ik.calls.some((c) => c.method === "DELETE" && c.url.endsWith("/files/f1")), JSON.stringify(bad));
    assert.ok(f.calls.some((c) => c.rpc === "media_discard"));
    assert.ok(!f.calls.some((c) => c.rpc === "media_attach"));
  }
});

await t("attaching twice is harmless; an unknown, someone else's or finished upload is refused", async () => {
  const done = attachDb({ ...pendingRow, status: "attached", provider_file_id: "f1" });
  const ik = ikFetch(goodFile);
  const again = await runOp("attachMedia", { id: MEDIA_ID, fileId: "f1" }, ctx(done, { imagekit: IK, fetcher: ik.fetcher }));
  assert.deepEqual(again.ok && again.data, { ref: `media:${MEDIA_ID}` });
  assert.equal(ik.calls.length, 0, "nothing to ask ImageKit the second time");
  const other = await runOp("attachMedia", { id: MEDIA_ID, fileId: "f2" }, ctx(done, { imagekit: IK, fetcher: ik.fetcher }));
  assert.ok(!other.ok && other.error.code === "UPLOAD");
  const none = await runOp("attachMedia", { id: MEDIA_ID, fileId: "f1" }, ctx(attachDb(null), { imagekit: IK, fetcher: ik.fetcher }));
  assert.ok(!none.ok && none.error.code === "BAD_ARGS");
  const off = await runOp("attachMedia", { id: MEDIA_ID, fileId: "f1" }, ctx(attachDb(pendingRow)));
  assert.ok(!off.ok && off.error.code === "UPLOAD");
  const junk = await runOp("attachMedia", { id: MEDIA_ID, fileId: "../etc" }, ctx(attachDb(pendingRow), { imagekit: IK, fetcher: ik.fetcher }));
  assert.ok(!junk.ok && junk.error.code === "BAD_ARGS");
  const gone = await runOp("attachMedia", { id: MEDIA_ID, fileId: "f1" }, ctx(attachDb(pendingRow), { imagekit: IK, fetcher: ikFetch(null).fetcher }));
  assert.ok(!gone.ok && gone.error.code === "UPLOAD");
});

await t("signing a media ref returns a signed ImageKit URL at the size asked for; storage paths still work; unreadable refs are left out", async () => {
  const mine = `media:${MEDIA_ID}`;
  const theirs = "media:66666666-6666-4666-8666-666666666666";
  const f = fake((c) => (c.rpc === "media_resolve"
    ? { data: [{ ref: mine, provider: "imagekit", provider_file_id: "f1", path: MEDIA_PATH, kind: "image" }], error: null }
    : { data: null, error: null }));
  const r = await runOp("signMedia", { paths: [mine, theirs, "a/1.jpg"], size: "thumb" }, ctx(f, { imagekit: IK }));
  assert.ok(r.ok);
  const out = r.data as Record<string, string>;
  assert.deepEqual(Object.keys(out).sort(), [mine, "a/1.jpg"].sort());
  const expiry = Number(new URL(out[mine]).searchParams.get("ik-t"));
  const rest = `tr:w-200,h-200,c-at_max,q-80,f-auto${MEDIA_PATH}`;
  assert.equal(out[mine], `https://ik.imagekit.io/demo/${rest}?ik-t=${expiry}&ik-s=${createHmac("sha1", IK.privateKey).update(`${rest}${expiry}`).digest("hex")}`);
  assert.deepEqual(f.calls.find((c) => c.rpc === "media_resolve")!.args, { p_refs: [mine, theirs] });
  assert.equal(f.storageCalls.length, 1, "only the plain path goes to Supabase Storage");
  // An old app sends no size and still gets a picture it can show.
  const old = await runOp("signMedia", { paths: [mine] }, ctx(f, { imagekit: IK }));
  assert.match((old.ok && (old.data as Record<string, string>)[mine]) || "", /tr:w-1600,h-1600/);
  const badSize = await runOp("signMedia", { paths: [mine], size: "huge" }, ctx(f, { imagekit: IK }));
  assert.ok(!badSize.ok && badSize.error.code === "BAD_ARGS");
  // No ImageKit keys: refs cannot be shown, and nothing is asked of the database.
  const none = fake();
  const noKeys = await runOp("signMedia", { paths: [mine] }, ctx(none));
  assert.deepEqual(noKeys.ok && noKeys.data, {});
  assert.ok(!none.calls.some((c) => c.rpc === "media_resolve"));
});

await t("a media ref can only be saved on a record when it is the caller's own finished upload for that purpose", async () => {
  const task = { pillar: "x", title: "Fix a tap", benchmarkMinor: 5000, timeLimitMinutes: 60 };
  const ref = `media:${MEDIA_ID}`;
  const owned = fake((c) => (c.table === "media" ? { data: [{ id: MEDIA_ID }], error: null } : { data: [{ id: "t1" }], error: null }));
  assert.ok((await runOp("createTask", { ...task, media: { kind: "image", path: ref } }, ctx(owned))).ok);
  const q = owned.calls.find((c) => c.table === "media")!;
  assert.deepEqual(steps(q, "eq"), [["id", MEDIA_ID], ["owner", UID], ["status", "attached"], ["kind", "image"]]);
  assert.deepEqual(steps(q, "in"), [["purpose", ["task"]]]);
  const notMine = fake((c) => (c.table === "media" ? { data: [], error: null } : { data: [{ id: "t1" }], error: null }));
  const refused = await runOp("createTask", { ...task, media: { kind: "image", path: ref } }, ctx(notMine));
  assert.ok(!refused.ok && refused.error.code === "BAD_ARGS");
  assert.ok(!notMine.calls.some((c) => c.table === "tasks"), "the task is not saved");
  const junk = await runOp("createTask", { ...task, media: { kind: "image", path: "media:not-a-uuid" } }, ctx(owned));
  assert.ok(!junk.ok && junk.error.code === "BAD_ARGS");

  const avatar = fake((c) => (c.table === "media" ? { data: [], error: null } : { data: [{ id: UID }], error: null }));
  const a = await runOp("updateProfile", { avatarUrl: ref }, ctx(avatar));
  assert.ok(!a.ok && a.error.code === "BAD_ARGS");
  assert.ok(!avatar.calls.some((c) => c.table === "profiles"));

  const proof = fake((c) => (c.table === "media" ? { data: [], error: null } : { data: [{ id: "p1" }], error: null }));
  const p = await runOp("submitProof", { taskId: TASK, summary: "done", files: [{ path: ref, kind: "image", name: "Photo" }] }, ctx(proof));
  assert.ok(!p.ok && p.error.code === "BAD_ARGS");

  const chat = fake((c) => (c.table === "media" ? { data: [], error: null } : { data: { id: "m1" }, error: null }));
  const m = await runOp("sendMessage", { taskId: TASK, body: `::media::${ref}` }, ctx(chat));
  assert.ok(!m.ok && m.error.code === "BAD_ARGS");
  assert.ok(!chat.calls.some((c) => c.table === "messages"));
  // An ordinary message, and an old storage path, are untouched by all this.
  const plain = fake();
  assert.ok((await runOp("sendMessage", { taskId: TASK, body: "hello" }, ctx(plain))).ok);
  assert.ok(!plain.calls.some((c) => c.table === "media"));
});

await t("a plain storage path can only be saved on a record when it is in the caller's own folder (B59)", async () => {
  const theirs = `${OTHER}/proof-123.jpg`;
  const refusedOps: [string, Record<string, unknown>, string][] = [
    ["updateProfile", { avatarUrl: theirs }, "profiles"],
    ["updateProfile", { avatarUrl: `${UID}/../${OTHER}/proof-123.jpg` }, "profiles"],
    ["updateProfile", { avatarUrl: "proof-123.jpg" }, "profiles"],
    ["updateProfile", { avatarUrl: "https://example.com/a.jpg" }, "profiles"],
    ["updateProfile", { avatarUrl: "https://lh3.googleusercontent.com.example.com/a.jpg" }, "profiles"],
    ["sendMessage", { taskId: TASK, body: `::media::${theirs}` }, "messages"],
    ["submitProof", { taskId: TASK, summary: "Finished the work", files: [{ path: theirs, kind: "image", name: "Photo" }] }, "task_proofs"],
  ];
  for (const [op, args, table] of refusedOps) {
    const f = fake();
    const r = await runOp(op, args, ctx(f));
    assert.ok(!r.ok && r.error.code === "BAD_ARGS", `${op} ${JSON.stringify(args).slice(0, 60)}`);
    assert.ok(!f.calls.some((c) => c.table === table), `${op} reached ${table}`);
  }
  // The caller's own folder, the photo of a Google sign-in and clearing the avatar still work.
  const allowed: [string, Record<string, unknown>][] = [
    ["updateProfile", { avatarUrl: `${UID}/avatar.jpg` }],
    ["updateProfile", { avatarUrl: "https://lh3.googleusercontent.com/a/photo.jpg" }],
    ["updateProfile", { avatarUrl: null }],
    ["sendMessage", { taskId: TASK, body: `::media::${UID}/1765612345678-a1b2c3d4e5.jpg` }],
    ["submitProof", { taskId: TASK, summary: "Finished the work", files: [{ path: `${UID}/after.jpg`, kind: "image", name: "Photo" }] }],
  ];
  for (const [op, args] of allowed) {
    const f = fake((c) => ({ data: c.table === "messages" ? { id: "m1" } : [{ id: "r1" }], error: null }));
    const r = await runOp(op, args, ctx(f));
    assert.ok(r.ok, `${op} ${JSON.stringify(args).slice(0, 60)}`);
  }
});

await t("a proof file is stored with the fields a proof has, each of its own type", async () => {
  const f = fake(() => ({ data: [{ id: "p1" }], error: null }));
  const path = `${UID}/proof-1765612345678-a1b2c3d4e5.jpg`;
  const r = await runOp("submitProof", { taskId: TASK, summary: "Finished the work", files: [
    { path, kind: "image", name: " Photo ", label: "after", more: { a: 1 } },
    { path, kind: "file", name: { a: 1 }, label: "other" },
  ] }, ctx(f));
  assert.ok(r.ok);
  const saved = inserted(f.calls.find((c) => c.table === "task_proofs")!);
  assert.deepEqual(saved.files, [{ path, kind: "image", name: "Photo", label: "after" }, { path, kind: "file" }]);
  const bad = await runOp("submitProof", { taskId: TASK, summary: "Finished the work", files: [{ path, kind: "page" }] }, ctx(fake()));
  assert.ok(!bad.ok && bad.error.code === "BAD_ARGS");
});

await t("removing a media ref asks the database to discard it; only the owner's unused pictures go", async () => {
  const f = fake();
  assert.ok((await runOp("removeMedia", { path: `media:${MEDIA_ID}` }, ctx(f))).ok);
  assert.deepEqual(f.calls.find((c) => c.rpc === "media_discard")!.args, { p_ref: `media:${MEDIA_ID}` });
  assert.equal(f.storageCalls.length, 0);
});

await t("attaching a picture counts against the upload limit", () => {
  assert.equal(rateBucket("attachMedia"), "upload");
});

await t("deleting an account passes the confirmation through and removes the files the database lists", async () => {
  const removed: string[][] = [];
  const f = fake((c) =>
    c.rpc === "delete_my_account" ? { data: { files: [`${UID}/a.jpg`, 7, `${UID}/b.jpg`] }, error: null } : { data: null, error: null });
  const r = await runOp("deleteMyAccount", { confirm: "DELETE MY ACCOUNT" }, ctx(f, { removeOwnFiles: async (p: string[]) => { removed.push(p); } }));
  assert.ok(r.ok);
  assert.deepEqual(f.calls[0].args, { p_confirm: "DELETE MY ACCOUNT" });
  assert.deepEqual(removed, [[`${UID}/a.jpg`, `${UID}/b.jpg`]]);
  assert.equal(rateBucket("deleteMyAccount"), "write");
});

await t("a refused account deletion says why and removes nothing", async () => {
  let removed = false;
  const f = fake(() => ({ data: null, error: { message: "You have ₹250.00 in your wallet. Withdraw it first.", code: "P0001" } }));
  const r = await runOp("deleteMyAccount", { confirm: "DELETE MY ACCOUNT" }, ctx(f, { removeOwnFiles: async () => { removed = true; } }));
  assert.ok(!r.ok);
  assert.match(r.error.message, /Withdraw it first/);
  assert.equal(removed, false);
  const missing = await runOp("deleteMyAccount", {}, ctx(fake()));
  assert.ok(!missing.ok && missing.error.code === "BAD_ARGS");
});

await t("money and other writes get the tight rate limit, uploads the tightest", () => {
  for (const op of ["lockBid", "requestWithdrawal", "placeBid", "sendMessage", "removeMedia"]) assert.equal(rateBucket(op), "write", op);
  for (const op of ["listOpenTasks", "getWallet", "signMedia", "nope", undefined]) assert.equal(rateBucket(op), "read", String(op));
  assert.equal(rateBucket("createUpload"), "upload");
  assert.ok(RATE_LIMITS.upload < RATE_LIMITS.write && RATE_LIMITS.write < RATE_LIMITS.read);
});

await t("a person the limiter refused is remembered for a minute, then forgotten", () => {
  let clock = 1_000;
  const seen = new RecentlyLimited(60_000, () => clock);
  assert.equal(seen.has(UID), false);
  seen.mark(UID);
  assert.equal(seen.has(UID), true);
  assert.equal(seen.has(OTHER), false, "only that person");
  clock += 59_999;
  assert.equal(seen.has(UID), true);
  clock += 1;
  assert.equal(seen.has(UID), false, "expired");
});

await t("the refused-people list cannot grow without bound", () => {
  let clock = 0;
  const seen = new RecentlyLimited(60_000, () => clock);
  for (let i = 0; i < 499; i++) seen.mark(`u${i}`);
  clock += 60_000;
  seen.mark("fresh");
  assert.equal(seen.has("u0"), false, "stale entries are dropped first");
  assert.equal(seen.has("fresh"), true);
  for (let i = 0; i < 600; i++) seen.mark(`v${i}`);
  assert.equal(seen.has("v599"), true, "the newest is kept");
});

// ------------------------------------------------------- app controls --

/** Controls as get_app_controls would hand them back, with a few things changed. */
const controlsWith = (patch: Record<string, unknown> = {}): Controls => parseControls({ platform: "android", ...patch })!;
const headers = (h: Record<string, string>) => ({ get: (n: string) => h[n.toLowerCase()] ?? null });

await t("the platform and app version come from the request headers; anything else is the old app", () => {
  assert.deepEqual(readClient(headers({ "x-taskdrop-platform": "Android", "x-taskdrop-app-version": "1.2.0" })), { platform: "android", appVersion: "1.2.0" });
  assert.deepEqual(readClient(headers({})), { platform: null, appVersion: null });
  assert.deepEqual(readClient(headers({ "x-taskdrop-platform": "toaster", "x-taskdrop-app-version": "v1; drop table" })), { platform: null, appVersion: null });
});

await t("with everything on, nothing is refused", async () => {
  const f = fake();
  for (const op of ["createTask", "placeBid", "startPromotion", "sendMessage", "listOpenTasks"]) {
    assert.equal(refusalFor(op, controlsWith()), null, op);
  }
  assert.equal(refusalFor("createTask", null), null, "unreadable switches never refuse");
  const r = await runOp("touchPresence", {}, ctx(f, { controls: controlsWith() }));
  assert.ok(r.ok);
});

await t("a switch that is off refuses its own operations with a typed error, and leaves the rest alone", async () => {
  const cases: [string, string, Record<string, unknown>][] = [
    ["posting", "createTask", { pillar: "x", title: "t", benchmarkMinor: 1, timeLimitMinutes: 1 }],
    ["bidding", "placeBid", { taskId: TASK, priceMinor: 1, timeLimitMinutes: 1 }],
    ["bidding", "updateBid", { bidId: BID, priceMinor: 1, timeLimitMinutes: 1 }],
    ["promotions", "startPromotion", { taskId: TASK, days: 3, amountMinor: 500 }],
    ["chat_photos", "sendMessage", { taskId: TASK, body: "::media::" + UID + "/a.jpg" }],
    ["chat_photos", "createUpload", { purpose: "chat", ext: "jpg" }],
  ];
  for (const [feature, op, args] of cases) {
    const f = fake();
    const r = await runOp(op, args, ctx(f, { controls: controlsWith({ [feature]: false }) }));
    assert.ok(!r.ok, op);
    if (!r.ok) {
      assert.equal(r.error.code, "FEATURE_OFF", op);
      assert.equal(r.error.details, feature, op);
      assert.equal(r.error.message, featureOffMessage(feature as never), op);
    }
    assert.equal(f.calls.length, 0, `${op} reached the database although its switch is off`);
  }
  // other operations, and a plain text chat message, still work
  const f = fake();
  const text = await runOp("sendMessage", { taskId: TASK, body: "hello" }, ctx(f, { controls: controlsWith({ chat_photos: false }) }));
  assert.ok(text.ok);
  const bid = await runOp("placeBid", { taskId: TASK, priceMinor: 2000, timeLimitMinutes: 1 }, ctx(fake(), { controls: controlsWith({ posting: false }) }));
  assert.ok(bid.ok);
  const up = await runOp("createUpload", { purpose: "task", ext: "jpg" }, ctx(fake(), { controls: controlsWith({ chat_photos: false }) }));
  assert.ok(up.ok);
});

await t("migration 358: the feature switches stop the start of a Hunt, Big Day, crew, repeat, emergency or review only", async () => {
  const post = { pillar: "x", title: "t", benchmarkMinor: 1000, timeLimitMinutes: 1 };
  const cases: [string, string, Record<string, unknown>][] = [
    ["hunt", "createTask", { ...post, huntWindow: "2h" }],
    ["big_days", "createTask", { ...post, idea: "big_day" }],
    ["crew", "createTask", { ...post, crewSize: 3 }],
    ["repeat_tasks", "createTask", { ...post, repeatEvery: "week" }],
    ["repeat_tasks", "setRepeat", { taskId: TASK, every: "month" }],
    ["emergency", "createTask", { ...post, flag: "emergency" }],
    ["reviews", "submitReview", { taskId: TASK, rating: 5 }],
  ];
  for (const [feature, op, args] of cases) {
    const f = fake();
    const r = await runOp(op, args, ctx(f, { controls: controlsWith({ [feature]: false }) }));
    assert.ok(!r.ok, `${feature} ${op}`);
    if (!r.ok) {
      assert.equal(r.error.code, "FEATURE_OFF", op);
      assert.equal(r.error.details, feature, op);
      assert.equal(r.error.message, featureOffMessage(feature as never), op);
    }
    assert.equal(f.calls.length, 0, `${op} reached the database although ${feature} is off`);
  }
  // Every switch off: a plain post, a one-worker task, turning repeat OFF and a find on a running Hunt still go ahead.
  const allOff = controlsWith({ hunt: false, big_days: false, crew: false, repeat_tasks: false, emergency: false, reviews: false });
  assert.equal(refusalFor("createTask", allOff, { ...post, crewSize: 1, flag: "urgent", idea: "many_hands" }), null);
  assert.equal(refusalFor("setRepeat", allOff, { taskId: TASK, every: null }), null);
  assert.equal(refusalFor("huntSendFind", allOff, { taskId: TASK }), null);
  assert.equal(refusalFor("sendCrewMessage", allOff, { taskId: TASK, body: "hi" }), null);
  // Missing in an old database: on.
  const old = parseControls({ platform: "web" })!;
  for (const k of ["hunt", "big_days", "crew", "repeat_tasks", "emergency", "reviews"] as const) assert.equal(old[k], true, k);
  const pub = publicConfig(controlsWith({ emergency: false }), { platform: "android", appVersion: null });
  assert.equal(pub.features.emergency, false);
  assert.equal(pub.features.hunt, true);
});

await t("money already in motion is never blocked by a switch", () => {
  const off = controlsWith({ promotions: false, posting: false, bidding: false });
  for (const op of ["activatePromotion", "cancelPromotion", "lockBid", "payTaskFromWallet", "cancelWithdrawal", "cancelTask", "confirmRelease", "getWallet"]) {
    assert.equal(refusalFor(op, off), null, op);
  }
});

await t("maintenance refuses everything but bookkeeping, with the admin's words", async () => {
  const c = controlsWith({ maintenance: true, maintenance_message: "Back at 6pm" });
  for (const op of ["listOpenTasks", "getWallet", "createTask", "sendMessage", "signMedia"]) {
    const r = await runOp(op, {}, ctx(fake(), { controls: c }));
    assert.ok(!r.ok, op);
    if (!r.ok) assert.deepEqual([r.error.code, r.error.message], ["MAINTENANCE", "Back at 6pm"], op);
  }
  for (const op of ["touchPresence", "recordDevice"]) assert.equal(refusalFor(op, c), null, op);
  const plain = refusalFor("getWallet", controlsWith({ maintenance: true }));
  assert.match(plain!.message, /being updated/);
});

await t("below the minimum version, everything but bookkeeping asks for an update", async () => {
  const c = controlsWith({ update_required: true, min_version: "2.0.0" });
  const r = await runOp("listOpenTasks", {}, ctx(fake(), { controls: c }));
  assert.ok(!r.ok);
  if (!r.ok) assert.deepEqual([r.error.code, r.error.details], ["UPDATE_REQUIRED", "2.0.0"]);
  assert.equal(refusalFor("recordDevice", c), null);
});

await t("the public config has the shape the app and the admin preview read", () => {
  const c = controlsWith({ bidding: false, banner_text: "Hello", banner_level: "warning", min_version: "1.5.0", update_required: true, update_url: "https://example.com/get" });
  const cfg = publicConfig(c, { platform: "android", appVersion: "1.0.0" });
  assert.deepEqual(cfg.update, { required: true, minVersion: "1.5.0", url: "https://example.com/get" });
  assert.equal(cfg.features.bidding, false);
  assert.equal(cfg.features.posting, true);
  assert.deepEqual(cfg.banner, { text: "Hello", level: "warning", link: null });
  assert.deepEqual(cfg.maintenance, { on: false, message: null });
  assert.equal(cfg.ttlSeconds, 60);
  assert.equal(OPEN_CONFIG.banner, null);
  // Every switch is on, except "public cache: app" (3.5b) and WhatsApp sign-in (S.6): both are opt-in, off unless an admin turns them on.
  const { publicCache, signInWhatsApp, ...others } = OPEN_CONFIG.features;
  assert.equal(publicCache, false);
  assert.equal(signInWhatsApp, false);
  assert.ok(Object.values(others).every(Boolean) && !OPEN_CONFIG.maintenance.on && !OPEN_CONFIG.update.required);
  assert.equal(parseControls("nope"), null);
});

await t("the public config carries the environment, and staging whenever it is missing or unreadable", () => {
  const client = { platform: "web", appVersion: null } as const;
  assert.equal(publicConfig(controlsWith({ environment: "production" }), client).environment, "production");
  assert.equal(publicConfig(controlsWith({ environment: "staging" }), client).environment, "staging");
  for (const v of [undefined, null, "", "Production", "prod", 1, true]) {
    assert.equal(parseControls({ environment: v })!.environment, "staging", String(v));
  }
  assert.equal(parseControls({})!.environment, "staging");
  assert.equal(OPEN_CONFIG.environment, "staging");
  // the answer the app reads keeps every field it had before (plus launchAreas and walkthroughUrl, migration 261)
  const cfg = publicConfig(controlsWith(), client);
  assert.deepEqual(Object.keys(cfg).sort(), ["appVersion", "banner", "environment", "features", "launchAreas", "maintenance", "platform", "requirePhoneVerified", "ttlSeconds", "update", "walkthroughUrl"]);
});

await t("every version shares its platform's lookup, and each is told for itself whether it must update", async () => {
  let loads = 0;
  const cache = new ControlsCache(30_000);
  const load = async () => {
    loads++;
    return controlsWith({ min_version: "1.2" });
  };
  const must = async (appVersion: string | null) => (await cache.get({ platform: "android", appVersion }, load))!.update_required;
  assert.deepEqual(await Promise.all(["1.1.9", "1.2.0", "1.2", "1.10", "0.9", "2", null].map(must)), [true, false, false, false, true, false, false]);
  for (let i = 0; i < 300; i++) await must(`9.${i}`);
  assert.equal(loads, 1);
  assert.equal(needsUpdate("1.0.0", null), false);
});

await t("overlapping reads: a person's share, given back when the limiter has answered", () => {
  const o = new Overlapping(40);
  assert.equal(o.take("a", 20), true);
  assert.equal(o.take("a", 20), true);
  assert.equal(o.take("a", 1), false);
  assert.equal(o.take("b", 20), true, "one person's reads never hold up another's");
  o.done("a", 20);
  assert.equal(o.take("a", 1), true);
});

await t("controls are looked up once per half minute per kind of caller, and a failed refresh keeps the last answer", async () => {
  let clock = 1_000_000, loads = 0, fail = false;
  const cache = new ControlsCache(30_000, () => clock);
  const load = async () => {
    loads++;
    if (fail) throw new Error("db down");
    return controlsWith({ bidding: loads < 3 });
  };
  const android = { platform: "android", appVersion: "1.0.0" } as const;
  const first = await cache.get(android, load);
  await Promise.all([cache.get(android, load), cache.get(android, load)]);
  assert.equal(loads, 1);
  await cache.get({ platform: "ios", appVersion: "1.0.0" }, load);
  assert.equal(loads, 2);
  clock += 31_000;
  fail = true;
  const stale = await cache.get(android, load);
  assert.deepEqual(stale, first, "a failed refresh falls back to the last good answer");
  assert.equal(await new ControlsCache(30_000).get(android, load), null, "no answer at all is null, which never refuses");
});

await t("the caller comes from a checked token's claims; anything that did not check out is nobody", () => {
  const ok = (claims: Record<string, unknown>) => callerFromClaims({ data: { claims }, error: null });
  assert.equal(ok({ sub: UID, role: "authenticated" }), UID);
  assert.equal(callerFromClaims({ data: { claims: { sub: UID } }, error: new Error("Invalid JWT signature") }), null, "a failed check");
  assert.equal(callerFromClaims({ data: null, error: null }), null, "no answer");
  assert.equal(callerFromClaims(null), null);
  assert.equal(callerFromClaims(undefined), null);
  assert.equal(ok({ role: "anon" }), null, "the anon key has no subject");
  assert.equal(ok({ sub: "" }), null);
  assert.equal(ok({ sub: 42 }), null);
  assert.equal(ok({ sub: "not-a-uuid" }), null);
});

/** A service-role stand-in for the two lookups behind a person's standing. */
function standingDb(o: { suspended?: boolean; deletedAt?: string | null; noProfile?: boolean; fail?: boolean }) {
  const asked: string[] = [];
  const q = (table: string, result: () => { data: unknown; error: unknown }) => {
    const p: unknown = new Proxy(function () {}, {
      get(_t, name) {
        if (name === "then") return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
        if (name === "maybeSingle") return () => p;
        return (...args: unknown[]) => {
          asked.push(table + "." + String(name) + "(" + args.map(String).join(",") + ")");
          return p;
        };
      },
    });
    return p;
  };
  const err = () => (o.fail ? { message: "db down" } : null);
  return {
    asked,
    from: (table: string) =>
      table === "user_suspensions"
        ? q(table, () => ({ data: o.suspended ? [{ id: "s" }] : [], error: err() }))
        : q(table, () => ({ data: o.noProfile ? null : { deleted_at: o.deletedAt ?? null }, error: err() })),
  };
}

await t("a suspended or deleted person is refused even though their token still checks out; a normal one passes", async () => {
  assert.equal(await standingOf(standingDb({}), UID), "ok", "a normal person passes");
  const banned = standingDb({ suspended: true });
  assert.equal(await standingOf(banned, UID), "suspended", "a token-valid but suspended person is refused");
  assert.ok(banned.asked.includes("user_suspensions.is(lifted_at,null)"), "only an open suspension counts");
  assert.ok(banned.asked.includes(`user_suspensions.eq(user_id,${UID})`));
  assert.equal(await standingOf(standingDb({ deletedAt: "2026-10-27T00:00:00Z" }), UID), "deleted", "an account the person deleted");
  assert.equal(await standingOf(standingDb({ noProfile: true }), UID), "deleted", "an auth user that is gone altogether");
  assert.equal(await standingOf(standingDb({ suspended: true, deletedAt: "2026-10-27T00:00:00Z" }), UID), "deleted");
  assert.equal(await standingOf(standingDb({ fail: true }), UID), null, "unreadable is not a verdict");
});

await t("standing is remembered for a few seconds only, so a ban bites quickly; unreadable answers are not kept", async () => {
  let clock = 1_000_000, loads = 0, next: "ok" | "suspended" | null = "ok";
  const cache = new StandingCache(5_000, () => clock);
  const load = async () => (loads++, next);
  assert.equal(await cache.get(UID, load), "ok");
  await Promise.all([cache.get(UID, load), cache.get(UID, load)]);
  assert.equal(loads, 1, "a burst of calls asks once");
  next = "suspended";
  clock += 4_000;
  assert.equal(await cache.get(UID, load), "ok", "still the old answer inside the window");
  clock += 1_500;
  assert.equal(await cache.get(UID, load), "suspended", "a suspension is seen within 5 seconds");
  assert.equal(await cache.get(OTHER, async () => "ok"), "ok", "each person has their own entry");
  next = null;
  clock += 6_000;
  assert.equal(await cache.get(UID, load), null);
  next = "ok";
  assert.equal(await cache.get(UID, load), "ok", "an unreadable answer was not kept");
  assert.equal(await cache.get(UID, async () => { throw new Error("boom"); }), "ok", "inside the window the kept answer is used");
});

await t("api/index.ts refuses a suspended or deleted caller with the sign-in-again 401, before any operation runs", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.ok(src.includes("standingCache.get(userId, () => standingOf(admin, userId))"));
  const refusal = src.indexOf('accountStanding === "suspended" || accountStanding === "deleted"');
  const run = src.indexOf("const running =");
  assert.ok(refusal > 0 && run > refusal, "the refusal comes before the operation starts");
  assert.match(src.slice(refusal, refusal + 400), /UNAUTHENTICATED", 401/);
});

/** A service-role stand-in for the one profile lookup behind the session cutoff. */
function cutoffDb(row: { sessions_revoked_at?: string | null; sessions_keep_session?: string | null } | null, fail = false) {
  const q: unknown = new Proxy(function () {}, {
    get(_t, name) {
      if (name === "then") return (res: (v: unknown) => unknown) => Promise.resolve({ data: row, error: fail ? { message: "db down" } : null }).then(res);
      return () => q;
    },
  });
  return { from: () => q };
}

await t("a token issued before the person's sessions were ended is refused; the kept session and newer tokens pass", async () => {
  const at = "2026-11-03T10:00:00.000Z";
  const sec = Date.parse(at) / 1000;
  const cut = await cutoffOf(cutoffDb({ sessions_revoked_at: at, sessions_keep_session: "keep-1" }), UID);
  assert.deepEqual(cut, { revokedAtSec: sec, keepSession: "keep-1" });
  assert.equal(endedBefore(cut, { iat: sec - 600, sessionId: "old" }), true, "an old token from another device is refused");
  assert.equal(endedBefore(cut, { iat: sec - 600, sessionId: "keep-1" }), false, "the device that changed the password stays in");
  assert.equal(endedBefore(cut, { iat: sec + 5, sessionId: "new" }), false, "signing in again after works");
  assert.equal(endedBefore(cut, { iat: null, sessionId: null }), true, "a token with no issue time cannot be shown to be newer");
  const all = await cutoffOf(cutoffDb({ sessions_revoked_at: at, sessions_keep_session: null }), UID);
  assert.equal(endedBefore(all, { iat: sec - 1, sessionId: "any" }), true, "sign out of all devices keeps none");
  assert.equal(endedBefore(await cutoffOf(cutoffDb({ sessions_revoked_at: null }), UID), { iat: 1, sessionId: "x" }), false, "nobody ended anything");
  assert.equal(endedBefore(null, { iat: 1, sessionId: "x" }), false, "unreadable lets the call through, like standing");
  assert.equal(await cutoffOf(cutoffDb(null, true), UID), null, "unreadable is not a verdict");
});

await t("the token's issue time and session are read from the signed claims, and only when the check succeeded", () => {
  assert.deepEqual(tokenFacts({ data: { claims: { iat: 1700000000, session_id: "s-1" } }, error: null }), { iat: 1700000000, sessionId: "s-1" });
  assert.deepEqual(tokenFacts({ data: { claims: { iat: "1700000000" } }, error: null }), { iat: null, sessionId: null }, "a string is not a time");
  assert.deepEqual(tokenFacts({ data: null, error: new Error("bad") }), { iat: null, sessionId: null });
  assert.deepEqual(tokenFacts(null), { iat: null, sessionId: null });
});

await t("api/index.ts refuses an ended session with the sign-in-again 401, before any operation runs", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.ok(src.includes("cutoffCache.get(userId, () => cutoffOf(admin, userId))"));
  const refusal = src.indexOf("endedBefore(sessionCutoff, token)");
  const run = src.indexOf("const running =");
  assert.ok(refusal > 0 && run > refusal, "the refusal comes before the operation starts");
  assert.match(src.slice(refusal, refusal + 400), /UNAUTHENTICATED", 401/);
});

await t("endMySessions asks the database to end all sessions or all but this one, says how many, and counts as a write", async () => {
  const f = fake(() => ({ data: 3, error: null }));
  assert.deepEqual(await runOp("endMySessions", { all: true }, ctx(f)), { ok: true, data: { ended: 3 } });
  assert.deepEqual(f.calls.at(-1)?.args, { p_all: true });
  assert.equal(f.calls.at(-1)?.rpc, "end_my_sessions");
  await runOp("endMySessions", {}, ctx(f));
  assert.deepEqual(f.calls.at(-1)?.args, { p_all: false });
  const bad = await runOp("endMySessions", { all: "yes" }, ctx(f));
  assert.ok(!bad.ok && bad.error.code === "BAD_ARGS");
  assert.equal(rateBucket("endMySessions"), "write");
});

await t("api/index.ts checks the token with getClaims and asks the auth service only while the phone switch is on", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.match(src, /const claimsResult = await db\.auth\.getClaims\(jwt\)\.catch\(\(\) => null\);\s*const userId = callerFromClaims\(claimsResult\)/);
  assert.equal((src.match(/auth\.getUser\(/g) ?? []).length, 1, "one getUser, and only for the phone check");
  assert.match(src, /if \(controls\?\.require_phone_verified\) \{\s*const \{ data: userData, error: userErr \} = await db\.auth\.getUser\(jwt\)/);
});

await t("a device is recorded from the headers, and registering a push token never fails because of it", async () => {
  const f = fake(() => ({ data: null, error: null }));
  const client = { platform: "android", appVersion: "1.4.0" } as const;
  const r = await runOp("recordDevice", { installId: "install-abcdef12", platform: "web", osVersion: "Android 15" }, ctx(f, { client }));
  assert.ok(r.ok);
  assert.deepEqual(f.calls[0].args, { p_install_id: "install-abcdef12", p_platform: "android", p_app_version: "1.4.0", p_os_version: "Android 15", p_push: false });

  // an old build with no headers says it itself; a bad id is refused
  const g = fake();
  assert.ok((await runOp("recordDevice", { installId: "install-abcdef12", platform: "ios", appVersion: "0.9.0" }, ctx(g))).ok);
  assert.equal((g.calls[0].args as Record<string, unknown>).p_platform, "ios");
  const bad1 = await runOp("recordDevice", { installId: "x", platform: "ios" }, ctx(fake()));
  assert.ok(!bad1.ok && bad1.error.code === "BAD_ARGS");
  assert.equal(rateBucket("recordDevice"), "write");

  // the push token alone when the app sends no install id (an older build)
  const token = "ExponentPushToken[abc]";
  const h = fake(() => ({ data: null, error: null }));
  assert.ok((await runOp("registerPushToken", { token, platform: "android" }, ctx(h))).ok);
  assert.deepEqual(h.calls.map((c) => c.rpc), ["register_push_token"]);
  // a newer build also records the device, as one with push
  const i = fake(() => ({ data: null, error: null }));
  assert.ok((await runOp("registerPushToken", { token, platform: "android", installId: "install-abcdef12" }, ctx(i, { client }))).ok);
  assert.deepEqual(i.calls.map((c) => c.rpc), ["register_push_token", "record_device"]);
  assert.equal((i.calls[1].args as Record<string, unknown>).p_push, true);
  // ... and if the device record fails, the registration still succeeds
  const j = fake((c) => (c.rpc === "record_device" ? { data: null, error: { message: "boom", code: "XX000" } } : { data: null, error: null }));
  assert.ok((await runOp("registerPushToken", { token, platform: "android", installId: "install-abcdef12" }, ctx(j, { client }))).ok);
});

await t("notifyHelperAboutTask passes the task and the helper to its SQL function and is a write (migration 230)", async () => {
  const f = fake(() => ({ data: { sent: true, already: false }, error: null }));
  const r = await runOp("notifyHelperAboutTask", { taskId: TASK, workerId: OTHER }, ctx(f));
  assert.ok(r.ok);
  assert.equal(f.calls[0].rpc, "notify_helper_about_task");
  assert.deepEqual(f.calls[0].args, { p_task: TASK, p_worker: OTHER });
  const bad = await runOp("notifyHelperAboutTask", { taskId: TASK, workerId: "nope" }, ctx(fake()));
  assert.ok(!bad.ok && bad.error.code === "BAD_ARGS");
  assert.equal(rateBucket("notifyHelperAboutTask"), "write");
});

await t("notifyRegularsAboutTask and removeRegular pass their ids to the SQL functions and are writes (migration 294)", async () => {
  const f = fake(() => ({ data: { sent: 3, already: 1, skipped: 0, total: 4 }, error: null }));
  const r = await runOp("notifyRegularsAboutTask", { taskId: TASK }, ctx(f));
  assert.ok(r.ok);
  assert.equal(f.calls[0].rpc, "notify_regulars_about_task");
  assert.deepEqual(f.calls[0].args, { p_task: TASK });
  const bad = await runOp("notifyRegularsAboutTask", { taskId: "nope" }, ctx(fake()));
  assert.ok(!bad.ok && bad.error.code === "BAD_ARGS");
  assert.equal(rateBucket("notifyRegularsAboutTask"), "write");

  const g = fake(() => ({ data: { removed: true }, error: null }));
  assert.ok((await runOp("removeRegular", { workerId: OTHER }, ctx(g))).ok);
  assert.equal(g.calls[0].rpc, "remove_regular");
  assert.deepEqual(g.calls[0].args, { p_worker: OTHER });
  const bad2 = await runOp("removeRegular", { workerId: "" }, ctx(fake()));
  assert.ok(!bad2.ok && bad2.error.code === "BAD_ARGS");
  assert.equal(rateBucket("removeRegular"), "write");
});

await t("myRegulars leaves out someone removed with the heart until a newer finished job with them (migration 294)", async () => {
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const f = fake((c) => {
    if (c.table === "tasks") {
      return {
        data: [
          { category: "cleaning", completed_at: "2026-11-20T10:00:00Z", assignments: [{ worker_id: A, status: "released" }] },
          { category: "moving", completed_at: "2026-11-10T10:00:00Z", assignments: [{ worker_id: B, status: "released" }] },
        ],
        error: null,
      };
    }
    // A was removed before their newest job (back on the list); B after their only job (hidden).
    if (c.table === "regulars_removed") {
      return { data: [{ worker_id: A, created_at: "2026-11-15T00:00:00Z" }, { worker_id: B, created_at: "2026-11-12T00:00:00Z" }], error: null };
    }
    if (c.table === "profiles") return { data: [{ id: A, display_name: "Asha" }, { id: B, display_name: "Bala" }], error: null };
    return { data: null, error: null };
  });
  const r = await runOp("myRegulars", {}, ctx(f));
  assert.ok(r.ok);
  const list = (r as { ok: true; data: { profile: { id: string } }[] }).data;
  assert.deepEqual(list.map((x) => x.profile.id), [A]);
  const removedRead = f.calls.find((c) => c.table === "regulars_removed");
  assert.ok(removedRead && removedRead.steps.some(([s, a]) => s === "eq" && a[0] === "poster_id"));
});

await t("reports and blocks pass the right ids to their SQL functions and refuse bad input", async () => {
  const f = fake(() => ({ data: null, error: null }));
  assert.ok((await runOp("reportContent", { targetType: "task", targetId: TASK, reason: " scam " }, ctx(f))).ok);
  assert.deepEqual(f.calls[0].args, { p_type: "task", p_target: TASK, p_reason: "scam" });
  assert.ok((await runOp("reportContent", { targetType: "message", targetId: TASK, reason: "rude" }, ctx(f))).ok);
  assert.equal((f.calls[f.calls.length - 1].args as { p_type: string }).p_type, "message");
  assert.ok((await runOp("blockUser", { userId: OTHER }, ctx(f))).ok);
  assert.deepEqual(f.calls[f.calls.length - 1].args, { p_user: OTHER });
  assert.ok((await runOp("unblockUser", { userId: OTHER }, ctx(f))).ok);
  for (const bad of [{ targetType: "photo", targetId: TASK, reason: "x" }, { targetType: "user", targetId: "nope", reason: "x" }, { targetType: "user", targetId: OTHER, reason: "" }]) {
    const r = await runOp("reportContent", bad, ctx(fake()));
    assert.ok(!r.ok && r.error.code === "BAD_ARGS");
  }
  assert.equal(rateBucket("reportContent"), "write");
});

await t("the feedback board passes clean arguments to its SQL functions and refuses bad input", async () => {
  const f = fake(() => ({ data: [], error: null }));
  assert.ok((await runOp("listFeedbackBoard", {}, ctx(f))).ok);
  assert.deepEqual(f.calls[0].args, {
    p_sort: "top", p_status: null, p_category: null, p_search: null, p_limit: 30, p_offset: 0,
  });
  assert.ok((await runOp("listFeedbackBoard", { sort: "new", status: "planned", category: "bug", search: " dark ", limit: 500 }, ctx(f))).ok);
  assert.deepEqual(f.calls[1].args, {
    p_sort: "new", p_status: "planned", p_category: "bug", p_search: "dark", p_limit: 50, p_offset: 0,
  });
  assert.equal(f.calls[1].rpc, "feedback_board_list");
  assert.ok((await runOp("getFeedbackPost", { postId: TASK }, ctx(f))).ok);
  assert.deepEqual(f.calls[2].args, { p_post: TASK });

  assert.ok((await runOp("postFeedbackIdea", { title: " Dark mode ", body: "", category: "feature" }, ctx(f))).ok);
  assert.deepEqual(f.calls[3].args, { p_title: "Dark mode", p_body: "", p_category: "feature" });
  assert.ok((await runOp("voteFeedbackIdea", { postId: TASK, on: false }, ctx(f))).ok);
  assert.deepEqual(f.calls[4].args, { p_post: TASK, p_on: false });
  assert.ok((await runOp("commentFeedbackIdea", { postId: TASK, body: " yes " }, ctx(f))).ok);
  assert.deepEqual(f.calls[5].args, { p_post: TASK, p_body: "yes" });
  // Files (migration 206) go to the four-argument form, trimmed to { path, kind, name }.
  const files = [{ path: " u/1.pdf ", kind: "file", name: " receipt.pdf ", extra: true }, { path: "media:abc", kind: "image" }];
  assert.ok((await runOp("postFeedbackIdea", { title: "Receipts", body: "", attachments: files }, ctx(f))).ok);
  assert.deepEqual(f.calls[6].args, {
    p_title: "Receipts", p_body: "", p_category: "feature",
    p_attachments: [{ path: "u/1.pdf", kind: "file", name: "receipt.pdf" }, { path: "media:abc", kind: "image", name: "" }],
  });

  const cases: [string, Record<string, unknown>][] = [
    ["listFeedbackBoard", { sort: "sideways" }],
    ["listFeedbackBoard", { status: "maybe" }],
    ["listFeedbackBoard", { category: "gossip" }],
    ["listFeedbackBoard", { search: "x".repeat(61) }],
    ["getFeedbackPost", { postId: "nope" }],
    ["postFeedbackIdea", { title: "ab", body: "" }],
    ["postFeedbackIdea", { title: "x".repeat(121), body: "" }],
    ["postFeedbackIdea", { title: "A fine title", body: "x".repeat(2001) }],
    ["postFeedbackIdea", { title: "A fine title", body: "", category: "gossip" }],
    ["postFeedbackIdea", { title: "A fine title", body: "", attachments: "file.pdf" }],
    ["postFeedbackIdea", { title: "A fine title", body: "", attachments: [{ path: "a", kind: "video", name: "x" }] }],
    ["postFeedbackIdea", { title: "A fine title", body: "", attachments: [1, 2, 3, 4].map((i) => ({ path: `p${i}`, kind: "file", name: "x" })) }],
    ["sendFeedback", { kind: "idea", body: "Hello there", attachments: [{ kind: "file", name: "x" }] }],
    ["voteFeedbackIdea", { postId: "nope" }],
    ["commentFeedbackIdea", { postId: TASK, body: "" }],
    ["commentFeedbackIdea", { postId: TASK, body: "x".repeat(1001) }],
  ];
  for (const [op, args] of cases) {
    const r = await runOp(op, args, ctx(fake()));
    assert.ok(!r.ok && r.error.code === "BAD_ARGS", `${op} ${JSON.stringify(args).slice(0, 40)}`);
  }
  assert.equal(rateBucket("listFeedbackBoard"), "read");
  assert.equal(rateBucket("getFeedbackPost"), "read");
  for (const op of ["postFeedbackIdea", "voteFeedbackIdea", "commentFeedbackIdea"]) assert.equal(rateBucket(op), "write", op);
});

await t("the verified-phone switch refuses only a known unverified caller, and only for posting, offers and taking an invite", async () => {
  const on = controlsWith({ require_phone_verified: true });
  for (const op of ["createTask", "placeBid", "updateBid", "huntSendFind", "acceptInvite"]) {
    const r = refusalFor(op, on, {}, { phoneVerified: false });
    assert.ok(r && r.code === "PHONE_REQUIRED", op);
    assert.equal(refusalFor(op, on, {}, { phoneVerified: true }), null, op + " verified");
    assert.equal(refusalFor(op, on, {}, {}), null, op + " unknown");
  }
  for (const op of ["listOpenTasks", "sendMessage", "registerPushToken", "startPromotion", "declineInvite"]) {
    assert.equal(refusalFor(op, on, {}, { phoneVerified: false }), null, op + " is not gated");
  }
  assert.equal(refusalFor("createTask", controlsWith(), {}, { phoneVerified: false }), null, "switch off");
  const f = fake(() => ({ data: null, error: null }));
  const res = await runOp("createTask", {}, ctx(f, { controls: on, phoneVerified: false }));
  assert.ok(!res.ok && res.error.code === "PHONE_REQUIRED");
  assert.equal(f.calls.length, 0, "nothing reached the database");
});

await t("no username, no posting, offers, chat or money; reading and an unknown answer still go ahead (plan 1.18)", async () => {
  const task = { pillar: "services", title: "Fix tap", benchmarkMinor: 10000, timeLimitMinutes: 30 };
  const without = () => Promise.resolve(false as boolean | undefined);
  for (const op of ["createTask", "placeBid", "sendMessage", "sendCrewMessage", "lockBid", "huntSendFind"]) {
    const f = fake();
    const r = await runOp(op, {}, ctx(f, { usernameSet: without }));
    assert.ok(!r.ok && r.error.code === "USERNAME_REQUIRED" && r.error.message === "Pick a username first.", op);
    assert.equal(f.calls.length, 0, op + ": nothing reached the database");
  }
  // Reading, setting the username itself, and finishing work already under way are never blocked.
  for (const op of ["listOpenTasks", "updateProfileExtras", "markWorkDone", "confirmRelease", "cancelTask"]) {
    const r = await runOp(op, {}, ctx(fake(), { usernameSet: without }));
    assert.ok(r.ok || r.error.code !== "USERNAME_REQUIRED", op + " is not gated");
  }
  let asked = 0;
  const unknown = () => { asked++; return Promise.resolve(undefined); };
  assert.equal((await runOp("createTask", task, ctx(fake(), { usernameSet: unknown }))).ok, true, "a failed read never refuses");
  assert.equal((await runOp("createTask", task, ctx(fake(), { usernameSet: () => Promise.resolve(true) }))).ok, true, "with one");
  await runOp("listOpenTasks", {}, ctx(fake(), { usernameSet: unknown }));
  assert.equal(asked, 1, "a read does not even ask");
});

await t("no 18+ check, no posting, offers, chat or money; reading, a pass and an unknown answer go ahead (H85)", async () => {
  const task = { pillar: "services", title: "Fix tap", benchmarkMinor: 10000, timeLimitMinutes: 30 };
  const no = () => Promise.resolve(false as boolean | undefined);
  for (const op of ["createTask", "placeBid", "sendMessage", "lockBid", "huntSendFind", "inviteHelpers", "acceptInvite", "huntAcceptFind"]) {
    const f = fake();
    const r = await runOp(op, {}, ctx(f, { ageChecked: no }));
    assert.ok(!r.ok && r.error.code === "AGE_REQUIRED" && r.error.message === "Confirm your date of birth first.", op);
    assert.equal(f.calls.length, 0, op + ": nothing reached the database");
  }
  let asked = 0;
  const unknown = () => { asked++; return Promise.resolve(undefined); };
  assert.equal((await runOp("createTask", task, ctx(fake(), { ageChecked: unknown }))).ok, true, "a failed read never refuses");
  assert.equal((await runOp("createTask", task, ctx(fake(), { ageChecked: () => Promise.resolve(true) }))).ok, true, "passed");
  for (const op of ["listOpenTasks", "recordBirthDate", "markWorkDone", "cancelTask"]) {
    const r = await runOp(op, {}, ctx(fake(), { ageChecked: unknown }));
    assert.ok(r.ok || r.error.code !== "AGE_REQUIRED", op + " is not gated");
  }
  assert.equal(asked, 1, "only the first gated call asked; ops outside USERNAME_OPS never ask");
});

await t("a username can be changed but never emptied (plan 1.18)", async () => {
  for (const username of [null, "", "   "]) {
    const f = fake();
    const r = await runOp("updateProfileExtras", { username }, ctx(f));
    assert.ok(!r.ok && r.error.code === "USERNAME_REQUIRED", JSON.stringify(username));
    assert.equal(f.calls.length, 0);
  }
  assert.equal((await runOp("updateProfileExtras", { bio: "Plumber" }, ctx(fake()))).ok, true, "other fields alone are fine");
});

await t("there is no wallet (339): the old wallet reads answer nothing, the old writes ask wallet_closed", async () => {
  const f = fake(() => ({ data: null, error: null }));
  const w = await runOp("getWallet", {}, ctx(f));
  assert.ok(w.ok);
  assert.deepEqual([w.data.balance_minor, w.data.clearing_minor, w.data.credits_minor], [0, 0, 0]);
  for (const op of ["listWalletActivity", "listPayouts", "listPayoutDestinations"]) {
    const r = await runOp(op, {}, ctx(f));
    assert.ok(r.ok && Array.isArray(r.data) && r.data.length === 0, op);
  }
  assert.equal(f.calls.length, 0, "the old reads ask the database nothing");
  const g = fake(() => ({ data: null, error: null }));
  for (const op of ["payTaskFromWallet", "requestWithdrawal", "cancelWithdrawal", "addPayoutDestination", "removePayoutDestination", "setDefaultPayoutDestination"]) {
    await runOp(op, {}, ctx(g));
  }
  assert.equal(g.calls.length, 6);
  assert.ok(g.calls.every((c) => c.rpc === "wallet_closed"), "each old write is answered by wallet_closed");
  const q = await runOp("settleClearedEarnings", {}, ctx(fake()));
  assert.ok(q.ok && q.data === 0);
});

await t("there is no wallet check when posting an auto-hire task or raising its top-up", async () => {
  const task = { pillar: "services", title: "Fix tap", benchmarkMinor: 10000, timeLimitMinutes: 30, assignmentMode: "auto" };
  const f = fake((c) => (c.table === "settings" ? { data: [], error: null } : { data: [{ id: "row" }], error: null }));
  assert.ok((await runOp("createTask", task, ctx(f))).ok);
  assert.ok(f.calls.some((c) => c.table === "tasks"));
  assert.ok(!f.calls.some((c) => c.table === "wallets"), "posting never reads a wallet");
  const g = fake((c) =>
    c.rpc === "raise_task_topup" ? { data: [{ id: TASK, topup_pct: 10, benchmark_minor: 11000 }], error: null }
      : c.table === "tasks" && c.steps.some(([n]) => n === "maybeSingle") ? { data: { assignment_mode: "auto", crew_id: null }, error: null }
      : c.table === "tasks" ? { data: [{ benchmark_minor: 10000, topup_pct: 0 }], error: null }
      : { data: [], error: null });
  assert.ok((await runOp("raiseTopUp", { taskId: TASK, topUpPct: 10 }, ctx(g))).ok);
  assert.ok(!g.calls.some((c) => c.table === "wallets"), "raising a top-up never reads a wallet");
});
await t("setTaskDue: a new date or none (open task) goes to set_task_due; a past or far date is refused", async () => {
  const soon = new Date(Date.now() + 2 * 86_400_000).toISOString();
  const f = fake(() => ({ data: soon, error: null }));
  const dated = await runOp("setTaskDue", { taskId: TASK, dueAt: soon }, ctx(f));
  assert.ok(dated.ok);
  assert.equal(f.calls[0].rpc, "set_task_due");
  assert.deepEqual(f.calls[0].args, { p_task_id: TASK, p_due_at: soon });
  const g = fake(() => ({ data: null, error: null }));
  const open = await runOp("setTaskDue", { taskId: TASK, dueAt: null }, ctx(g));
  assert.ok(open.ok);
  assert.deepEqual(g.calls[0].args, { p_task_id: TASK, p_due_at: null });
  const past = await runOp("setTaskDue", { taskId: TASK, dueAt: new Date(Date.now() - 86_400_000).toISOString() }, ctx(fake()));
  assert.ok(!past.ok);
  // Said in plain words, not the general "Something in that is not valid" (poster bug hunt).
  assert.match(String(past.ok ? "" : past.error.message), /date has passed/);
  const far = await runOp("setTaskDue", { taskId: TASK, dueAt: new Date(Date.now() + 4 * 365 * 86_400_000).toISOString() }, ctx(fake()));
  assert.ok(!far.ok);
  assert.ok(!(await runOp("setTaskDue", { taskId: "nope", dueAt: null }, ctx(fake()))).ok);
});

await t("setTaskClosed: moves a finished task to Closed or back through set_task_poster_closed; closed must be true or false", async () => {
  const at = "2026-12-05T10:00:00Z";
  const f = fake(() => ({ data: at, error: null }));
  const moved = await runOp("setTaskClosed", { taskId: TASK, closed: true }, ctx(f));
  assert.ok(moved.ok);
  assert.equal(f.calls[0].rpc, "set_task_poster_closed");
  assert.deepEqual(f.calls[0].args, { p_task_id: TASK, p_closed: true });
  assert.deepEqual(moved.ok ? moved.data : null, { id: TASK, poster_closed_at: at });
  const g = fake(() => ({ data: null, error: null }));
  const back = await runOp("setTaskClosed", { taskId: TASK, closed: false }, ctx(g));
  assert.ok(back.ok);
  assert.deepEqual(g.calls[0].args, { p_task_id: TASK, p_closed: false });
  assert.ok(!(await runOp("setTaskClosed", { taskId: TASK, closed: "yes" }, ctx(fake()))).ok);
  assert.ok(!(await runOp("setTaskClosed", { taskId: TASK }, ctx(fake()))).ok);
  assert.ok(!(await runOp("setTaskClosed", { taskId: "nope", closed: true }, ctx(fake()))).ok);
});

// ------------------------------------------------------------------- batch --

await t("a batch runs several reads at once and answers each in order", async () => {
  const f = fake();
  const res = await runBatch({ calls: [{ op: "listNotifications" }, { op: "listMyTasks", args: { kind: "request" } }, { op: "nope" }] }, ctx(f));
  assert.ok(res.ok);
  const replies = res.data as Array<{ ok: boolean; error?: { code: string } }>;
  assert.equal(replies.length, 3);
  assert.ok(replies[0].ok && replies[1].ok);
  assert.ok(!replies[2].ok && replies[2].error?.code === "UNKNOWN_OP", "an unknown name fails alone");
  assert.deepEqual(f.calls.filter((c) => c.table).map((c) => c.table).sort(), ["notifications", "tasks"]);
});

await t("a batch never carries a write, an upload or another batch", async () => {
  const f = fake();
  const res = await runBatch({ calls: [{ op: "lockBid", args: { bidId: BID } }, { op: "createUpload" }, { op: "removeMedia", args: { path: "x" } }, { op: "batch", args: { calls: [{ op: "listNotifications" }] } }] }, ctx(f));
  assert.ok(res.ok);
  const codes = (res.data as Array<{ error?: { code: string } }>).map((r) => r.error?.code);
  assert.deepEqual(codes, ["NOT_BATCHABLE", "NOT_BATCHABLE", "NOT_BATCHABLE", "UNKNOWN_OP"]);
  assert.equal(f.calls.length, 0, "nothing reached the database");
});

await t("a batch with no usable list of calls is refused whole", async () => {
  const f = fake();
  for (const args of [undefined, {}, { calls: [] }, { calls: "x" }, { calls: [null] }, { calls: [{ op: 5 }] }, { calls: Array.from({ length: MAX_BATCH + 1 }, () => ({ op: "listNotifications" })) }]) {
    const res = await runBatch(args, ctx(f));
    assert.ok(!res.ok && res.error.code === "BAD_ARGS", JSON.stringify(args)?.slice(0, 40));
  }
  assert.equal(f.calls.length, 0);
  const full = await runBatch({ calls: Array.from({ length: MAX_BATCH }, () => ({ op: "listNotifications" })) }, ctx(fake()));
  assert.ok(full.ok, "the largest allowed batch runs");
});

await t("each call in a batch meets the admin's switches on its own", async () => {
  const f = fake();
  const res = await runBatch({ calls: [{ op: "listNotifications" }, { op: "listMyTasks" }] }, ctx(f, { controls: controlsWith({ maintenance: true }) }));
  assert.ok(res.ok);
  assert.ok((res.data as Array<{ ok: boolean; error?: { code: string } }>).every((r) => !r.ok && r.error?.code === "MAINTENANCE"));
  assert.equal(f.calls.length, 0);
});

await t("one failing read does not spoil the rest of its batch", async () => {
  const f = fake((c) => (c.table === "notifications" ? { data: null, error: { message: "boom", code: "XX000" } } : { data: [{ id: "row" }], error: null }));
  const res = await runBatch({ calls: [{ op: "listNotifications" }, { op: "listMyTasks" }] }, ctx(f));
  assert.ok(res.ok);
  const [wallet, tasks] = res.data as Array<{ ok: boolean }>;
  assert.ok(!wallet.ok && tasks.ok);
});

await t("the app only batches operations the server treats as reads", () => {
  for (const op of BATCHABLE_OPS) {
    assert.ok(Object.prototype.hasOwnProperty.call(OPS, op), op + " exists on the server");
    assert.equal(rateBucket(op), "read", op + " is a read");
  }
  assert.ok(BATCHABLE_OPS.size > 30);
});

await t("a batch counts against the limiter once per call, capped at the batch size", () => {
  assert.equal(rateCost("getWallet", {}), 1);
  assert.equal(rateCost("batch", { calls: [{}, {}, {}] }), 3);
  assert.equal(rateCost("batch", { calls: Array.from({ length: 99 }, () => ({})) }), MAX_BATCH);
  for (const args of [undefined, {}, { calls: "x" }, { calls: [] }]) assert.equal(rateCost("batch", args), 1);
  // A search by words weighs more than a plain list; a batch is the sum of its calls.
  assert.equal(rateCost("searchTasks", { q: "plumber" }), 5);
  assert.equal(rateCost("searchTasksWithPosters", { q: "  " }), 1);
  assert.equal(rateCost("checkCatalogTerm", { kind: "skill", text: "x" }), 5);
  assert.equal(rateCost("listCatalog", { kind: "skill" }), 5);
  assert.equal(rateCost("batch", { calls: [{ op: "searchTasks", args: { q: "a b" } }, { op: "getWallet" }, null, { op: "toString" }] }), 8);
  assert.ok(RATE_LIMITS.read / rateCost("searchTasks", { q: "x" }) >= 60, "a person typing never meets it");
  assert.equal(rateBucket("batch"), "read");
  assert.deepEqual(batchCalls({ calls: [{ op: "getWallet", args: [1] }] }), [{ op: "getWallet", args: {} }]);
});

await t("a request spends its whole cost in one limiter call (eng review R1)", async () => {
  const f = fake((c) => (c.rpc === "api_rate_spend" ? { data: true, error: null } : { data: null, error: null }));
  const batch = { calls: Array.from({ length: MAX_BATCH }, () => ({ op: "getWallet" })) };
  const res = await spendRate(f.db as never, UID, rateBucket("batch"), rateCost("batch", batch));
  assert.equal(res.data, true);
  assert.equal(f.calls.length, 1, "one database call, not one per read");
  assert.deepEqual(f.calls[0].args, { p_user: UID, p_bucket: "read", p_limit: RATE_LIMITS.read, p_cost: MAX_BATCH });
  const w = fake();
  await spendRate(w.db as never, UID, rateBucket("payTaskFromWallet"), rateCost("payTaskFromWallet", {}));
  assert.deepEqual(w.calls[0].args, { p_user: UID, p_bucket: "write", p_limit: RATE_LIMITS.write, p_cost: 1 });
});

await t("nonsense amounts, dates, places and reserved names are refused (break-it findings, 2026-10-24)", async () => {
  const task = { pillar: "services", title: "Fix tap", benchmarkMinor: 5000, timeLimitMinutes: 30 };
  const refused = async (op: string, args: Record<string, unknown>) => {
    const f = fake();
    const r = await runOp(op, args, ctx(f));
    assert.equal(r.ok, false, op + " " + JSON.stringify(args));
    if (!r.ok) assert.equal(r.error.code, "BAD_ARGS", op + " " + JSON.stringify(args));
    assert.ok(f.calls.every((c) => c.steps.length === 0), op + " must not write anything");
  };
  // A request or an offer for nothing, or for a negative or fractional amount.
  for (const priceMinor of [0, -1, 0.5, "100"]) await refused("placeBid", { taskId: TASK, priceMinor, timeLimitMinutes: 60 });
  await refused("updateBid", { bidId: BID, priceMinor: 0, timeLimitMinutes: 60 });
  // The smallest amount is ₹20 (owner decision 2026-10-25): ₹19.99 is refused with words a person can act on.
  for (const priceMinor of [1, 1999]) {
    const r = await runOp("placeBid", { taskId: TASK, priceMinor, timeLimitMinutes: 60 }, ctx(fake()));
    assert.equal(r.ok, false, String(priceMinor));
    if (!r.ok) assert.match(r.error.message, /smallest amount is ₹20/);
  }
  assert.equal((await runOp("placeBid", { taskId: TASK, priceMinor: 2000, timeLimitMinutes: 60 }, ctx(fake()))).ok, true, "exactly ₹20 is allowed");
  assert.equal((await runOp("updateBid", { bidId: BID, priceMinor: 1999, timeLimitMinutes: 60 }, ctx(fake()))).ok, false);
  assert.equal((await runOp("createTask", { ...task, benchmarkMinor: 1999 }, ctx(fake()))).ok, false);
  assert.equal((await runOp("createTask", { ...task, benchmarkMinor: 2000 }, ctx(fake()))).ok, true);
  assert.equal(packageRules.PRICE_LIMITS.MIN_MINOR, serverRules.PRICE_LIMITS.MIN_MINOR, "the server's copy of the minimum matches packages/rules");
  // B90 + 1.31 E: a ceiling of one crore. ₹1,00,00,000 exactly is fine, one rupee (or one paisa) over is refused in
  // plain words, for tasks, offers, service prices and invite prices.
  assert.equal(serverRules.PRICE_LIMITS.MAX_MINOR, 1_000_000_000, "the most is one crore in paise");
  assert.equal(packageRules.MAX_PRICE_MESSAGE, serverRules.MAX_PRICE_MESSAGE, "the server says the same sentence as the app");
  assert.equal(serverRules.MAX_PRICE_MESSAGE, "The most a task can be is ₹1,00,00,000");
  assert.equal(packageRules.PRICE_LIMITS.MAX_MINOR, serverRules.PRICE_LIMITS.MAX_MINOR, "the server's copy of the maximum matches packages/rules");
  const MAX = serverRules.PRICE_LIMITS.MAX_MINOR;
  assert.equal((await runOp("createTask", { ...task, benchmarkMinor: MAX }, ctx(fake()))).ok, true, "exactly the maximum is allowed");
  for (const [op, args] of [
    ["createTask", { ...task, benchmarkMinor: MAX + 1 }],
    ["createTask", { ...task, benchmarkMinor: MAX + 100 }],
    ["updateListing", { id: TASK, title: "Tutor", description: "Maths tutor", priceMinor: MAX + 100, deliveryDays: 1 }],
    ["createTask", { ...task, benchmarkMinor: 99_999_999_999 }],
    ["placeBid", { taskId: TASK, priceMinor: MAX + 1, timeLimitMinutes: 60 }],
    ["updateBid", { bidId: BID, priceMinor: MAX + 1, timeLimitMinutes: 60 }],
  ] as const) {
    const f = fake();
    const r = await runOp(op, args, ctx(f));
    assert.equal(r.ok, false, op);
    if (!r.ok) assert.match(r.error.message, /The most a task can be is ₹1,00,00,000/);
    assert.ok(f.calls.every((c) => c.steps.length === 0), op + " must not write anything");
  }
  // The top-up (2026-11-01): only the bar's own steps, 0 when the old app leaves it out.
  assert.deepEqual([...packageRules.TOP_UP_PCTS], [...serverRules.TOP_UP_PCTS], "the server's copy of the top-up steps matches packages/rules");
  let f2 = fake();
  await runOp("createTask", task, ctx(f2));
  assert.equal(inserted(f2.calls[0]).topup_pct, 0);
  f2 = fake();
  assert.equal((await runOp("createTask", { ...task, topUpPct: 10 }, ctx(f2))).ok, true);
  assert.equal(inserted(f2.calls[0]).topup_pct, 10);
  for (const topUpPct of [1, 30, -5, "5", 2.5]) await refused("createTask", { ...task, topUpPct });
  await refused("createTask", { ...task, benchmarkMinor: 0 });
  // A service listing may still start at zero while it is being set up.
  const ok = await runOp("createTask", { ...task, benchmarkMinor: 0, kind: "service" }, ctx(fake()));
  assert.equal(ok.ok, true);
  // A deadline already gone, or years away; a place that is not on Earth.
  await refused("createTask", { ...task, dueAt: "1999-01-01T00:00:00Z" });
  await refused("createTask", { ...task, dueAt: "9999-12-31T00:00:00Z" });
  await refused("createTask", { ...task, locLat: 999, locLng: 999 });
  await refused("createTask", { ...task, locLat: 12, locLng: 181 });
  await refused("updateProfile", { locLat: 91, locLng: 0 });
  assert.equal((await runOp("createTask", { ...task, dueAt: new Date(Date.now() + 86_400_000).toISOString(), locLat: 17.45, locLng: 78.39 }, ctx(fake()))).ok, true);
  // Names that pass for the team or the product.
  for (const username of ["admin", "Support", "TASKDROP", "official"]) {
    const f = fake();
    const r = await runOp("updateProfileExtras", { username }, ctx(f));
    assert.equal(r.ok, false, username);
    assert.equal(f.calls.length, 0, username);
  }
  assert.equal((await runOp("updateProfileExtras", { username: "ravi_fixes" }, ctx(fake()))).ok, true);
});

await t("a request priced per hour, day or month: the total is the rate times the count (owner, 2 Dec 2026)", async () => {
  const task = { pillar: "services", title: "Maths tutor", benchmarkMinor: 60000, timeLimitMinutes: 600 };
  assert.deepEqual([...packageRules.PRICE_UNITS], [...serverRules.PRICE_UNITS], "the server's copy of the units matches packages/rules");
  assert.deepEqual(packageRules.PRICE_UNIT_QTY_MAX, serverRules.PRICE_UNIT_QTY_MAX, "the server's copy of the counts matches packages/rules");
  // An old build sends no unit: a whole-task price, no count.
  let f = fake();
  assert.equal((await runOp("createTask", task, ctx(f))).ok, true);
  assert.equal(inserted(f.calls[0]).price_unit, "task");
  assert.equal(inserted(f.calls[0]).price_qty, null);
  // ₹200 an hour for 3 hours = ₹600.
  f = fake();
  assert.equal((await runOp("createTask", { ...task, priceUnit: "hour", priceQty: 3, priceRateMinor: 20000 }, ctx(f))).ok, true);
  assert.equal(inserted(f.calls[0]).price_unit, "hour");
  assert.equal(inserted(f.calls[0]).price_qty, 3);
  assert.equal(inserted(f.calls[0]).benchmark_minor, 60000, "the task's price stays the total");
  for (const bad of [
    { priceUnit: "week", priceQty: 3, priceRateMinor: 20000 },
    { priceUnit: "hour", priceQty: 0, priceRateMinor: 0 },
    { priceUnit: "hour", priceQty: 201, priceRateMinor: 300 },
    { priceUnit: "month", priceQty: 13, priceRateMinor: 5000 },
    { priceUnit: "hour", priceQty: "3", priceRateMinor: 20000 },
    { priceUnit: "hour", priceQty: 2.5, priceRateMinor: 24000 },
    { priceUnit: "hour", priceQty: 3 },
    { priceUnit: "hour", priceQty: 3, priceRateMinor: 25000 },
    { priceUnit: "hour", priceQty: 3, priceRateMinor: 19950 },
    { priceUnit: "task", priceQty: 3 },
    { priceUnit: "hour", priceQty: 3, priceRateMinor: 20000, kind: "service" },
  ]) {
    const g = fake();
    const r = await runOp("createTask", { ...task, ...bad }, ctx(g));
    assert.equal(r.ok, false, JSON.stringify(bad));
    if (!r.ok) assert.equal(r.error.code, "BAD_ARGS", JSON.stringify(bad));
    assert.ok(g.calls.every((c) => c.steps.length === 0), JSON.stringify(bad) + " must not write anything");
  }
  // The total's own limits still hold: ₹1,00,000 a month for 12 months is ₹12,00,000 (fine); ₹10,00,000 a month is ₹1,20,00,000, over the most.
  const big = await runOp("createTask", { ...task, benchmarkMinor: 1_200_000_000, priceUnit: "month", priceQty: 12, priceRateMinor: 100_000_000 }, ctx(fake()));
  assert.equal(big.ok, false);
});

await t("a typed door address stays private: only the area is published (P2-21, 2026-10-24)", async () => {
  const f = fake();
  const full = "Flat 402, Test Towers, Road 5, Near the park, Madhapur, Ward 104 Kondapur, Greater Hyderabad Municipal Corporation West Zone";
  const r = await runOp("createTask", { pillar: "services", title: "Move a sofa", benchmarkMinor: 5000, timeLimitMinutes: 60, locLabel: full, locLat: 17.4506, locLng: 78.3928 }, ctx(f));
  assert.equal(r.ok, true);
  const insert = f.calls.find((c) => c.table === "tasks")!.steps.find(([n]) => n === "insert")![1][0] as { loc_label: string };
  assert.equal(insert.loc_label, "Kondapur, Greater Hyderabad Municipal Corporation West Zone", "the public label is the area");
  assert.ok(!/Flat 402|Test Towers/.test(JSON.stringify(insert)), "no door-level text in the published row");
  const keep = f.calls.find((c) => c.rpc === "set_task_address");
  assert.ok(keep, "the full line went to the owner-only table");
  assert.deepEqual((keep!.args as Record<string, unknown>).p_address, full);
  // The map's own name for the pin is the label when the app sends it: nothing typed is in it.
  const m = fake();
  await runOp("createTask", { pillar: "services", title: "Move a sofa", benchmarkMinor: 5000, timeLimitMinutes: 60, locLabel: "A-402, Casa Rouge, Kondapur", locArea: "Kondapur" }, ctx(m));
  const named = m.calls.find((c) => c.table === "tasks")!.steps.find(([n]) => n === "insert")![1][0] as { loc_label: string };
  assert.equal(named.loc_label, "Kondapur");
  assert.equal((m.calls.find((c) => c.rpc === "set_task_address")!.args as Record<string, unknown>).p_address, "A-402, Casa Rouge, Kondapur");
  // A plain area, or no place, stores nothing private.
  const g = fake();
  await runOp("createTask", { pillar: "services", title: "Move a sofa", benchmarkMinor: 5000, timeLimitMinutes: 60, locLabel: "Madhapur, Hyderabad" }, ctx(g));
  assert.equal(g.calls.some((c) => c.rpc === "set_task_address"), false);
  // The same on a profile: the area only.
  const h = fake();
  await runOp("updateProfile", { locLabel: "2222, Ward 104 Kondapur" }, ctx(h));
  const patch = h.calls.find((c) => c.table === "profiles")!.steps.find(([n]) => n === "update")![1][0] as { loc_label: string };
  assert.equal(patch.loc_label, "Kondapur");
});

await t("poster options: only the ones switched on are sent, and a crew is one row per helper (migration 134)", async () => {
  const base = { pillar: "services", title: "Shift a 2BHK", benchmarkMinor: 360000, timeLimitMinutes: 300 };
  // A plain post inserts exactly the row it always did.
  const plain = fake();
  await runOp("createTask", base, ctx(plain));
  const row = inserted(plain.calls[0]);
  for (const k of ["flash_until", "live_answer", "repeat_every", "preferred_worker_id", "want_photos", "photos_public", "crew_id"]) {
    assert.equal(k in row, false, k);
  }
  // Switched on: sent; photos are only public when asked for at all.
  const on = fake();
  await runOp("createTask", { ...base, repeatEvery: "week", preferWorkerId: OTHER, photosPublic: true }, ctx(on));
  const r2 = inserted(on.calls[0]);
  assert.equal(r2.repeat_every, "week");
  assert.equal(r2.preferred_worker_id, OTHER);
  assert.equal("photos_public" in r2, false);
  assert.equal((await runOp("createTask", { ...base, repeatEvery: "daily" }, ctx(fake()))).ok, false);
  // A crew of 3 splits ₹3,600 into three rows of ₹1,200 sharing one crew id.
  const crew = fake();
  await runOp("createTask", { ...base, crewSize: 3 }, ctx(crew));
  const slots = steps(crew.calls[0], "insert")[0][0] as Record<string, unknown>[];
  assert.equal(slots.length, 3);
  assert.deepEqual(slots.map((s) => s.benchmark_minor), [120000, 120000, 120000]);
  assert.deepEqual(slots.map((s) => s.crew_slot), [1, 2, 3]);
  assert.equal(new Set(slots.map((s) => s.crew_id)).size, 1);
  // Too little for each helper is refused before anything is written.
  const thin = fake();
  assert.equal((await runOp("createTask", { ...base, benchmarkMinor: 3000, crewSize: 5 }, ctx(thin))).ok, false);
  assert.equal(thin.calls.length, 0);
});

// ------------------------------------------------------------- front door --

await t("promotionTiers reads the two settings through the gateway, as stored", async () => {
  const f = fake((c) =>
    c.table === "settings"
      ? { data: [{ key: "promotion_daily_budgets_minor", value: [5000, 8000] }, { key: "promotion_durations_days", value: [1, 3] }], error: null }
      : { data: [], error: null }
  );
  const r = await runOp("promotionTiers", {}, ctx(f));
  assert.deepEqual(r, { ok: true, data: { budgetsMinor: [5000, 8000], days: [1, 3] } });
  assert.deepEqual(steps(f.calls[0], "in")[0], ["key", ["promotion_daily_budgets_minor", "promotion_durations_days"]]);
  // Nothing stored yet: nulls, and the app keeps its defaults.
  const empty = await runOp("promotionTiers", {}, ctx(fake(() => ({ data: [], error: null }))));
  assert.deepEqual(empty, { ok: true, data: { budgetsMinor: null, days: null } });
  assert.equal(rateBucket("promotionTiers"), "read");
});

await t("the app's trace id is kept when it looks like one, replaced otherwise", () => {
  const made = () => "made-here-1234";
  assert.equal(requestIdFrom(new Headers({ [REQUEST_ID_HEADER]: "3f2b9c1e-aaaa-4bbb-8ccc-1234567890ab" }), made), "3f2b9c1e-aaaa-4bbb-8ccc-1234567890ab");
  assert.equal(requestIdFrom(new Headers(), made), "made-here-1234");
  assert.equal(requestIdFrom(new Headers({ [REQUEST_ID_HEADER]: "short" }), made), "made-here-1234");
  assert.equal(requestIdFrom(new Headers({ [REQUEST_ID_HEADER]: "x".repeat(65) }), made), "made-here-1234");
  assert.equal(requestIdFrom(new Headers({ [REQUEST_ID_HEADER]: "abc def-ghij-klmn" }), made), "made-here-1234");
  assert.match(requestIdFrom(new Headers()), /^[0-9a-f-]{36}$/);
});

await t("every answer carries the trace id and is never cached", async () => {
  const res = withGatewayHeaders(new Response("{}", { status: 429, headers: { "Content-Type": "application/json" } }), "req-12345678");
  assert.equal(res.status, 429);
  assert.equal(res.headers.get(REQUEST_ID_HEADER), "req-12345678");
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(res.headers.get("Access-Control-Expose-Headers"), REQUEST_ID_HEADER);
  assert.equal(res.headers.get("Content-Type"), "application/json");
  assert.equal(await res.text(), "{}");
});

await t("a body over the cap is refused, declared or not", async () => {
  const small = await readBody(new Request("https://x/", { method: "POST", body: JSON.stringify({ op: "getTask" }) }));
  assert.deepEqual(small, { ok: true, text: '{"op":"getTask"}' });
  const declared = new Request("https://x/", { method: "POST", body: "{}", headers: { "content-length": String(MAX_BODY_BYTES + 1) } });
  assert.deepEqual(await readBody(declared), { ok: false, reason: "too_large" });
  // A stream that never says how long it is gets cut off as it crosses the cap.
  const chunk = new Uint8Array(64 * 1024).fill(97);
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      if (sent++ < 10) c.enqueue(chunk);
      else c.close();
    },
  });
  const req = new Request("https://x/", { method: "POST", body: stream, duplex: "half" } as RequestInit);
  assert.deepEqual(await readBody(req), { ok: false, reason: "too_large" });
  assert.ok(sent <= 7, "stopped reading soon after the cap");
  // Exactly at the cap is fine; multi-byte text survives being put back together.
  assert.equal((await readBody(new Request("https://x/", { method: "POST", body: "₹".repeat(1000) }))).ok, true);
  const exact = await readBody(new Request("https://x/", { method: "POST", body: "a".repeat(MAX_BODY_BYTES) }));
  assert.equal(exact.ok && exact.text.length, MAX_BODY_BYTES);
});

// ------------------------------------------------------------- repeat keys --

/** A store kept in memory, shaped like migration 139's two functions. */
function memoryStore() {
  const rows = new Map<string, { op: string; hash: string; reply: unknown }>();
  const store: RepeatStore & { rows: typeof rows; claims: number } = {
    rows,
    claims: 0,
    async claim(key, op, hash) {
      store.claims++;
      const row = rows.get(key);
      if (!row) {
        rows.set(key, { op, hash, reply: null });
        return { state: "new" };
      }
      if (row.op !== op || row.hash !== hash) return { state: "mismatch" };
      return row.reply === null ? { state: "running" } : { state: "done", reply: row.reply as never };
    },
    async save(key, reply) {
      const row = rows.get(key);
      if (row && row.reply === null) row.reply = reply;
    },
  };
  return store;
}

await t("a repeat key must look like one; none at all is fine", () => {
  assert.equal(repeatKeyFrom(new Headers()), null);
  assert.equal(repeatKeyFrom(new Headers({ [REPEAT_KEY_HEADER]: "3f2b9c1e-aaaa-4bbb-8ccc-1234567890ab" })), "3f2b9c1e-aaaa-4bbb-8ccc-1234567890ab");
  assert.equal(repeatKeyFrom(new Headers({ [REPEAT_KEY_HEADER]: "short" })), "bad");
  assert.equal(repeatKeyFrom(new Headers({ [REPEAT_KEY_HEADER]: "x".repeat(65) })), "bad");
  assert.equal(repeatKeyFrom(new Headers({ [REPEAT_KEY_HEADER]: "abc def ghij klmn opqr" })), "bad");
});

await t("the same request gives the same fingerprint, whatever order its fields came in", async () => {
  assert.equal(repeatStableJson({ b: 1, a: [2, { d: 1, c: undefined, b: null }] }), '{"a":[2,{"b":null,"d":1}],"b":1}');
  const one = await requestHash("payTaskFromWallet", { taskId: TASK, note: "x" });
  assert.equal(one, await requestHash("payTaskFromWallet", { note: "x", taskId: TASK }));
  assert.match(one, /^[0-9a-f]{64}$/);
  assert.notEqual(one, await requestHash("payTaskFromWallet", { taskId: TASK2, note: "x" }));
  assert.notEqual(one, await requestHash("startTask", { taskId: TASK, note: "x" }));
});

await t("a write sent twice with one key is done once, and the repeat gets the first reply", async () => {
  const store = memoryStore();
  let runs = 0;
  const run = async () => ({ ok: true as const, data: { id: `payout-${++runs}` } });
  const first = await runOnce(store, "k".repeat(20), "requestWithdrawal", { amountMinor: 50000 }, run);
  const again = await runOnce(store, "k".repeat(20), "requestWithdrawal", { amountMinor: 50000 }, run);
  assert.equal(runs, 1);
  assert.deepEqual(first, { reply: { ok: true, data: { id: "payout-1" } }, status: 200, replayed: false });
  assert.deepEqual(again, { reply: { ok: true, data: { id: "payout-1" } }, status: 200, replayed: true });
  // A new key is a new tap: done again.
  await runOnce(store, "n".repeat(20), "requestWithdrawal", { amountMinor: 50000 }, run);
  assert.equal(runs, 2);
});

await t("a refusal is saved too, so a repeat cannot turn a no into a yes", async () => {
  const store = memoryStore();
  let runs = 0;
  const refusedPay = async () => (runs++, { ok: false as const, error: { message: "Not enough money in your wallet", code: "INSUFFICIENT", details: null } });
  await runOnce(store, "r".repeat(20), "payTaskFromWallet", { taskId: TASK }, refusedPay);
  const again = await runOnce(store, "r".repeat(20), "payTaskFromWallet", { taskId: TASK }, async () => ({ ok: true as const, data: null }));
  assert.equal(runs, 1);
  assert.equal(again.replayed, true);
  assert.equal(again.reply.ok, false);
});

await t("still running, used for something else, or lost: each has its own answer and nothing runs", async () => {
  const store = memoryStore();
  let runs = 0;
  const run = async () => (runs++, { ok: true as const, data: null });
  store.rows.set("s".repeat(20), { op: "lockBid", hash: await requestHash("lockBid", { bidId: BID }), reply: null });
  const running = await runOnce(store, "s".repeat(20), "lockBid", { bidId: BID }, run);
  assert.deepEqual(running, { reply: IN_PROGRESS, status: 409, replayed: false });
  const reused = await runOnce(store, "s".repeat(20), "lockBid", { bidId: OTHER }, run);
  assert.deepEqual(reused, { reply: KEY_REUSED, status: 422, replayed: false });
  const lostStore: RepeatStore = { claim: async () => ({ state: "lost" }), save: async () => {} };
  const lost = await runOnce(lostStore, "l".repeat(20), "lockBid", { bidId: BID }, run);
  // 200 like any refusal, so the app shows it and does not ask again on its own.
  assert.deepEqual(lost, { reply: OUTCOME_UNKNOWN, status: 200, replayed: false });
  assert.equal(runs, 0);
});

await t("if the key store cannot be reached the write still runs, once, as before keys existed", async () => {
  const errors: unknown[] = [];
  let saves = 0;
  const down: RepeatStore = { claim: async () => { throw new Error("db down"); }, save: async () => { saves++; } };
  let runs = 0;
  const out = await runOnce(down, "d".repeat(20), "confirmRelease", { taskId: TASK }, async () => (runs++, { ok: true as const, data: null }), (e) => errors.push(e));
  assert.equal(runs, 1);
  assert.equal(saves, 0, "nothing is saved for a key that was never claimed");
  assert.equal(out.replayed, false);
  assert.equal(errors.length, 1);
  // A reply that cannot be saved is still sent.
  const saveFails: RepeatStore = { claim: async () => ({ state: "new" }), save: async () => { throw new Error("db down"); } };
  const sent = await runOnce(saveFails, "e".repeat(20), "confirmRelease", { taskId: TASK }, async () => ({ ok: true as const, data: 1 }), (e) => errors.push(e));
  assert.deepEqual(sent.reply, { ok: true, data: 1 });
  assert.equal(errors.length, 2);
});

await t("the app's key and the server's agree on what a usable key is", () => {
  const appKey = "3f2b9c1e-aaaa-4bbb-8ccc-1234567890ab"; // crypto.randomUUID(), as randomId() makes
  assert.equal(repeatKeyFrom(new Headers({ [REPEAT_KEY_HEADER]: appKey })), appKey);
  const fallback = "abcd1234-efgh5678-ijkl9012"; // randomId()'s fallback shape
  assert.equal(repeatKeyFrom(new Headers({ [REPEAT_KEY_HEADER]: fallback })), fallback);
  const sql = readFileSync(new URL("../../migrations/20261102160000_139_api_repeat_keys.sql", import.meta.url), "utf8");
  assert.ok(sql.includes("^[A-Za-z0-9_-]{16,64}$"), "the table checks the same shape");
});

// ------------------------------------------------------------- guest mode --

const [G1, G2, G3] = [
  "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
  "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
];
const HELPER1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const HELPER2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
const HELPER3 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3";
const HERE = { lat: 12.97, lng: 77.59 };

/** What guest_open_posts hands back: the far one comes first on purpose, so sorting has to happen. */
const guestPosts = () => [
  { id: G3, poster_id: HELPER3, title: "Far", loc_lat: 28.6, loc_lng: 77.2, poster: { id: HELPER3, name: "Far Poster" } },
  { id: G2, poster_id: HELPER2, title: "Mid", loc_lat: 13.0, loc_lng: 77.62, poster: { id: HELPER2, name: "Mid Poster" } },
  { id: G1, poster_id: HELPER1, title: "Near", loc_lat: 12.971, loc_lng: 77.591, poster: { id: HELPER1, name: "Near Poster" }, benchmark_minor: 500, category: "x" },
];

const SHARED_RPCS = new Set([
  "trending_categories", "platform_highlights", "top_earners", "public_profile_stats", "ad_auction", "live_counts",
  // Smart search (migration 223): ids and scores of open posts only; the rows still come from guest_open_posts.
  "search_posts",
]);

/** A fake whose guest SQL functions answer sensibly; `media` is what guest_public_media lets through. */
function guestFake(media: (paths: string[]) => string[] = (p) => p) {
  return fake((c) => {
    if (c.rpc === "guest_open_posts" || c.rpc === "guest_open_posts_near") {
      const a = c.args as { p_ids: string[] | null };
      return { data: guestPosts().filter((p) => !a.p_ids || a.p_ids.includes(p.id)), error: null };
    }
    if (c.rpc === "guest_helpers" || c.rpc === "guest_helpers_near") {
      return {
        data: [
          { id: HELPER3, loc_lat: 28.6, loc_lng: 77.2, skills: ["a"], last_seen_at: "2026-10-05T09:50:00Z" },
          { id: HELPER2, loc_lat: 13.0, loc_lng: 77.62, skills: ["a"], last_seen_at: "2026-10-05T09:59:00Z" },
          { id: HELPER1, loc_lat: 12.971, loc_lng: 77.591, skills: [], last_seen_at: "2026-10-05T09:00:00Z" },
        ],
        error: null,
      };
    }
    if (c.rpc === "guest_profile") return { data: { id: HELPER1, name: "Near Poster" }, error: null };
    if (c.rpc === "guest_bid_counts") return { data: { [G1]: 2 }, error: null };
    if (c.rpc === "guest_public_media") return { data: media((c.args as { p_paths: string[] }).p_paths), error: null };
    return { data: [], error: null };
  });
}

/** Plausible arguments for each op a guest may run. */
const GUEST_ARGS: Record<string, Record<string, unknown>> = {
  trendingCategories: {}, platformHighlights: {}, topEarners: { kind: "top_rated" },
  platformFees: {}, publicProfileStats: { userId: HELPER1 },
  adAuctionRanks: {},
  listOpenTasks: {}, searchTasks: { q: "clean", near: { ...HERE, radiusKm: 10 } }, searchTasksWithPosters: { q: "clean" },
  searchSuggest: { q: "fix my tap", near: { ...HERE, radiusKm: 10 } }, searchFallbacks: { q: "wedding mehndi", near: { ...HERE, radiusKm: 5 } },
  attachPosters: { taskIds: [G1, G2] }, getTask: { taskId: G1 }, getTaskDetail: { taskId: G1 },
  countBidsByTask: { taskIds: [G1] }, getPosterStats: { posterId: HELPER1 }, recommendedTasks: { skills: ["clean"] },
  remoteTasks: {}, tasksNear: { ...HERE, radiusKm: 10 }, urgentTasks: {}, workerServices: { userId: HELPER1 },
  workersNear: { ...HERE, radiusKm: 10 }, listActiveWorkers: {}, getProfile: { userId: HELPER1 },
  listReviewsAbout: { userId: HELPER1, role: "worker" }, signMedia: { paths: ["a/1.jpg"] },
  listTaskQuestions: { taskId: G1 }, listFeedbackBoard: { sort: "new" }, getFeedbackPost: { postId: G1 },
  nearbyPulse: { ...HERE, radiusKm: 5 }, workerProofPhotos: { userId: HELPER1 }, liveCounts: { ...HERE },
};

/** The names inside `export const NAME ... new Set([ ... ])` of the app's guest.ts. */
function appSet(name: string): Set<string> {
  const src = readFileSync(new URL("../../../apps/mobile/src/lib/guest.ts", import.meta.url), "utf8");
  const m = src.match(new RegExp(`export const ${name}\\b[^=]*=\\s*new Set\\(\\[([\\s\\S]*?)\\]\\)`));
  assert.ok(m, `${name} not found in apps/mobile/src/lib/guest.ts`);
  return new Set([...m[1].matchAll(/'([A-Za-z]+)'/g)].map((x) => x[1]));
}

await t("guest: the app's list of guest reads is the server's list", () => {
  const app = appSet("GUEST_OPS");
  const server = Object.keys(GUEST_OPS);
  assert.ok(server.length > 20);
  assert.deepEqual([...app].sort(), [...server].sort());
  for (const name of server) assert.ok(isGuestOp(name), name);
  for (const name of ["constructor", "__proto__", "toString", "createTask", 5, null]) assert.equal(isGuestOp(name), false, String(name));
});

await t("guest: the app's account and quiet write lists are exactly the server's writes, with no overlap", () => {
  const account = appSet("ACCOUNT_WRITES");
  const quiet = appSet("QUIET_WRITES");
  for (const n of account) assert.ok(!quiet.has(n), `${n} is in both lists`);
  const serverWrites = [
    ...Object.keys(WRITE_OPS),
    ...Object.keys(MEDIA_OPS).filter((n) => rateBucket(n) !== "read"),
  ];
  assert.deepEqual([...new Set([...account, ...quiet])].sort(), [...new Set(serverWrites)].sort());
  for (const n of [...account, ...quiet]) assert.equal(isGuestOp(n), false, `${n} is a write but guests may run it`);
});

await t("guest: every guest operation is a read on the server", () => {
  for (const name of Object.keys(GUEST_OPS)) {
    assert.equal(rateBucket(name), "read", name);
    assert.ok(!Object.prototype.hasOwnProperty.call(WRITE_OPS, name), `${name} is a write op`);
  }
  assert.deepEqual(Object.keys(GUEST_ARGS).sort(), Object.keys(GUEST_OPS).sort(), "this test lacks arguments for an op");
});

await t("guest: a write or an unknown name answers NEEDS_ACCOUNT and never touches the database", async () => {
  for (const name of ["createTask", "placeBid", "requestWithdrawal", "sendMessage", "deleteMyAccount", "nope", "constructor", "__proto__", "", null, 7]) {
    const f = guestFake();
    const r = await runGuestOp(name, { taskId: G1 }, ctx(f));
    assert.equal(r.ok, false, String(name));
    if (!r.ok) {
      assert.equal(r.error.code, NEEDS_ACCOUNT_CODE);
      assert.equal(r.error.message, NEEDS_ACCOUNT);
    }
    assert.equal(f.calls.length, 0, `${String(name)} reached the database`);
    assert.equal(f.storageCalls.length, 0);
  }
  assert.equal(NEEDS_ACCOUNT_CODE, "NEEDS_ACCOUNT");
});

await t("guest: reads only use guest_ functions, the shared public functions and the fee settings", async () => {
  for (const name of Object.keys(GUEST_OPS)) {
    const f = guestFake();
    const r = await runGuestOp(name, GUEST_ARGS[name], ctx(f, { userId: undefined }));
    assert.ok(r.ok, `${name}: ${JSON.stringify(r)}`);
    assert.ok(f.calls.length > 0 || name === "signMedia", `${name} made no call`);
    for (const c of f.calls) {
      if (c.rpc) assert.ok(c.rpc.startsWith("guest_") || SHARED_RPCS.has(c.rpc), `${name} called rpc ${c.rpc}`);
      else {
        assert.equal(c.table, "settings", `${name} read table ${c.table}`);
        assert.equal(name, "platformFees", `${name} read settings`);
      }
    }
  }
  // Nothing in the module can reach the private tables, by name.
  const src = readFileSync(new URL("./guest.ts", import.meta.url), "utf8");
  for (const table of ["tasks", "profiles", "task_private", "assignments", "bids"]) {
    assert.ok(!src.includes(`from("${table}")`), `guest.ts reads ${table}`);
  }
});

await t("guest: the task page has no address, no hired helper and no poster inside the task", async () => {
  const f = guestFake();
  const r = await runGuestOp("getTaskDetail", { taskId: G1 }, ctx(f));
  assert.ok(r.ok);
  const d = (r as { data: { task: Record<string, unknown>; address: unknown; assignment: unknown; worker: unknown; poster: { id: string } } }).data;
  assert.equal(d.address, null);
  assert.equal((d as { pin?: unknown }).pin, null);
  assert.equal(d.assignment, null);
  assert.equal(d.worker, null);
  assert.equal(d.poster.id, HELPER1);
  assert.equal(d.task.id, G1);
  assert.ok(!("poster" in d.task), "poster must be stripped from the task object");
  const gone = await runGuestOp("getTaskDetail", { taskId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }, ctx(f));
  assert.deepEqual(gone, { ok: true, data: null });
  const badId = await runGuestOp("getTaskDetail", { taskId: "x" }, ctx(f));
  assert.ok(!badId.ok && badId.error.code === "BAD_ARGS");
});

await t("guest: attachPosters keeps the asked order and drops ids that were not returned", async () => {
  const f = guestFake();
  const missing = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const r = await runGuestOp("attachPosters", { taskIds: [G1, missing, G3, G2] }, ctx(f));
  assert.ok(r.ok);
  const list = (r as { data: { id: string; poster: unknown }[] }).data;
  assert.deepEqual(list.map((p) => p.id), [G1, G3, G2]);
  assert.ok(list.every((p) => p.poster));
  assert.deepEqual(await runGuestOp("attachPosters", { taskIds: [] }, ctx(f)), { ok: true, data: [] });
});

await t("B34 guest: near reads go through the boxed SQL, so newer far-away rows cannot crowd out near ones", async () => {
  type Box = { p_limit: number; p_min_lat?: number; p_max_lat?: number; p_min_lng?: number | null; p_max_lng?: number | null };
  // Like the SQL: newest first, the box when given, then the cap.
  const inBox = (r: { loc_lat: number; loc_lng: number }, a: Box) =>
    a.p_min_lat === undefined || (r.loc_lat >= a.p_min_lat && r.loc_lat <= a.p_max_lat!
      && (a.p_min_lng == null || (r.loc_lng >= a.p_min_lng && r.loc_lng <= a.p_max_lng!)));
  const tasks = farAndNear(210, { poster: null }) as { id: string; loc_lat: number; loc_lng: number; created_at: string }[];
  const people = [
    ...Array.from({ length: 310 }, (_, i) => ({ id: `far-${i}`, loc_lat: 19.07, loc_lng: 72.87, skills: ["a"] })),
    { id: "near", loc_lat: 17.46, loc_lng: 78.36, skills: ["a"] },
  ];
  const f = fake((c) => {
    const a = c.args as Box;
    if (c.rpc === "guest_open_posts" || c.rpc === "guest_open_posts_near") {
      return { data: [...tasks].sort((x, y) => (x.created_at < y.created_at ? 1 : -1)).filter((r) => inBox(r, a)).slice(0, a.p_limit), error: null };
    }
    if (c.rpc === "guest_helpers" || c.rpc === "guest_helpers_near") return { data: people.filter((r) => inBox(r, a)).slice(0, a.p_limit), error: null };
    return { data: [], error: null };
  });
  const s = await runGuestOp("searchTasks", { near: { ...KONDAPUR, radiusKm: 5 }, limit: 20 }, ctx(f));
  assert.deepEqual((s as { data: { id: string }[] }).data.map((x) => x.id), ["near"]);
  const n = await runGuestOp("tasksNear", { ...KONDAPUR, radiusKm: 5 }, ctx(f));
  assert.deepEqual((n as { data: { id: string }[] }).data.map((x) => x.id), ["near"]);
  const w = await runGuestOp("workersNear", { ...KONDAPUR, radiusKm: 5 }, ctx(f));
  assert.deepEqual((w as { data: { id: string }[] }).data.map((x) => x.id), ["near"]);
  assert.ok(f.calls.some((c) => c.rpc === "guest_open_posts_near") && f.calls.some((c) => c.rpc === "guest_helpers_near"));

  // Before migration 162 is applied the _near function is missing: the old read still answers.
  const old = fake((c) => (c.rpc?.endsWith("_near")
    ? { data: null, error: { code: "PGRST202", message: "no such function" } }
    : { data: [{ id: "near", poster_id: OTHER, loc_lat: 17.46, loc_lng: 78.36 }], error: null }));
  const o = await runGuestOp("tasksNear", { ...KONDAPUR, radiusKm: 5 }, ctx(old));
  assert.deepEqual((o as { data: { id: string }[] }).data.map((x) => x.id), ["near"]);
});

await t("B146 guest: workersNear clamps the radius and the number of helpers, whatever the caller asks", async () => {
  // 150 helpers spread north of Kondapur, one every ~0.9 km (0.008 degrees of latitude), up to ~135 km away.
  const people = Array.from({ length: 150 }, (_, i) => ({ id: `h-${i}`, loc_lat: KONDAPUR.lat + i * 0.008, loc_lng: KONDAPUR.lng, skills: ["a"] }));
  const f = fake((c) => {
    const a = c.args as { p_limit: number; p_min_lat?: number; p_max_lat?: number };
    if (c.rpc === "guest_helpers" || c.rpc === "guest_helpers_near") {
      return { data: people.filter((p) => a.p_min_lat === undefined || (p.loc_lat >= a.p_min_lat && p.loc_lat <= a.p_max_lat!)).slice(0, a.p_limit), error: null };
    }
    return { data: [], error: null };
  });
  const r = await runGuestOp("workersNear", { ...KONDAPUR, radiusKm: 20000, limit: 200 }, ctx(f));
  assert.ok(r.ok);
  const list = (r as { data: { id: string; km: number }[] }).data;
  assert.equal(list.length, GUEST_HELPERS_NEAR_MAX);
  assert.ok(list.every((x) => x.km <= GUEST_NEAR_KM_MAX));
  // The box sent to SQL is the clamped one too, so far rows are never even read.
  const box = f.calls.find((c) => c.rpc === "guest_helpers_near")?.args as { p_max_lat: number } | undefined;
  assert.ok(box && box.p_max_lat < KONDAPUR.lat + 1, "the SQL box must use the clamped radius");
  // Inside the clamp nothing changes: a 5 km ask still gets the 5 km answer.
  const small = await runGuestOp("workersNear", { ...KONDAPUR, radiusKm: 5, limit: 3 }, ctx(f));
  assert.deepEqual((small as { data: { id: string }[] }).data.map((x) => x.id), ["h-0", "h-1", "h-2"]);
});

await t("guest: tasksNear and workersNear keep only what is in range, nearest first", async () => {
  const f = guestFake();
  const r = await runGuestOp("tasksNear", { ...HERE, radiusKm: 10, limit: 10 }, ctx(f));
  assert.ok(r.ok);
  const tasks = (r as { data: { id: string; km: number }[] }).data;
  assert.deepEqual(tasks.map((x) => x.id), [G1, G2]);
  assert.ok(tasks[0].km < tasks[1].km && tasks[1].km <= 10);
  const tight = await runGuestOp("tasksNear", { ...HERE, radiusKm: 1 }, ctx(f));
  assert.deepEqual((tight as { data: { id: string }[] }).data.map((x) => x.id), [G1]);
  const capped = await runGuestOp("tasksNear", { ...HERE, radiusKm: 10000, limit: 2 }, ctx(f));
  assert.deepEqual((capped as { data: { id: string }[] }).data.map((x) => x.id), [G1, G2]);

  const w = await runGuestOp("workersNear", { ...HERE, radiusKm: 10 }, ctx(f));
  assert.ok(w.ok);
  const near = (w as { data: { id: string; km: number; top_service: { id: string } | null; service_count: number }[] }).data;
  assert.deepEqual(near.map((x) => x.id), [HELPER1, HELPER2]);
  assert.ok(near[0].km < near[1].km);
  assert.equal(near[0].service_count, 1);
  assert.equal(near[0].top_service?.id, G1);
});

await t("guest: questions, ideas, pulse and proof photos go through their migration-151 guest functions", async () => {
  const want: Record<string, [string, Record<string, unknown>]> = {
    listTaskQuestions: ["guest_task_questions", { p_task: G1 }],
    listFeedbackBoard: ["guest_feedback_board_list", { p_sort: "new", p_status: null, p_category: null, p_search: null, p_limit: 30, p_offset: 0 }],
    getFeedbackPost: ["guest_feedback_board_get", { p_post: G1 }],
    nearbyPulse: ["guest_nearby_pulse", { p_lat: HERE.lat, p_lng: HERE.lng, p_radius_km: 5 }],
    workerProofPhotos: ["guest_proof_photos", { p_worker: HELPER1 }],
  };
  for (const [name, [rpc, args]] of Object.entries(want)) {
    const f = guestFake();
    const r = await runGuestOp(name, GUEST_ARGS[name], ctx(f, { userId: undefined }));
    assert.equal(r.ok, true, name);
    const calls = f.calls.filter((c) => c.rpc);
    assert.equal(calls.length, 1, name);
    assert.equal(calls[0].rpc, rpc, name);
    assert.deepEqual(calls[0].args, args, name);
  }
  // Out-of-range input is refused before any query.
  const f = guestFake();
  const bad = await runGuestOp("nearbyPulse", { ...HERE, radiusKm: 500 }, ctx(f, { userId: undefined }));
  assert.equal(bad.ok, false);
  assert.equal(f.calls.filter((c) => c.rpc).length, 0);
});

await t("guest: signMedia signs only the pictures guest_public_media allows", async () => {
  const f = guestFake((p) => p.filter((x) => x !== "private/2.jpg"));
  const r = await runGuestOp("signMedia", { paths: ["pub/1.jpg", "private/2.jpg", "pub/3.jpg", "pub/1.jpg"] }, ctx(f));
  assert.ok(r.ok);
  const ask = f.calls.find((c) => c.rpc === "guest_public_media")!;
  assert.deepEqual((ask.args as { p_paths: string[] }).p_paths, ["pub/1.jpg", "private/2.jpg", "pub/3.jpg"]);
  assert.equal(f.storageCalls.length, 1);
  assert.deepEqual(steps(f.storageCalls[0], "createSignedUrls")[0][0], ["pub/1.jpg", "pub/3.jpg"]);
  assert.deepEqual(Object.keys((r as { data: Record<string, string> }).data).sort(), ["pub/1.jpg", "pub/3.jpg"]);

  const none = guestFake(() => []);
  assert.deepEqual(await runGuestOp("signMedia", { paths: ["private/2.jpg"] }, ctx(none)), { ok: true, data: {} });
  assert.equal(none.storageCalls.length, 0, "nothing allowed means nothing signed");
  const empty = guestFake();
  assert.deepEqual(await runGuestOp("signMedia", { paths: [] }, ctx(empty)), { ok: true, data: {} });
  assert.equal(empty.calls.length, 0);
  const bad = await runGuestOp("signMedia", { paths: "a" }, ctx(empty));
  assert.ok(!bad.ok && bad.error.code === "BAD_ARGS");
});

await t("guest: a batch runs each read and answers NEEDS_ACCOUNT for a write inside it", async () => {
  const f = guestFake();
  const r = await runGuestBatch({ calls: [{ op: "getTask", args: { taskId: G1 } }, { op: "placeBid", args: { taskId: G1 } }, { op: "platformHighlights" }] }, ctx(f));
  assert.ok(r.ok);
  const out = (r as { data: { ok: boolean; error?: { code: string } }[] }).data;
  assert.equal(out.length, 3);
  assert.equal(out[0].ok, true);
  assert.equal(out[1].ok, false);
  assert.equal(out[1].error?.code, NEEDS_ACCOUNT_CODE);
  assert.equal(out[2].ok, true);
  assert.ok(!f.calls.some((c) => c.table), "the write reached a table");
  const tooMany = await runGuestBatch({ calls: Array.from({ length: MAX_BATCH + 1 }, () => ({ op: "platformHighlights" })) }, ctx(guestFake()));
  assert.ok(!tooMany.ok && tooMany.error.code === "BAD_ARGS");
  const junk = await runGuestBatch({ calls: "x" }, ctx(guestFake()));
  assert.ok(!junk.ok);
});

await t("guest: the rate key looks like a lowercase uuid, is stable, differs per address and hides the address", async () => {
  const shape = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/;
  const a = await guestRateKey("203.0.113.7");
  assert.match(a, shape);
  assert.equal(await guestRateKey("203.0.113.7"), a);
  const b = await guestRateKey("203.0.113.8");
  assert.match(b, shape);
  assert.notEqual(a, b);
  assert.ok(!a.includes("203"), "the address must not appear");
  assert.equal(await guestRateKey(""), await guestRateKey(""));
  assert.match(await guestRateKey(""), shape);
  assert.equal(guestAddress(new Headers({ "cf-connecting-ip": " 1.2.3.4 ", "x-forwarded-for": "9.9.9.9" })), "1.2.3.4");
  assert.equal(guestAddress(new Headers({ "x-forwarded-for": "5.6.7.8, 9.9.9.9" })), "5.6.7.8");
  assert.equal(guestAddress(new Headers()), "");
});

await t("guest: IPv6 callers share one limiter key per /64, IPv4 ones keep their own", async () => {
  assert.equal(guestRateScope("203.0.113.7"), "203.0.113.7");
  assert.equal(guestRateScope("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2::/64");
  assert.equal(guestRateScope("2001:0DB8:0001:0002::1"), "2001:db8:1:2::/64");
  assert.equal(guestRateScope("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(guestRateScope("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(guestRateScope("fe80::1%eth0"), "fe80:0:0:0::/64");
  assert.equal(guestRateScope("not:an::ip::x"), "not:an::ip::x");
  assert.equal(await guestRateKey("2001:db8:1:2::1"), await guestRateKey("2001:db8:1:2:ffff::9"));
  assert.notEqual(await guestRateKey("2001:db8:1:2::1"), await guestRateKey("2001:db8:1:3::1"));
  assert.equal(await guestRateKey("::ffff:203.0.113.7"), await guestRateKey("203.0.113.7"));
});

await t("guest: addresses of one IPv6 /48 or IPv4 /24 share a network key; other networks and the address key differ", async () => {
  assert.equal(guestNetScope("203.0.113.7"), "203.0.113.0/24");
  assert.equal(guestNetScope("203.0.113.250"), "203.0.113.0/24");
  assert.equal(guestNetScope("::ffff:203.0.113.7"), "203.0.113.0/24");
  assert.equal(guestNetScope("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:db8:1::/48");
  assert.equal(guestNetScope("2001:0DB8:0001:ffff::1"), "2001:db8:1::/48");
  assert.equal(guestNetScope("2001:db8::1"), "2001:db8:0::/48");
  assert.equal(guestNetScope("not:an::ip::x"), "not:an::ip::x");
  assert.equal(await guestNetKey("203.0.113.7"), await guestNetKey("203.0.113.8"));
  assert.notEqual(await guestNetKey("203.0.113.7"), await guestNetKey("203.0.114.7"));
  // Every /64 of one /48 is a different address key but one network key.
  assert.notEqual(await guestRateKey("2001:db8:1:2::1"), await guestRateKey("2001:db8:1:3::1"));
  assert.equal(await guestNetKey("2001:db8:1:2::1"), await guestNetKey("2001:db8:1:3::1"));
  assert.notEqual(await guestNetKey("2001:db8:1:2::1"), await guestNetKey("2001:db8:2:2::1"));
  assert.notEqual(await guestNetKey("203.0.113.7"), await guestRateKey("203.0.113.7"), "a network key is never an address key");
  assert.match(await guestNetKey(""), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(GUEST_NET_PER_MINUTE > GUEST_READS_PER_MINUTE && GUEST_NET_PER_MINUTE < GUEST_ALL_SOFT_PER_MINUTE);
});

await t("guest: the limiter cost is weighted per read and summed over a batch", () => {
  assert.equal(guestCost("listOpenTasks", {}), 1);
  assert.equal(guestCost("workersNear", {}), 5);
  assert.equal(guestCost("createTask", {}), 1);
  assert.equal(guestCost("batch", { calls: [{ op: "workersNear" }, { op: "getTask" }, { op: "placeBid" }] }), 6);
  assert.equal(guestCost("batch", { calls: [{ op: "placeBid" }] }), 1, "a request always costs at least one");
  assert.equal(guestCost("batch", { calls: Array.from({ length: MAX_BATCH }, () => ({ op: "workersNear" })) }), 100);
  assert.equal(guestCost("batch", { calls: "x" }), 1);
  for (const name of Object.keys(GUEST_COST)) assert.ok(isGuestOp(name), `${name} is weighted but not a guest read`);
  assert.ok(isHeavyGuestOp("workersNear") && !isHeavyGuestOp("getTask"));
});

await t("guest: the limiter's answer is followed, and a down limiter falls back to a small bounded budget", async () => {
  const db = (answer: { data?: unknown; error?: { message: string } | null } | Error) => {
    const calls: Record<string, unknown>[] = [];
    return {
      calls,
      rpc: (fn: string, args: Record<string, unknown>) => {
        calls.push({ fn, ...args });
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null });
      },
    };
  };
  const local = new GuestLocalLimit(3, 5, () => 0);
  for (const v of ["ok", "heavy_off", "limited", "busy"]) {
    const d = db({ data: v });
    assert.equal(await guestSpend(d as unknown as Db, "k", "n", 2, local), v);
    assert.deepEqual(d.calls[0], {
      fn: "api_guest_spend", p_key: "k", p_net: "n", p_cost: 2, p_limit: GUEST_READS_PER_MINUTE, p_net_limit: GUEST_NET_PER_MINUTE,
      p_soft: GUEST_ALL_SOFT_PER_MINUTE, p_hard: GUEST_ALL_HARD_PER_MINUTE,
    });
  }
  // Down three ways: an error, a throw, a strange answer. Never "ok"; the stand-in budget runs out.
  const why: string[] = [];
  assert.equal(await guestSpend(db({ error: { message: "gone" } }) as unknown as Db, "a", "n", 2, local, (w) => why.push(w)), "heavy_off");
  assert.equal(await guestSpend(db(new Error("net")) as unknown as Db, "a", "n", 1, local, (w) => why.push(w)), "heavy_off");
  assert.equal(await guestSpend(db({ data: true }) as unknown as Db, "a", "n", 1, local, (w) => why.push(w)), "limited", "per address");
  assert.equal(await guestSpend(db({ data: true }) as unknown as Db, "b", "n", 3, local), "busy", "the whole instance");
  assert.deepEqual(why, ["gone", "net", "unexpected answer"]);
  // A new minute starts afresh.
  let now = 0;
  const l2 = new GuestLocalLimit(1, 10, () => now);
  assert.equal(l2.spend("a", 1), "heavy_off");
  assert.equal(l2.spend("a", 1), "limited");
  now = 60_000;
  assert.equal(l2.spend("a", 1), "heavy_off");
});

await t("guest: once the counter says busy for a network, it gets busy for the rest of the minute without asking or writing", async () => {
  let now = 120_000;
  const calls: string[] = [];
  const answers = ["busy", "heavy_off", "ok"];
  const d = {
    rpc: (fn: string) => {
      calls.push(fn);
      return Promise.resolve({ data: answers.shift() ?? "ok", error: null });
    },
  } as unknown as Db;
  const ceiling = new GuestCeiling(() => now);
  const local = new GuestLocalLimit(3, 5, () => now);
  assert.equal(ceiling.over("n"), false);
  assert.equal(await guestSpend(d, "k", "n", 1, local, () => {}, ceiling), "busy");
  assert.equal(calls.length, 1);
  assert.equal(ceiling.over("n"), true);
  // The rest of the minute: no database call at all for that network, whatever the address.
  now += 30_000;
  assert.equal(await guestSpend(d, "k", "n", 1, local, () => {}, ceiling), "busy");
  assert.equal(await guestSpend(d, "other", "n", 5, local, () => {}, ceiling), "busy");
  assert.equal(calls.length, 1, "no further query for that network this minute");
  // Another network is still asked about: a quiet one may have the reserve.
  assert.equal(await guestSpend(d, "other", "n2", 5, local, () => {}, ceiling), "heavy_off");
  assert.equal(calls.length, 2);
  // Too many refused networks: everyone is refused without asking, so the memory stays small.
  const small = new GuestCeiling(() => now, 1);
  small.mark("n");
  assert.equal(small.over("n3"), true);
  // A new minute asks again.
  now = 180_000;
  assert.equal(ceiling.over("n"), false);
  assert.equal(await guestSpend(d, "k", "n", 1, local, () => {}, ceiling), "ok");
  assert.equal(calls.length, 3);
  assert.equal(ceiling.over("n"), false, "an ok answer does not set it");
  // The stand-in budget's own "busy" and refusals by address or network never set it.
  const c2 = new GuestCeiling(() => now);
  const down = { rpc: () => Promise.reject(new Error("down")) } as unknown as Db;
  assert.equal(await guestSpend(down, "x", "n", 6, new GuestLocalLimit(10, 5, () => now), () => {}, c2), "busy");
  assert.equal(c2.over("n"), false);
  const lim = { rpc: () => Promise.resolve({ data: "limited", error: null }) } as unknown as Db;
  assert.equal(await guestSpend(lim, "x", "n", 1, local, () => {}, c2), "limited");
  assert.equal(c2.over("n"), false);
});

await t("guest: over the soft ceiling heavy reads answer BUSY without a query, light ones still run", async () => {
  const f = guestFake();
  const heavy = await runGuestOp("workersNear", { ...HERE, radiusKm: 10 }, ctx(f), () => {}, true);
  assert.ok(!heavy.ok && heavy.error.code === BUSY_CODE);
  assert.equal(f.calls.length, 0);
  const light = await runGuestOp("getTask", { taskId: G1 }, ctx(f), () => {}, true);
  assert.ok(light.ok);
  const b = await runGuestBatch({ calls: [{ op: "workersNear", args: { ...HERE, radiusKm: 10 } }, { op: "getTask", args: { taskId: G1 } }] }, ctx(guestFake()), () => {}, true);
  const out = (b as { data: { ok: boolean; error?: { code: string } }[] }).data;
  assert.equal(out[0].error?.code, BUSY_CODE);
  assert.equal(out[1].ok, true);
  assert.equal(guestBusy().ok, false);
});

await t("guest: list sizes, ids and paging are capped for guests", async () => {
  const f = guestFake();
  await runGuestOp("listOpenTasks", { limit: 1e9 }, ctx(f));
  assert.equal((f.calls.find((c) => c.rpc === "guest_open_posts")?.args as Record<string, unknown>)?.p_limit, GUEST_LIMIT_MAX);
  const g = guestFake();
  await runGuestOp("searchTasks", { limit: 500 }, ctx(g));
  assert.equal((g.calls.find((c) => c.rpc === "guest_open_posts")?.args as Record<string, unknown>)?.p_limit, GUEST_LIMIT_MAX);
  const tooMany = await runGuestOp("attachPosters", { taskIds: Array.from({ length: GUEST_MAX_IDS + 1 }, () => G1) }, ctx(guestFake()));
  assert.ok(!tooMany.ok && tooMany.error.code === "BAD_ARGS");
  const h = guestFake();
  await runGuestOp("listFeedbackBoard", { offset: 9_000 }, ctx(h));
  assert.equal((h.calls.find((c) => c.rpc === "guest_feedback_board_list")?.args as Record<string, unknown>)?.p_offset, GUEST_MAX_OFFSET);
  const w = guestFake();
  await runGuestOp("workersNear", { ...HERE, radiusKm: 10 }, ctx(w));
  for (const c of w.calls.filter((x) => x.rpc)) {
    const n = (c.args as { p_limit?: number }).p_limit;
    assert.ok(n === undefined || n <= 300, `${c.rpc} asked for ${n}`);
  }
});

await t("guest: only the public key with no person behind it is a guest token", () => {
  assert.equal(isGuestToken("anon-key", "anon-key", null), true);
  assert.equal(isGuestToken("other", "anon-key", { data: { claims: { role: "anon" } }, error: null }), true);
  assert.equal(isGuestToken("other", "anon-key", { data: { claims: { role: "anon", sub: UID } }, error: null }), false);
  assert.equal(isGuestToken("other", "anon-key", { data: { claims: { role: "authenticated", sub: UID } }, error: null }), false);
  assert.equal(isGuestToken("other", "anon-key", { data: null, error: new Error("bad") }), false);
  assert.equal(isGuestToken("other", "anon-key", { data: { claims: { role: "anon" } }, error: new Error("bad") }), false);
  assert.equal(isGuestToken("", "", null), false, "an empty token is never the anon key");
  assert.equal(isGuestToken("x", "anon-key", null), false);
});

await t("guest: the admin panel's maintenance and update switches also stop a guest's reads", async () => {
  for (const patch of [{ maintenance: true, maintenance_message: "Back at 6pm" }, { update_required: true, min_version: "2.0.0" }]) {
    const f = guestFake();
    const r = await runGuestOp("listOpenTasks", {}, ctx(f, { controls: controlsWith(patch) }));
    assert.ok(!r.ok);
    if (!r.ok) assert.ok(["MAINTENANCE", "UPDATE_REQUIRED"].includes(r.error.code));
    assert.equal(f.calls.length, 0);
  }
  const ok = await runGuestOp("listOpenTasks", {}, ctx(guestFake(), { controls: controlsWith() }));
  assert.ok(ok.ok);
  const unreadable = await runGuestOp("listOpenTasks", {}, ctx(guestFake(), { controls: null }));
  assert.ok(unreadable.ok, "unreadable switches never refuse");
});

// ------------------------------------------------ columns (task 2.18 A) --

const SECRET_PROFILE = ["payout_upi", "sessions_revoked_at", "sessions_keep_session", "weekly_goal_minor", "referral_code", "earn_goal"];
const SECRET_TASK = ["funded_minor", "funded_credits_minor", "funded_via", "funding_payment_id", "locked_minor", "locked_bid_id", "payout_mode", "wallet_refunded_at", "preferred_worker_id"];
const selectedColumns = (c: Call) => String(steps(c, "select")[0]?.[0] ?? "").split(",").map((x) => x.trim());
const leaky = (list: string[], banned: string[]) => banned.filter((k) => list.includes(k));
const MONEYED_TASK = (over: Record<string, unknown> = {}) => ({
  id: TASK, poster_id: OTHER, status: "LOCKED", title: "t", benchmark_minor: 100, funded_at: "2026-10-01T00:00:00Z",
  funded_minor: 103, funded_credits_minor: 3, funded_via: "wallet", funding_payment_id: "pay", locked_minor: 100, locked_bid_id: BID,
  payout_mode: "one_time", wallet_refunded_at: null, preferred_worker_id: OTHER, ...over,
});

await t("answers about another person ask for no private profile column", async () => {
  const f = fake(() => ({ data: [{ id: OTHER }], error: null }));
  await runOp("getProfile", { userId: OTHER }, ctx(f));
  await runOp("getPosterStats", { posterId: OTHER }, ctx(f));
  await runOp("listActiveWorkers", {}, ctx(f));
  const b = fake((c) => ({ data: c.table === "bids" ? [{ id: BID, worker_id: OTHER }] : [{ id: OTHER }], error: null }));
  await runOp("listBidsForTask", { taskId: TASK }, ctx(b));
  const g = fake((c) => ({ data: c.table === "tasks" ? [MONEYED_TASK()] : [{ id: OTHER }], error: null }));
  await runOp("attachPosters", { taskIds: [TASK] }, ctx(g));
  const profileReads = [...f.calls, ...b.calls, ...g.calls].filter((c) => c.table === "profiles");
  assert.ok(profileReads.length >= 5);
  for (const c of profileReads) assert.deepEqual(leaky(selectedColumns(c), SECRET_PROFILE), [], "a private profile column is asked for");
  assert.ok(selectedColumns(profileReads[0]).includes("display_name"), "the public card still has its name");
});

await t("B30: listActiveWorkers never lists a deleted account", async () => {
  const f = fake(() => ({ data: [], error: null }));
  await runOp("listActiveWorkers", {}, ctx(f));
  const read = f.calls.find((c) => c.table === "profiles");
  assert.ok(read, "it reads profiles");
  assert.ok(
    read.steps.some(([name, args]) => name === "is" && args[0] === "deleted_at" && args[1] === null),
    "deleted accounts are filtered out in the query",
  );
});

await t("a person's own profile adds only the referral code and the weekly goal", async () => {
  const f = fake(() => ({ data: { id: UID }, error: null }));
  await runOp("getProfile", { userId: UID }, ctx(f));
  const cols = selectedColumns(f.calls[0]);
  assert.ok(cols.includes("referral_code") && cols.includes("weekly_goal_minor"));
  assert.deepEqual(leaky(cols, ["payout_upi", "sessions_revoked_at", "sessions_keep_session"]), []);
  // The profile writes answer with the same owner list, never every column.
  const w = fake(() => ({ data: [{ id: UID }], error: null }));
  await runOp("updateProfile", { displayName: "Asha" }, ctx(w));
  const written = w.calls.find((c) => c.table === "profiles" && steps(c, "update").length > 0)!;
  assert.deepEqual(leaky(selectedColumns(written), ["payout_upi", "sessions_revoked_at", "sessions_keep_session"]), []);
  assert.ok(selectedColumns(written).includes("display_name"));
});

await t("saved tasks list only tasks still taking offers (not one taken, cancelled or an ended hunt)", async () => {
  // ctx() says it is 2026-10-05T10:00:00Z.
  const saved = [
    { task_id: "a", tasks: { id: "a", status: "OPEN", hunt_until: null } },
    { task_id: "b", tasks: { id: "b", status: "LOCKED", hunt_until: null } },
    { task_id: "c", tasks: { id: "c", status: "CANCELLED", hunt_until: null } },
    { task_id: "d", tasks: { id: "d", status: "OPEN", hunt_until: "2026-10-05T09:00:00+00:00" } },
    { task_id: "e", tasks: { id: "e", status: "OPEN", hunt_until: "2026-10-05T11:00:00+00:00" } },
    { task_id: "f", tasks: null },
  ];
  const f = fake(() => ({ data: saved, error: null }));
  const r = await runOp("listSavedTasks", {}, ctx(f));
  assert.ok(r.ok);
  assert.deepEqual((r.data as { id: string }[]).map((x) => x.id), ["a", "e"]);
});

await t("the open feed and every list of other people's tasks ask for no funding or hiring column", async () => {
  // search_posts finds one post, so the smart search reads its row back too.
  const f = fake((c) => (c.rpc === "search_posts" ? { data: [{ id: TASK, score: 1 }], error: null } : { data: [], error: null }));
  await runOp("listOpenTasks", {}, ctx(f));
  await runOp("searchTasks", { q: "tap" }, ctx(f));
  await runOp("recommendedTasks", { skills: ["tap"] }, ctx(f));
  await runOp("workerServices", { userId: OTHER }, ctx(f));
  await runOp("listSavedTasks", {}, ctx(f));
  const reads = f.calls.filter((x) => x.table === "tasks");
  assert.ok(reads.length >= 4);
  for (const c of reads) assert.deepEqual(leaky(selectedColumns(c), SECRET_TASK), []);
  const saved = f.calls.find((c) => c.table === "saved_tasks")!;
  assert.deepEqual(SECRET_TASK.filter((k) => String(steps(saved, "select")[0][0]).includes(k)), []);
});

await t("getTask and getTaskDetail keep the money fields for the poster and the hired worker, and drop them for anyone else", async () => {
  const run = async (op: string, task: Record<string, unknown>, assignments: unknown[]) => {
    const f = fake((c) => ({ data: c.table === "tasks" ? task : c.table === "assignments" ? assignments : c.table === "profiles" ? [] : null, error: null }));
    const r = await runOp(op, { taskId: TASK }, ctx(f));
    assert.ok(r.ok);
    return (op === "getTask" ? r.data : (r.data as { task: unknown }).task) as Record<string, unknown>;
  };
  for (const op of ["getTask", "getTaskDetail"]) {
    const stranger = await run(op, MONEYED_TASK(), []);
    assert.deepEqual(SECRET_TASK.filter((k) => k in stranger), [], `${op}: a stranger saw a private task column`);
    assert.equal(stranger.title, "t");
    assert.equal(stranger.funded_at, "2026-10-01T00:00:00Z", "the public 'payment held' time stays");
    const poster = await run(op, MONEYED_TASK({ poster_id: UID }), []);
    assert.equal(poster.locked_minor, 100, `${op}: the poster keeps the agreed price`);
    assert.equal(poster.funded_minor, 103);
    const hired = await run(op, MONEYED_TASK(), [{ id: "a1", task_id: TASK, worker_id: UID, status: "started", escrow_minor: 103 }]);
    assert.equal(hired.locked_minor, 100, `${op}: the hired worker keeps the agreed price`);
  }
});

await t("attachPosters drops the money fields of tasks the caller is not a party to, and asks about hiring only when it must", async () => {
  const open = MONEYED_TASK({ status: "OPEN", locked_minor: null });
  const f = fake((c) => ({ data: c.table === "tasks" ? [open] : [{ id: OTHER }], error: null }));
  const r = await runOp("attachPosters", { taskIds: [TASK] }, ctx(f));
  assert.ok(r.ok);
  assert.deepEqual(SECRET_TASK.filter((k) => k in (r.data as Record<string, unknown>[])[0]), []);
  assert.equal(f.calls.filter((c) => c.table === "assignments").length, 0, "an OPEN task has nobody hired, so no extra read");
  const mine = fake((c) => ({ data: c.table === "tasks" ? [MONEYED_TASK({ poster_id: UID })] : c.table === "assignments" ? [] : [{ id: UID }], error: null }));
  const own = await runOp("attachPosters", { taskIds: [TASK] }, ctx(mine));
  assert.equal(((own.ok && own.data) as Record<string, unknown>[])[0].locked_minor, 100);
  const hiredFake = fake((c) => ({ data: c.table === "tasks" ? [MONEYED_TASK()] : c.table === "assignments" ? [{ task_id: TASK }] : [{ id: OTHER }], error: null }));
  const hired = await runOp("attachPosters", { taskIds: [TASK] }, ctx(hiredFake));
  assert.equal(((hired.ok && hired.data) as Record<string, unknown>[])[0].locked_minor, 100);
  const strangerFake = fake((c) => ({ data: c.table === "tasks" ? [MONEYED_TASK()] : c.table === "assignments" ? [] : [{ id: OTHER }], error: null }));
  const stranger = await runOp("attachPosters", { taskIds: [TASK] }, ctx(strangerFake));
  assert.deepEqual(SECRET_TASK.filter((k) => k in ((stranger.ok && stranger.data) as Record<string, unknown>[])[0]), []);
});

await t("listMyBids keeps a task's money fields only where the caller's own offer was the one accepted", async () => {
  const f = fake(() => ({
    data: [
      { id: BID, worker_id: UID, tasks: MONEYED_TASK({ locked_bid_id: BID }) },
      { id: "b2", worker_id: UID, tasks: MONEYED_TASK({ id: TASK2, locked_bid_id: "someone-else" }) },
    ],
    error: null,
  }));
  const r = await runOp("listMyBids", {}, ctx(f));
  assert.ok(r.ok);
  const [won, lost] = r.data as { tasks: Record<string, unknown> }[];
  assert.equal(won.tasks.locked_minor, 100);
  assert.deepEqual(SECRET_TASK.filter((k) => k in lost.tasks), []);
});

await t("T22: a hire that ended does not carry the next worker's price and payment fields", async () => {
  const own = { status: "refunded", refund_minor: 100 };
  const f = fake((c) => c.rpc === "my_task_money" ? { data: { [TASK2]: own }, error: null } : {
    data: [
      { id: "h1", bid_id: BID, status: "started", tasks: MONEYED_TASK({ locked_bid_id: BID }) },
      { id: "h2", bid_id: "mine", status: "refunded", tasks: MONEYED_TASK({ locked_bid_id: "someone-else" }), bids: { price_minor: 70 } },
      { id: "h3", bid_id: "mine", status: "refunded", tasks: MONEYED_TASK({ id: TASK2, status: "CANCELLED", locked_bid_id: "mine" }) },
      { id: "h4", bid_id: "mine", status: "refunded", tasks: null },
      { id: "h5", bid_id: "mine", status: "released", tasks: MONEYED_TASK({ status: "COMPLETED", locked_bid_id: "mine" }) },
    ],
    error: null,
  });
  for (const args of [{}, { part: "past" }]) {
    const r = await runOp("listMyAssignments", args, ctx(f));
    assert.ok(r.ok);
    const [live, ended, cancelled, gone, done] = r.data as { tasks: Record<string, unknown>; bids?: unknown }[];
    assert.equal(live.tasks.locked_minor, 100, "the hired worker keeps the agreed price");
    assert.deepEqual(SECRET_TASK.filter((k) => k in ended.tasks), [], "nothing of the next hire");
    assert.equal(ended.tasks.title, "t", "the job itself stays in the history");
    assert.deepEqual(ended.bids, { price_minor: 70 }, "and so does the worker's own offer");
    assert.equal(cancelled.tasks.locked_minor, 100, "a cancelled job is still this worker's own deal");
    assert.deepEqual(cancelled.tasks.money, own, "with what happened to its money");
    assert.equal(gone.tasks, null);
    assert.equal(done.tasks.locked_minor, 100, "a finished job keeps its price");
  }
});

await t("T22: fees paid as a worker count only jobs this person was paid for", async () => {
  const f = fake((c) => ({
    data: c.table === "assignments" ? [{ worker_id: UID, tasks: { locked_minor: 10000, status: "COMPLETED", completed_at: null } }] : [],
    error: null,
  }));
  const r = await runOp("feesSince", {}, ctx(f));
  assert.ok(r.ok && (r.data as { commissionMinor: number }).commissionMinor > 0);
  const read = f.calls.find((c) => c.table === "assignments")!;
  assert.deepEqual(steps(read, "eq"), [["worker_id", UID], ["status", "released"]]);
});

await t("1.40 B: my live invites come from the server, for me only, and only onto my own active offers", async () => {
  const bidRows = [{ id: BID, task_id: TASK, worker_id: UID, tasks: null }, { id: "b2", task_id: TASK2, worker_id: UID, tasks: null }];
  const answer = (c: Call) =>
    c.rpc === "my_live_invites"
      ? { data: [{ task_id: TASK, offer_minor: 90000, expires_at: "2026-12-09T00:00:00Z" }, { task_id: "not-my-offer", offer_minor: 1, expires_at: "x" }], error: null }
      : { data: bidRows, error: null };
  const f = fake(answer);
  const r = await runOp("listMyBids", { part: "active" }, ctx(f));
  assert.ok(r.ok);
  const [first, second] = r.data as Record<string, unknown>[];
  assert.equal(first.invited, true);
  assert.equal(first.invite_minor, 90000);
  assert.equal(first.invite_expires_at, "2026-12-09T00:00:00Z");
  assert.equal("invited" in second, false, "an offer with no invite is not marked");
  assert.equal(r.data.length, 2, "another worker's invite never adds a row");
  const call = f.calls.find((c) => c.rpc === "my_live_invites")!;
  assert.equal(call.args, undefined, "the database knows the caller; the app cannot name another worker");
  // Past or whole lists do not ask; an empty list does not ask; a failing function is answered without.
  for (const part of ["past", undefined]) {
    const g = fake(answer);
    await runOp("listMyBids", part ? { part, limit: 30 } : {}, ctx(g));
    assert.equal(g.calls.some((c) => c.rpc === "my_live_invites"), false, String(part));
  }
  const empty = fake(() => ({ data: [], error: null }));
  await runOp("listMyBids", { part: "active" }, ctx(empty));
  assert.equal(empty.calls.some((c) => c.rpc === "my_live_invites"), false);
  const broken = fake((c) => (c.rpc === "my_live_invites" ? { data: null, error: { message: "function does not exist" } } : { data: bidRows, error: null }));
  const b = await runOp("listMyBids", { part: "active" }, ctx(broken));
  assert.ok(b.ok);
  assert.equal("invited" in (b.data as Record<string, unknown>[])[0], false);
});

await t("migration 321: Unique is a kind, not a flag: idea passes through for a request, 'unique' becomes 'none'", async () => {
  const task = { pillar: "x", title: "Which of these two sofas?", benchmarkMinor: 25000, timeLimitMinutes: 120 };
  const f = fake(() => ({ data: [{ id: "t1" }], error: null }));
  assert.ok((await runOp("createTask", { ...task, idea: "opinions", flag: "unique" }, ctx(f))).ok);
  const row = inserted(f.calls.find((c) => c.table === "tasks" && steps(c, "insert").length > 0)!);
  assert.equal(row.idea_kind, "opinions");
  assert.equal(row.flag, "none", "an older app's Unique is no longer a flag");
  assert.equal("only_on_taskdrop" in row, false, "the badge is the database's to work out");
  const urgent = fake(() => ({ data: [{ id: "t1" }], error: null }));
  assert.ok((await runOp("createTask", { ...task, idea: "price_check", flag: "urgent" }, ctx(urgent))).ok);
  const urgentRow = inserted(urgent.calls.find((c) => c.table === "tasks" && steps(c, "insert").length > 0)!);
  assert.equal(urgentRow.flag, "urgent", "the badge sits beside Urgent");
  assert.equal(urgentRow.idea_kind, "price_check");
  const plain = fake(() => ({ data: [{ id: "t1" }], error: null }));
  assert.ok((await runOp("createTask", task, ctx(plain))).ok);
  assert.equal("idea_kind" in inserted(plain.calls.find((c) => c.table === "tasks" && steps(c, "insert").length > 0)!), false);
  const service = fake(() => ({ data: [{ id: "t1" }], error: null }));
  assert.ok((await runOp("createTask", { ...task, kind: "service", idea: "opinions" }, ctx(service))).ok);
  assert.equal("idea_kind" in inserted(service.calls.find((c) => c.table === "tasks" && steps(c, "insert").length > 0)!), false, "a listing is never one");
  const bad = await runOp("createTask", { ...task, idea: "anything" }, ctx(fake()));
  assert.ok(!bad.ok && bad.error.code === "BAD_ARGS");
});

// ---------------------------------------------------------------- City Hunt --

await t("hunt: createTask passes the Hunt choice through, and only when it is set", async () => {
  const f = fake(() => ({ data: [{ id: TASK }], error: null }));
  const base = { pillar: "services", title: "Find Lantus pens in stock", benchmarkMinor: 30000, timeLimitMinutes: 120 };
  assert.ok((await runOp("createTask", { ...base, huntWindow: "2h", huntNeeds: ["photo", "place", "photo"] }, ctx(f))).ok);
  const row = inserted(f.calls.find((c) => c.table === "tasks")!);
  assert.equal(row.hunt_window, "2h");
  assert.deepEqual(row.hunt_needs, ["photo", "place"]);
  assert.equal("hunt_until" in row, false, "the database sets the end time");

  const plain = fake(() => ({ data: [{ id: TASK }], error: null }));
  assert.ok((await runOp("createTask", base, ctx(plain))).ok);
  const plainRow = inserted(plain.calls.find((c) => c.table === "tasks")!);
  assert.equal("hunt_window" in plainRow, false);
  assert.equal("hunt_needs" in plainRow, false);

  for (const bad of [{ huntWindow: "1w", huntNeeds: ["photo"] }, { huntWindow: "2h", huntNeeds: [] }, { huntWindow: "2h", huntNeeds: ["selfie"] }]) {
    const r = await runOp("createTask", { ...base, ...bad }, ctx(fake()));
    assert.equal(r.ok, false, JSON.stringify(bad));
  }
});

await t("hunt: the operations call their SQL functions with checked arguments", async () => {
  const cases: [string, Record<string, unknown>, string, Record<string, unknown>][] = [
    ["huntLook", { taskId: TASK }, "hunt_look", { p_task: TASK }],
    ["huntFinds", { taskId: TASK }, "hunt_finds_for_task", { p_task: TASK }],
    ["huntAcceptFind", { findId: BID }, "hunt_accept_find", { p_find: BID }],
    ["huntDeclineFind", { findId: BID, reason: "gone" }, "hunt_decline_find", { p_find: BID, p_reason: "gone" }],
    ["huntAskPart", { findId: BID, part: "place" }, "hunt_ask_part", { p_find: BID, p_part: "place" }],
    ["huntCounts", { taskIds: [TASK, TASK] }, "hunt_counts", { p_tasks: [TASK] }],
  ];
  for (const [op, args, rpc, want] of cases) {
    const f = fake(() => ({ data: [], error: null }));
    const r = await runOp(op, args, ctx(f));
    assert.ok(r.ok, op);
    const call = f.calls.find((c) => c.rpc === rpc);
    assert.ok(call, `${op} calls ${rpc}`);
    assert.deepEqual(call!.args, want, op);
  }
  const badCalls: [string, Record<string, unknown>][] = [
    ["huntDeclineFind", { findId: BID, reason: "rude" }],
    ["huntAskPart", { findId: BID, part: "everything" }],
    ["huntAcceptFind", { findId: "not-a-uuid" }],
    ["huntLook", {}],
  ];
  for (const [op, args] of badCalls) {
    const f = fake();
    const r = await runOp(op, args, ctx(f));
    assert.equal(r.ok, false, op);
    assert.equal(f.calls.length, 0, `${op} must not reach the database with bad arguments`);
  }
  assert.equal(rateBucket("huntAcceptFind"), "write");
  assert.equal(rateBucket("huntSendFind"), "write");
  assert.equal(rateBucket("huntFinds"), "read");
});

await t("V08b: listTaskOffers asks only the safe SQL function, as the caller, and is never a guest read", async () => {
  const f = fake(() => ({ data: { total: 0, offers: [] }, error: null }));
  const r = await runOp("listTaskOffers", { taskId: TASK }, ctx(f));
  assert.ok(r.ok);
  assert.deepEqual(r.ok && r.data, { total: 0, offers: [] });
  // One call, to the migration 324 function: the bids table itself is never read by this op.
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].rpc, "task_offer_board");
  assert.deepEqual(f.calls[0].args, { p_task: TASK });
  assert.equal(f.calls.some((c) => c.table === "bids"), false);
  // A bad id never reaches the database.
  const bad = fake();
  assert.equal((await runOp("listTaskOffers", { taskId: "x" }, ctx(bad))).ok, false);
  assert.equal(bad.calls.length, 0);
  assert.equal(rateBucket("listTaskOffers"), "read");
  assert.equal(isGuestOp("listTaskOffers"), false);
});

await t("hunt: a find's photo must be the finder's own, and a pin needs both coordinates", async () => {
  const send = { taskId: TASK, placeName: "Apollo Pharmacy", lat: 17.45, lng: 78.36 };
  const f = fake(() => ({ data: { id: "find" }, error: null }));
  assert.ok((await runOp("huntSendFind", { ...send, photoPath: `${UID}/proof-1.jpg` }, ctx(f))).ok);
  assert.deepEqual(f.calls.find((c) => c.rpc === "hunt_send_find")!.args, {
    p_task: TASK, p_photo_path: `${UID}/proof-1.jpg`, p_place_name: "Apollo Pharmacy", p_lat: 17.45, p_lng: 78.36, p_price_note: null, p_note: null,
  });
  for (const bad of [{ photoPath: `${OTHER}/proof-1.jpg` }, { photoPath: `${UID}/../x.jpg` }, { lat: 17.45, lng: null }, { lat: 91, lng: 78 }]) {
    const g = fake();
    const r = await runOp("huntSendFind", { ...send, ...bad }, ctx(g));
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.equal(g.calls.some((c) => c.rpc === "hunt_send_find"), false);
  }
  // A picture reference must be the caller's own finished upload for proof.
  const nobody = fake((c) => (c.table === "media" ? { data: [], error: null } : { data: { id: "find" }, error: null }));
  const r = await runOp("huntSendFind", { ...send, photoPath: "media:55555555-5555-4555-8555-555555555555" }, ctx(nobody));
  assert.equal(r.ok, false);
  assert.equal(nobody.calls.some((c) => c.rpc === "hunt_send_find"), false);
});

await t("hunt: a short wallet on accept carries the shortfall like lockBid", async () => {
  const f = fake(() => ({ data: null, error: { message: "Not enough money in your wallet", code: "P0001", details: "3000" } }));
  const r = await runOp("huntAcceptFind", { findId: BID }, ctx(f));
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.error.message, "Not enough money in your wallet");
    assert.equal(r.error.details, "3000");
  }
});

await t("hunt: sending a find follows the offers switch and the phone rule", () => {
  assert.equal(refusalFor("huntSendFind", controlsWith({ bidding: false }), {})?.code, "FEATURE_OFF");
  assert.equal(
    refusalFor("huntSendFind", controlsWith({ require_phone_verified: true }), {}, { phoneVerified: false })?.code,
    "PHONE_REQUIRED",
  );
  assert.equal(refusalFor("huntAcceptFind", controlsWith({ bidding: false }), {}), null, "accepting is the poster's, not an offer");
});


// ------------------------------------------------------- people map (D20) --

await t("people map: mapPeople passes the area to map_people_around and checks the ranges", async () => {
  const f = fake(() => ({ data: [], error: null }));
  const r = await runOp("mapPeople", { lat: 12.97, lng: 77.59, radiusKm: 10 }, ctx(f));
  assert.ok(r.ok);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].rpc, "map_people_around");
  assert.deepEqual(f.calls[0].args, { p_lat: 12.97, p_lng: 77.59, p_radius_km: 10 });
  for (const args of [{ lat: 91, lng: 0, radiusKm: 1 }, { lat: 0, lng: -181, radiusKm: 1 }, { lat: 0, lng: 0, radiusKm: 51 }, { lat: 0, lng: 0, radiusKm: -1 }, { lat: 0, lng: 0 }, { lat: "1", lng: 0, radiusKm: 1 }]) {
    const g = fake();
    const bad = await runOp("mapPeople", args, ctx(g));
    assert.ok(!bad.ok && bad.error.code === "BAD_ARGS", JSON.stringify(args));
    assert.equal(g.calls.length, 0);
  }
  assert.equal(rateBucket("mapPeople"), "read");
});

await t("people map: mapSharing reads only the caller's own row", async () => {
  const f = fake(() => ({ data: { share_live: true, consented_at: "2026-11-08T00:00:00Z", notice_version: "v1", audience: "people" }, error: null }));
  const r = await runOp("mapSharing", {}, ctx(f));
  assert.ok(r.ok);
  assert.equal(f.calls[0].table, "map_sharing");
  assert.deepEqual(steps(f.calls[0], "eq"), [["user_id", UID]]);
  assert.equal(rateBucket("mapSharing"), "read");
});

await t("people map: a guest gets NEEDS_ACCOUNT for every people-map op and nothing reaches the database", async () => {
  for (const name of ["mapPeople", "mapSharing", "setMapSharing", "setMapAudience", "clearMapSpot"]) {
    assert.equal(isGuestOp(name), false, name);
    const f = guestFake();
    const r = await runGuestOp(name, { lat: 12.97, lng: 77.59, radiusKm: 5, on: true, notice: "v1", audience: "people" }, ctx(f));
    assert.equal(r.ok, false, name);
    if (!r.ok) assert.equal(r.error.code, NEEDS_ACCOUNT_CODE, name);
    assert.equal(f.calls.length, 0, name + " reached the database");
  }
});

await t("people map: touchPresence without a spot is the old call, no map_spot_beat", async () => {
  for (const args of [{}, { spot: null }]) {
    const f = fake();
    const r = await runOp("touchPresence", args, ctx(f));
    assert.ok(r.ok);
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].table, "profiles");
    assert.equal(f.calls.filter((c) => c.rpc === "map_spot_beat").length, 0);
  }
});

await t("people map: touchPresence with a spot updates presence, then calls map_spot_beat once", async () => {
  const f = fake();
  const r = await runOp("touchPresence", { spot: { lat: 12.97, lng: 77.595 } }, ctx(f));
  assert.ok(r.ok);
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].table, "profiles");
  assert.equal(f.calls[1].rpc, "map_spot_beat");
  assert.deepEqual(f.calls[1].args, { p_lat: 12.97, p_lng: 77.595 });
});

await t("people map: a failing map_spot_beat never fails the caller or the presence update", async () => {
  const f = fake((c) => (c.rpc === "map_spot_beat" ? { data: null, error: { code: "42501", message: "permission denied" } } : { data: [{ id: "row" }], error: null }));
  const r = await runOp("touchPresence", { spot: { lat: 12.97, lng: 77.595 } }, ctx(f));
  assert.ok(r.ok);
  assert.equal(f.calls.filter((c) => c.rpc === "map_spot_beat").length, 1);
  // a thrown error is swallowed too
  const g = fake();
  const db = { ...g.db, rpc: async () => { throw new Error("boom"); } };
  assert.ok((await runOp("touchPresence", { spot: { lat: 1, lng: 2 } }, { ...ctx(g), db: db as never })).ok);
});

await t("people map: a spot outside the real ranges, or not a position, is refused before anything is written", async () => {
  for (const spot of [{ lat: 91, lng: 0 }, { lat: 0, lng: 181 }, { lat: "1", lng: 2 }, { lat: 1 }, { lat: NaN, lng: 2 }, [1, 2], "12,77", 5]) {
    const f = fake();
    const r = await runOp("touchPresence", { spot }, ctx(f));
    assert.ok(!r.ok && r.error.code === "BAD_ARGS", JSON.stringify(spot));
    assert.equal(f.calls.length, 0);
  }
});

await t("people map: setMapSharing sends the choice and the notice version, and rejects a bad notice", async () => {
  const f = fake(() => ({ data: null, error: null }));
  const r = await runOp("setMapSharing", { on: true, notice: "v1" }, ctx(f));
  assert.ok(r.ok);
  assert.equal(f.calls[0].rpc, "map_sharing_set");
  assert.deepEqual(f.calls[0].args, { p_on: true, p_notice: "v1" });
  assert.ok((await runOp("setMapSharing", { on: false, notice: "v12" }, ctx(fake()))).ok);
  for (const args of [{ on: true, notice: "1" }, { on: true, notice: "v" }, { on: true, notice: "vx" }, { on: true, notice: "v1; drop" }, { on: true, notice: "v" + "1".repeat(20) }, { on: true, notice: "" }, { on: true }, { on: true, notice: 1 }, { on: "yes", notice: "v1" }, { notice: "v1" }]) {
    const g = fake();
    const bad = await runOp("setMapSharing", args, ctx(g));
    assert.ok(!bad.ok && bad.error.code === "BAD_ARGS", JSON.stringify(args));
    assert.equal(g.calls.length, 0);
  }
  assert.equal(rateBucket("setMapSharing"), "write");
});

await t("people map: setMapAudience sends the audience and the notice, and rejects anything else", async () => {
  const f = fake(() => ({ data: null, error: null }));
  const r = await runOp("setMapAudience", { audience: "everyone", notice: "v2" }, ctx(f));
  assert.ok(r.ok);
  assert.equal(f.calls[0].rpc, "map_audience_set");
  assert.deepEqual(f.calls[0].args, { p_audience: "everyone", p_notice: "v2" });
  assert.ok((await runOp("setMapAudience", { audience: "people", notice: "v2" }, ctx(fake()))).ok);
  for (const args of [{ audience: "all", notice: "v2" }, { audience: "Everyone", notice: "v2" }, { audience: "", notice: "v2" }, { audience: "everyone" }, { audience: "everyone", notice: "2" }, { audience: "everyone", notice: "v2; drop" }, { audience: 1, notice: "v2" }, { notice: "v2" }]) {
    const g = fake();
    const bad = await runOp("setMapAudience", args, ctx(g));
    assert.ok(!bad.ok && bad.error.code === "BAD_ARGS", JSON.stringify(args));
    assert.equal(g.calls.length, 0);
  }
  assert.equal(rateBucket("setMapAudience"), "write");
});

await t("people map: clearMapSpot calls map_spot_clear and is a write", async () => {
  const f = fake(() => ({ data: null, error: null }));
  assert.ok((await runOp("clearMapSpot", {}, ctx(f))).ok);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].rpc, "map_spot_clear");
  assert.equal(rateBucket("clearMapSpot"), "write");
});
await t("B98: a proof over the table's limits is refused in plain words, before anything is written", async () => {
  const file = (i: number) => ({ path: `${UID}/after${i}.jpg`, kind: "image", name: "Photo" });
  const tooLong = fake();
  const a = await runOp("submitProof", { taskId: TASK, summary: "x".repeat(2001), files: [] }, ctx(tooLong));
  assert.ok(!a.ok && a.error.code === "BAD_ARGS");
  if (!a.ok) assert.match(a.error.message, /at most 2000 characters/);
  assert.ok(tooLong.calls.every((c) => c.steps.length === 0));
  const tooMany = fake();
  const b = await runOp("submitProof", { taskId: TASK, summary: "Finished the work", files: Array.from({ length: 11 }, (_, i) => file(i)) }, ctx(tooMany));
  assert.ok(!b.ok && b.error.code === "BAD_ARGS");
  if (!b.ok) assert.match(b.error.message, /at most 10 files/);
  assert.ok(tooMany.calls.every((c) => c.steps.length === 0));
  // Exactly the limits go through.
  const ok = fake(() => ({ data: [{ id: "p1" }], error: null }));
  const c = await runOp("submitProof", { taskId: TASK, summary: "x".repeat(2000), files: Array.from({ length: 10 }, (_, i) => file(i)) }, ctx(ok));
  assert.ok(c.ok);
  assert.equal(packageRules.PROOF_LIMITS.SUMMARY_MAX, serverRules.PROOF_LIMITS.SUMMARY_MAX, "the server's copy matches packages/rules");
  assert.equal(packageRules.PROOF_LIMITS.FILES_MAX, serverRules.PROOF_LIMITS.FILES_MAX, "the server's copy matches packages/rules");
});

// ------------------------------------------------ round 8: server limits --

await t("round 8: the server's copy of OFFER_LIMITS, PROFILE_LIMITS, MEDIA and TIMING matches packages/rules", () => {
  assert.deepEqual({ ...serverRules.OFFER_LIMITS }, { ...packageRules.OFFER_LIMITS });
  assert.deepEqual({ ...serverRules.PROFILE_LIMITS }, { ...packageRules.PROFILE_LIMITS });
  assert.deepEqual({ ...serverRules.MEDIA }, { ...packageRules.MEDIA });
  assert.deepEqual({ ...serverRules.TIMING }, { ...packageRules.TIMING });
});

await t("S1-12/S4-21: a task video must have a readable length of 1 to 60 seconds", async () => {
  const task = { pillar: "services", title: "Fix tap", benchmarkMinor: 5000, timeLimitMinutes: 30 };
  const path = `${UID}/x.mp4`;
  for (const seconds of [3600, 61, -5, 0, 1.5e9, null, undefined, "30"]) {
    const r = await runOp("createTask", { ...task, media: { kind: "video", path, seconds } }, ctx(fake()));
    assert.equal(r.ok, false, String(seconds));
  }
  const f = fake();
  const ok = await runOp("createTask", { ...task, media: { kind: "video", path, seconds: 59.6 } }, ctx(f));
  assert.ok(ok.ok);
  assert.equal(inserted(f.calls[0]).media_seconds, 60);
  const img = fake();
  await runOp("createTask", { ...task, media: { kind: "image", path: `${UID}/a.jpg`, seconds: 9999 } }, ctx(img));
  assert.equal(inserted(img.calls[0]).media_seconds, null, "a picture carries no length");
});

await t("S1-13: milestones are { title, pct } adding up to 100, with no contacts", async () => {
  const task = { pillar: "services", title: "Fix tap", benchmarkMinor: 5000, timeLimitMinutes: 30 };
  const badOnes = [
    [{ x: "<b>hi</b>", amount: -500 }, 1, "a"],
    [{ title: "a", pct: 30 }],
    [{ title: "a", pct: -10 }, { title: "b", pct: 110 }],
    [{ title: "Call 9876543210", pct: 100 }],
    [{ title: "  ", pct: 100 }],
  ];
  for (const milestones of badOnes) {
    assert.equal((await runOp("createTask", { ...task, milestones }, ctx(fake()))).ok, false, JSON.stringify(milestones));
  }
  const f = fake();
  const ok = await runOp("createTask", { ...task, milestones: [{ title: " Start ", pct: 50, extra: 1 }, { title: "Done", pct: 50 }] }, ctx(f));
  assert.ok(ok.ok);
  assert.deepEqual(inserted(f.calls[0]).milestones, [{ title: "Start", pct: 50 }, { title: "Done", pct: 50 }]);
});

await t("S1-14: a crew split keeps the remainder, so the slots add up to the budget", async () => {
  const f = fake();
  await runOp("createTask", { pillar: "services", title: "Fix tap", benchmarkMinor: 10000, timeLimitMinutes: 30, crewSize: 3 }, ctx(f));
  const slots = steps(f.calls[0], "insert")[0][0] as unknown as { benchmark_minor: number }[];
  assert.equal(slots.length, 3);
  assert.equal(slots.reduce((n, s) => n + s.benchmark_minor, 0), 10000);
  assert.deepEqual(slots.map((s) => s.benchmark_minor), [3334, 3333, 3333]);
});

await t("S5-12/S5-13/L2-4: an offer's note and time are checked on the server", async () => {
  const base = { taskId: TASK, priceMinor: 5000 };
  for (const op of ["placeBid", "updateBid"] as const) {
    const more = op === "updateBid" ? { bidId: TASK } : {};
    const run = (x: Record<string, unknown>) => runOp(op, { ...base, ...more, ...x }, ctx(fake()));
    assert.equal((await run({ timeLimitMinutes: 60, message: "hi" })).ok, false, "a short note");
    assert.equal((await run({ timeLimitMinutes: 99999 * 60 })).ok, false, "11 years");
    assert.equal((await run({ timeLimitMinutes: 43_201 })).ok, false, "just over 30 days");
    assert.equal((await run({ timeLimitMinutes: 0 })).ok, false, "zero minutes");
    assert.equal((await run({ timeLimitMinutes: 1.5 })).ok, false, "a fraction");
    assert.equal((await run({})).ok, false, "no time");
    assert.equal((await run({ timeLimitMinutes: 43_200, message: "I have done this many times" })).ok, true, "exactly 30 days");
    assert.equal((await run({ timeLimitMinutes: 1 })).ok, true, "a price-only quote still works");
    const r = await run({ timeLimitMinutes: 0 });
    if (!r.ok) assert.match(r.error.message, /at least 1 minute/);
  }
});

await t("S5-41: an offered service has a price floor of ₹20 on the server, or no price at all (owner, 1 Dec 2026)", async () => {
  const svc = { id: TASK, title: "Tutoring", description: "x", deliveryDays: 2 };
  assert.equal((await runOp("updateListing", { ...svc, priceMinor: 0 }, ctx(fake()))).ok, true, "no price: ask for a quote");
  assert.equal((await runOp("updateListing", { ...svc, priceMinor: 1 }, ctx(fake()))).ok, false);
  assert.equal((await runOp("updateListing", { ...svc, priceMinor: -100 }, ctx(fake()))).ok, false);
  assert.equal((await runOp("updateListing", { ...svc, priceMinor: 1999 }, ctx(fake()))).ok, false);
  assert.equal((await runOp("updateListing", { ...svc, priceMinor: 2000 }, ctx(fake()))).ok, true);
});

await t("S6-11: 8 skills and 6 languages at most", async () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
  assert.equal((await runOp("updateProfile", { skills: many(9) }, ctx(fake()))).ok, false);
  assert.equal((await runOp("updateProfile", { skills: many(8) }, ctx(fake()))).ok, true);
  assert.equal((await runOp("updateProfileExtras", { languages: many(7) }, ctx(fake()))).ok, false);
  assert.equal((await runOp("updateProfileExtras", { languages: many(6) }, ctx(fake()))).ok, true);
});

await t("S1-17: a refused field is named in plain words, not by the code's name", async () => {
  const r = await runOp("updateProfile", { displayName: "   " }, ctx(fake()));
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.error.code, "BAD_ARGS");
    assert.doesNotMatch(r.error.message, /Invalid|displayName/);
  }
  const g = await runOp("getTask", { taskId: "nope" }, ctx(fake()));
  if (!g.ok) assert.doesNotMatch(g.error.message, /Invalid/);
});

await t("S1-22/S1-23: unread counts pass 200 and threads come from one latest message per task", async () => {
  const items = Array.from({ length: 450 }, (_, i) => ({ id: `n${i}`, task_id: null }));
  const f = fake((c) => (c.table === "notifications" ? { data: items, error: null } : { data: [], error: null }));
  const r = await runOp("countUnreadFor", { side: "worker" }, ctx(f));
  assert.equal(r.ok && r.data, 450);
  // 1.38 E: chat messages have their own count on the Messages icon.
  for (const op of ["countUnreadFor", "countUnreadNotifications"]) {
    const g = fake(() => ({ data: [], error: null }));
    await runOp(op, { side: "worker" }, ctx(g));
    assert.deepEqual(steps(g.calls.find((c) => c.table === "notifications")!, "neq")[0], ["kind", "message"]);
  }
  const th = fake((c) =>
    c.rpc === "my_thread_latest"
      ? { data: [{ task_id: TASK, body: "old chat", created_at: "2026-01-01T00:00:00Z", sender_id: UID }], error: null }
      : c.table === "tasks" ? { data: [{ id: TASK, title: "Old", status: "COMPLETED", updated_at: "2026-01-01T00:00:00Z" }], error: null } : { data: [], error: null });
  const t2 = await runOp("listThreads", {}, ctx(th));
  assert.ok(t2.ok);
  assert.ok(th.calls.some((c) => c.rpc === "my_thread_latest"));
  assert.equal(t2.ok && (t2.data as { taskId: string }[])[0].taskId, TASK);
});

await t("S1-21: the lists of my own things say their cap", async () => {
  for (const [op, table] of [["listMyTasks", "tasks"], ["listMyBids", "bids"], ["listMyAssignments", "assignments"], ["listTickets", "support_tickets"]] as const) {
    const f = fake(() => ({ data: [], error: null }));
    await runOp(op, {}, ctx(f));
    const call = f.calls.find((c) => c.table === table)!;
    assert.deepEqual(steps(call, "limit"), [[500]], op);
  }
});

await t("F17: a part of my lists is the live rows in one go, and history a page at a time", async () => {
  const run = async (op: string, args: Record<string, unknown>, table: string) => {
    const f = fake(() => ({ data: [], error: null }));
    const r = await runOp(op, args, ctx(f));
    assert.ok(r.ok, op);
    return f.calls.find((c) => c.table === table)!;
  };
  for (const [op, table, col] of [["listMyTasks", "tasks", "poster_id"], ["listMyBids", "bids", "worker_id"], ["listMyAssignments", "assignments", "worker_id"]] as const) {
    const past = await run(op, { part: "past", limit: 60, userId: OTHER }, table);
    assert.deepEqual(steps(past, "range"), [[0, 59]], op);
    assert.deepEqual(steps(past, "limit"), [], op);
    assert.deepEqual(steps(past, "eq").find(([c]) => c === col), [col, UID], op);
    const active = await run(op, { part: "active" }, table);
    assert.deepEqual(steps(active, "limit"), [[500]], op);
    assert.deepEqual(steps(active, "range"), [], op);
    const bad = await runOp(op, { part: "everything" }, ctx(fake()));
    assert.ok(!bad.ok, op);
  }
  assert.deepEqual(steps(await run("listSavedTasks", { limit: 30, offset: 30 }, "saved_tasks"), "range"), [[30, 59]]);
  assert.deepEqual(steps(await run("listSavedTasks", {}, "saved_tasks"), "range"), []);
});

await t("F17: the history tabs are counted from the caller's own rows", async () => {
  const f = fake((c) => c.table === "tasks"
    ? { data: [{ status: "COMPLETED", crew_id: null }, { status: "CANCELLED", crew_id: null }, { status: "OPEN", crew_id: null }], error: null }
    : { data: [], error: null, count: 4 });
  const poster = await runOp("myPastCounts", { side: "poster", userId: OTHER }, ctx(f));
  assert.deepEqual(poster.ok && poster.data, { completed: 1, closed: 1 });
  assert.deepEqual(steps(f.calls[0], "eq").find(([c]) => c === "poster_id"), ["poster_id", UID]);
  const w = fake(() => ({ data: [], error: null, count: 4 }));
  const worker = await runOp("myPastCounts", { side: "worker" }, ctx(w));
  assert.deepEqual(worker.ok && worker.data, { closed: 0, saved: 4 });
  for (const [table, col] of [["assignments", "worker_id"], ["bids", "worker_id"], ["saved_tasks", "user_id"]] as const) {
    assert.deepEqual(steps(w.calls.find((c) => c.table === table)!, "eq").find(([c]) => c === col), [col, UID], table);
  }
});

await t("334: the My lists and the task page carry the recorded money, read once for the whole list", async () => {
  const other = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const money = { status: "split", refund_minor: 6300, release_minor: 4000 };
  const row = (id: string) => ({ id, poster_id: UID, status: "COMPLETED" });
  const f = fake((c) => c.rpc === "my_task_money"
    ? { data: { [TASK]: money }, error: null }
    : { data: c.table === "tasks" ? [row(TASK), row(other)] : c.table === "assignments" ? [{ tasks: row(TASK) }, { tasks: null }] : [], error: null });
  const list = await runOp("listMyTasks", { kind: "request" }, ctx(f));
  assert.deepEqual(list.ok && list.data, [{ ...row(TASK), money }, row(other)]);
  assert.equal(f.calls.filter((c) => c.rpc === "my_task_money").length, 1);
  const jobs = await runOp("listMyAssignments", {}, ctx(f));
  assert.deepEqual(jobs.ok && jobs.data, [{ tasks: { ...row(TASK), money } }, { tasks: null }]);
  // The read failing (a database without 334) leaves the list as it was.
  const g = fake((c) => c.rpc ? { data: null, error: { message: "no such function", code: "PGRST202" } } : { data: [row(TASK)], error: null });
  const plain = await runOp("listMyTasks", { kind: "request" }, ctx(g));
  assert.deepEqual(plain.ok && plain.data, [row(TASK)]);
});

await t("334: an offer says whether its worker was hired on the task before", async () => {
  const f = fake((c) => ({ data: c.table === "bids" ? [{ id: BID, worker_id: OTHER }, { id: "b2", worker_id: UID }] : c.table === "assignments" ? [{ worker_id: OTHER }] : [], error: null }));
  const r = await runOp("listBidsForTask", { taskId: TASK }, ctx(f));
  assert.deepEqual(r.ok && (r.data as { once_hired: boolean }[]).map((b) => b.once_hired), [true, false]);
  const none = await runOp("getMyBid", { taskId: TASK }, ctx(fake(() => ({ data: null, error: null }))));
  assert.equal(none.ok && none.data, null);
});

await t("438: an offer carries its worker's finished tasks, and null (not 0) when they could not be read", async () => {
  const bids = [{ id: BID, worker_id: OTHER }, { id: "b2", worker_id: UID }];
  const done = async (answer: { data: unknown; error: unknown }) => {
    const f = fake((c) => c.rpc === "workers_jobs_done" ? answer : { data: c.table === "bids" ? bids : [], error: null });
    const r = await runOp("listBidsForTask", { taskId: TASK }, ctx(f));
    return r.ok && (r.data as { worker_jobs_done: number | null }[]).map((b) => b.worker_jobs_done);
  };
  assert.deepEqual(await done({ data: [{ worker_id: OTHER, jobs_done: 14 }], error: null }), [14, 0]);
  assert.deepEqual(await done({ data: null, error: { message: "no such function", code: "PGRST202" } }), [null, null]);
});

await t("438: a task with more than 100 offers counts every worker, in groups of 100", async () => {
  const bids = Array.from({ length: 101 }, (_, i) => ({ id: `b${i}`, worker_id: `w${i}` }));
  const f = fake((c) => c.rpc === "workers_jobs_done" ? { data: [{ worker_id: "w100", jobs_done: 7 }], error: null } : { data: c.table === "bids" ? bids : [], error: null });
  const r = await runOp("listBidsForTask", { taskId: TASK }, ctx(f));
  assert.equal(f.calls.filter((c) => c.rpc === "workers_jobs_done").length, 2);
  assert.equal(r.ok && (r.data as { worker_jobs_done: number | null }[])[100].worker_jobs_done, 7);
});

await t("334: My complaints lists a report only for a worker who did the work", async () => {
  const f = fake(() => ({ data: [], error: null }));
  await runOp("listMyDisputes", {}, ctx(f));
  assert.deepEqual(steps(f.calls.find((c) => c.table === "assignments")!, "in"), [["status", ["started", "released"]]]);
});

await t("S1-19: a guest's lists are held to the guest limits", async () => {
  const f = fake(() => ({ data: [], error: null }));
  const r = await runGuestOp("remoteTasks", { limit: 200 }, ctx(f));
  assert.ok(r.ok);
  const lim = f.calls.flatMap((c) => steps(c, "limit")).flat();
  assert.ok(lim.every((n) => (n as number) <= 100), `a guest read asked for ${lim.join(",")} rows`);
});
await t("support (280): openTicket sends the task and photos; an old call still works with empty extras", async () => {
  const f = fake(() => ({ data: { id: "t1", number: 1042 }, error: null }));
  const photos = ["media:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", `${UID}/p.jpg`];
  const r = await runOp("openTicket", { category: "payment", body: "My refund did not arrive", taskId: TASK, attachments: photos }, ctx(f));
  assert.ok(r.ok);
  assert.deepEqual(f.calls[0].rpc, "open_support_ticket");
  assert.deepEqual(f.calls[0].args, {
    p_category: "payment", p_body: "My refund did not arrive", p_page: null, p_task_id: TASK, p_attachments: photos,
  });
  const old = fake(() => ({ data: { id: "t1" }, error: null }));
  assert.ok((await runOp("openTicket", { category: "bug", body: "The map is blank", page: "Map" }, ctx(old))).ok);
  assert.deepEqual(old.calls[0].args, { p_category: "bug", p_body: "The map is blank", p_page: "Map", p_task_id: null, p_attachments: [] });
});

await t("support (280): photos are at most 3 strings and a task id must be an id; bad input never reaches the database", async () => {
  for (const extra of [
    { attachments: ["a", "b", "c", "d"] },
    { attachments: "media:x" },
    { attachments: [5] },
    { attachments: ["   "] },
    { attachments: ["x".repeat(301)] },
    { taskId: "not-a-task" },
  ]) {
    const f = fake();
    const r = await runOp("openTicket", { category: "bug", body: "hello there", ...extra }, ctx(f));
    assert.equal(r.ok, false, JSON.stringify(extra).slice(0, 80));
    assert.equal(f.calls.length, 0);
  }
  const f = fake(() => ({ data: { id: "m1" }, error: null }));
  assert.ok((await runOp("replyTicket", { ticketId: TASK, body: "Here it is", attachments: [`${UID}/a.jpg`, `${UID}/a.jpg`] }, ctx(f))).ok);
  assert.deepEqual(f.calls[0].args, { p_ticket_id: TASK, p_body: "Here it is", p_attachments: [`${UID}/a.jpg`] });
  const old = fake(() => ({ data: { id: "m1" }, error: null }));
  assert.ok((await runOp("replyTicket", { ticketId: TASK, body: "No photos" }, ctx(old))).ok);
  assert.deepEqual(old.calls[0].args, { p_ticket_id: TASK, p_body: "No photos", p_attachments: [] });
});

await t("support (280): reopenTicket and rateTicket call their functions; a rating is a whole 1-5", async () => {
  const f = fake(() => ({ data: { id: TASK }, error: null }));
  assert.ok((await runOp("reopenTicket", { ticketId: TASK }, ctx(f))).ok);
  assert.equal(f.calls[0].rpc, "reopen_support_ticket");
  assert.deepEqual(f.calls[0].args, { p_ticket: TASK });
  assert.ok((await runOp("rateTicket", { ticketId: TASK, rating: 5, note: "  Quick and kind  " }, ctx(f))).ok);
  assert.equal(f.calls[1].rpc, "rate_support_ticket");
  assert.deepEqual(f.calls[1].args, { p_ticket: TASK, p_rating: 5, p_note: "Quick and kind" });
  assert.ok((await runOp("rateTicket", { ticketId: TASK, rating: 1 }, ctx(f))).ok);
  assert.deepEqual(f.calls[2].args, { p_ticket: TASK, p_rating: 1, p_note: null });
  for (const rating of [0, 6, 4.5, "5", null]) {
    const g = fake();
    assert.equal((await runOp("rateTicket", { ticketId: TASK, rating }, ctx(g))).ok, false, String(rating));
    assert.equal(g.calls.length, 0);
  }
  const g = fake();
  assert.equal((await runOp("rateTicket", { ticketId: TASK, rating: 3, note: "x".repeat(501) }, ctx(g))).ok, false);
  assert.equal((await runOp("reopenTicket", { ticketId: "nope" }, ctx(g))).ok, false);
  assert.equal(g.calls.length, 0);
});

await t("support (280): a person gets only their own request and never an internal note", async () => {
  const f = fake((c) =>
    c.table === "support_tickets"
      ? { data: { id: TASK, user_id: UID, number: 1042, task: { id: TASK2, title: "Fix tap" } }, error: null }
      : { data: [{ id: "m1", body: "hi" }], error: null });
  const r = await runOp("getTicket", { ticketId: TASK }, ctx(f));
  assert.ok(r.ok && r.data);
  const tq = f.calls.find((c) => c.table === "support_tickets")!;
  assert.deepEqual(steps(tq, "eq"), [["id", TASK], ["user_id", UID]]);
  const sel = String(steps(tq, "select")[0][0]);
  for (const col of ["number", "task_id", "first_response_at", "resolved_at", "rating", "task:tasks(id, title)"]) assert.ok(sel.includes(col), col);
  for (const col of ["assignee_id", "priority", "internal"]) assert.ok(!sel.includes(col), col);
  const mq = f.calls.find((c) => c.table === "support_messages")!;
  assert.deepEqual(steps(mq, "eq"), [["ticket_id", TASK], ["internal", false]]);
  const msel = String(steps(mq, "select")[0][0]);
  assert.ok(msel.includes("attachments"));
  assert.ok(!msel.includes("internal"), "the internal flag is not sent");

  const l = fake(() => ({ data: [], error: null }));
  await runOp("listTickets", {}, ctx(l));
  const lq = l.calls.find((c) => c.table === "support_tickets")!;
  assert.deepEqual(steps(lq, "eq"), [["user_id", UID]]);
  assert.ok(String(steps(lq, "select")[0][0]).includes("task:tasks(id, title)"));

  const none = fake(() => ({ data: null, error: null }));
  const n = await runOp("getTicket", { ticketId: TASK }, ctx(none));
  assert.ok(n.ok && n.data === null);
  assert.equal(none.calls.filter((c) => c.table === "support_messages").length, 0, "no thread read for a request that is not theirs");
});

await t("support (280): the new ops sit in the support group and are writes", () => {
  for (const op of ["reopenTicket", "rateTicket"]) {
    assert.equal(GROUP_OF[op], "support", op);
    assert.ok(Object.prototype.hasOwnProperty.call(WRITE_OPS, op), op);
  }
});

console.log(`\n${passed} passed`);
