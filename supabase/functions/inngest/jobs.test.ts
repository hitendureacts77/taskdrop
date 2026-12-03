/**
 * Tests for the Inngest jobs' logic, against a fake database.
 *
 * Run from the repo root with Node 22+ (also part of `npm test`):
 *   node --experimental-strip-types --no-warnings --test supabase/functions/inngest/jobs.test.ts
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ALERT_EVENTS, alertFor, call, chunk, compareProviderPayment, deadKeys, expoReceipts, expoSend, lockScreenSafe, ownFiles, personIdFor, PLAIN_PUSH,
  cronHealthReport, jobFailure, readTickets, safeData, saveAlert, toEvents, tokenKey, tokensForKeys, type Fetch, type PushMessage, type Rpc,
  PUSH_MAX_MESSAGES, readPushReceipts, RECEIPT_BATCH, sendPush,
} from "./jobs.ts";

test("outbox rows become Inngest events keyed by the outbox id", () => {
  const events = toEvents([
    { id: "a1", kind: "support.opened", data: { category: "payment" }, created_at: "2026-10-12T00:00:00Z" },
    { id: "b2", kind: "user.signed_up", data: undefined as never, created_at: "2026-10-12T00:00:01Z" },
  ]);
  assert.deepEqual(events, [
    { id: "a1", name: "taskdrop/support.opened", data: { category: "payment" } },
    { id: "b2", name: "taskdrop/user.signed_up", data: {} },
  ]);
});

test("every alerting event has an alert, and nothing else does", () => {
  for (const name of ALERT_EVENTS) {
    assert.ok(alertFor(name, {}), `${name} should alert`);
  }
  assert.equal(alertFor("taskdrop/user.signed_up", { name: "A" }), null);
  const m = alertFor("taskdrop/money.mismatch", { day: "2026-11-19", ours_minor: 103000, theirs_minor: 100000 });
  assert.ok(m && m.kind === "money_mismatch" && m.body.includes("₹1,030") && m.body.includes("₹1,000"));
  assert.equal(alertFor("taskdrop/money.move_failed", { part: "release" })?.kind, "money_move_failed");
  assert.equal(alertFor("taskdrop/user.deleted", {}), null);
  assert.equal(alertFor("taskdrop/something.else", {}), null);
});

test("alert wording carries the facts and survives missing fields", () => {
  const w = alertFor("taskdrop/withdrawal.requested", { amount_rupees: 12500, name: "Asha", via: "UPI" });
  assert.equal(w?.title, "Withdrawal requested: ₹12,500");
  assert.equal(w?.body, "Asha via UPI");

  const f = alertFor("taskdrop/payout.failed", { amount_rupees: 499.5, name: "Ravi" });
  assert.equal(f?.kind, "payout_failed");
  assert.equal(f?.title, "Payout failed: ₹499.5");
  assert.equal(f?.body, "Ravi. Open Payouts to see why.");

  const d = alertFor("taskdrop/dispute.opened", {});
  assert.equal(d?.title, "Dispute opened");
  assert.equal(d?.body, "Poster: someone. Open Disputes to decide.");

  const s = alertFor("taskdrop/support.opened", { from: "Meera", category: "payment" });
  assert.equal(s?.title, "New help request");
  assert.equal(s?.body, "Meera · payment. Open Help requests to read it.");
  // reopen_support_ticket (migration 280) raises the same event, marked as a reopen.
  const r = alertFor("taskdrop/support.opened", { user_id: "u1", category: "safety", reopened: true }, "Meera");
  assert.equal(r?.title, "Help request reopened");
  assert.equal(r?.body, "Meera · safety. Open Help requests to read it.");
});

test("alerts name people from a database lookup; events carry ids only", () => {
  const w = alertFor("taskdrop/withdrawal.requested", { amount_rupees: 100, user_id: "u1", via: "UPI" }, "Asha");
  assert.equal(w?.body, "Asha via UPI");
  assert.equal(alertFor("taskdrop/payout.failed", { user_id: "u1" })?.body, "someone. Open Payouts to see why.");
  assert.equal(alertFor("taskdrop/dispute.opened", { poster_id: "p1" }, "Ravi")?.body, "Poster: Ravi. Open Disputes to decide.");
  assert.equal(alertFor("taskdrop/support.opened", { user_id: "u1", category: "payment" }, "Meera")?.body, "Meera · payment. Open Help requests to read it.");
  assert.equal(personIdFor("taskdrop/dispute.opened", { poster_id: "p1", user_id: "x" }), "p1");
  assert.equal(personIdFor("taskdrop/support.opened", { user_id: "u1" }), "u1");
  assert.equal(personIdFor("taskdrop/payout.failed", {}), null);
});

test("text a person typed never reaches an alert or its stored data, even from an old queued event", () => {
  const old = {
    subject: "Call me on 9876543210",
    reason: "UPI id asha@okbank not found",
    title: "Fix the flat at 12 Cross Road",
    from: "Meera",
    name: "Ravi",
    poster: "Asha",
    category: "payment",
    amount_rupees: 100,
    ticket_id: "t1",
  };
  for (const name of ["support.opened", "payout.failed", "dispute.opened"]) {
    const a = alertFor("taskdrop/" + name, old);
    assert.ok(a, name);
    assert.doesNotMatch(`${a?.title} ${a?.body}`, /9876543210|asha@okbank|Cross Road|Call me|not found/, name);
  }
  const kept = safeData(old);
  assert.deepEqual(Object.keys(kept).sort(), ["amount_rupees", "category", "from", "name", "poster", "ticket_id"]);
  assert.doesNotMatch(JSON.stringify(kept), /9876543210|asha@okbank|Cross Road/);
});

test("a database error is thrown so Inngest retries the step", async () => {
  const bad: Rpc = async () => ({ data: null, error: { message: "boom" } });
  await assert.rejects(() => call(bad, "outbox_pending"), /outbox_pending: boom/);
});

test("saveAlert passes the alert to record_admin_alert and returns its id", async () => {
  const seen: Array<[string, Record<string, unknown> | undefined]> = [];
  const ok: Rpc = async (name, args) => {
    seen.push([name, args]);
    return { data: "alert-id", error: null };
  };
  const id = await saveAlert(ok, { kind: "dispute", title: "T", body: "B" }, { task_id: "x" });
  assert.equal(id, "alert-id");
  assert.deepEqual(seen, [["record_admin_alert", { p_kind: "dispute", p_title: "T", p_body: "B", p_data: { task_id: "x" } }]]);
});

test("our payment is compared with Razorpay's payment link", () => {
  const ours = (status: string, amount_minor = 50000) => ({ id: "p1", provider_ref: "plink_1", status, amount_minor, created_at: "2026-10-17T00:00:00Z" });
  assert.equal(compareProviderPayment(ours("paid"), { status: "paid", amount: 50000 }), null);
  assert.equal(compareProviderPayment(ours("created"), { status: "created", amount: 50000 }), null);
  assert.equal(compareProviderPayment(ours("created"), { status: "expired", amount: 50000 }), null, "expired is not a disagreement");
  assert.equal(compareProviderPayment(ours("cancelled"), { status: "cancelled" }), null);
  assert.match(compareProviderPayment(ours("created"), { status: "paid", amount: 50000 })?.note ?? "", /Razorpay says paid/);
  assert.match(compareProviderPayment(ours("paid"), { status: "created", amount: 50000 })?.note ?? "", /We say paid/);
  assert.match(compareProviderPayment(ours("paid"), { status: "paid", amount: 49900 })?.note ?? "", /amount differs/);
  assert.equal(compareProviderPayment(ours("paid"), null)?.theirs, "not found");
});

// ---------------------------------------------------------------------- push --

const T1 = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]";
const T2 = "ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]";
const T3 = "ExponentPushToken[cccccccccccccccccccccc]";

const reply = (status: number, body: unknown): Fetch => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test("a device token never appears in what a step would hand back", async () => {
  const key = await tokenKey(T1);
  assert.match(key, /^[0-9a-f]{16}$/);
  assert.ok(!key.includes("aaaa"));
  assert.equal(key, await tokenKey(T1));
  assert.notEqual(key, await tokenKey(T2));
});

test("sending: ok tickets wait for a receipt, gone devices are named, the rest count as failed", async () => {
  const msgs = [{ to: T1 }, { to: T2 }, { to: T3 }];
  const out = await readTickets(msgs, [
    { status: "ok", id: "tk1" },
    { status: "error", details: { error: "DeviceNotRegistered" } },
    { status: "error", details: { error: "MessageRateExceeded" } },
  ]);
  assert.deepEqual(out.waiting, [{ id: "tk1", key: await tokenKey(T1) }]);
  assert.deepEqual(out.dead, [T2]);
  assert.equal(out.failed, 1);
  // Expo returning fewer tickets than messages is a failure, never a crash.
  assert.equal((await readTickets(msgs, [])).failed, 3);
});

test("receipts: only a DeviceNotRegistered error removes a device, and it is matched back by key", async () => {
  const waiting = [
    { id: "r1", key: await tokenKey(T1) },
    { id: "r2", key: await tokenKey(T2) },
    { id: "r3", key: await tokenKey(T3) },
  ];
  const keys = deadKeys(waiting, {
    r1: { status: "ok" },
    r2: { status: "error", details: { error: "DeviceNotRegistered" } },
    r3: { status: "error", details: { error: "MessageTooBig" } },
  });
  assert.deepEqual(keys, [await tokenKey(T2)]);
  assert.deepEqual(await tokensForKeys([T1, T2, T3], keys), [T2]);
  assert.deepEqual(await tokensForKeys([T1, T3], keys), []);   // the device is already gone
});

test("Expo calls: an HTTP error is thrown so Inngest retries; a malformed body is empty, not a crash", async () => {
  await assert.rejects(() => expoSend(reply(503, {}), [{ to: T1 }]), /HTTP 503/);
  await assert.rejects(() => expoReceipts(reply(500, {}), ["a"]), /HTTP 500/);
  assert.deepEqual(await expoSend(reply(200, { data: "nope" }), [{ to: T1 }]), []);
  assert.deepEqual(await expoReceipts(reply(200, {}), ["a"]), {});
  assert.deepEqual(await expoSend(reply(200, { data: [{ status: "ok", id: "x" }] }), [{ to: T1 }]), [{ status: "ok", id: "x" }]);
});

test("deleted-account files: only the person's own folder, never a path that climbs out", () => {
  const uid = "11111111-1111-1111-1111-111111111111";
  assert.deepEqual(
    ownFiles(uid, [`${uid}/a.jpg`, `${uid}/../22222222/b.jpg`, "22222222/c.jpg", 7, `${uid}/d.pdf`]),
    [`${uid}/a.jpg`, `${uid}/d.pdf`],
  );
  assert.deepEqual(ownFiles(uid, null), []);
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

// ---------------------------------------------------------- one run per push --

/**
 * A fake database and Expo that behave like push_job_load, push_tickets_record, push_receipts_due,
 * push_receipts_done and push_remove_tokens (migration 275): a device whose ticket is kept is not
 * loaded again. `broken` names calls that fail; `answer` is what Expo says per device.
 */
function pushWorld(tokens: string[], answer: (token: string) => unknown = (t) => ({ status: "ok", id: `tk-${t.slice(18, 19)}` })) {
  const world = {
    tokens: [...tokens],
    tickets: [] as { id: string; token: string; checked: boolean }[],
    sends: [] as string[][],
    receiptAsks: [] as string[][],
    broken: new Set<string>(),
    expoStatus: [] as number[], // one per coming Expo call; 200 when empty
    receipts: {} as Record<string, unknown>,
    reports: [] as string[],
  };
  const rpc: Rpc = async (name, args) => {
    if (world.broken.has(name)) return { data: null, error: { message: "database down" } };
    const a = (args ?? {}) as Record<string, never>;
    if (name === "push_job_load") {
      const left = world.tokens.filter((t) => !world.tickets.some((k) => k.token === t));
      return { data: left.map((to) => ({ to, title: "Ravi sent you a message", body: "typed text", data: { kind: "message" } })), error: null };
    }
    if (name === "push_tickets_record") {
      for (const t of a.p_tickets as unknown as { id: string; token: string }[]) world.tickets.push({ ...t, checked: false });
      return { data: 1, error: null };
    }
    if (name === "push_remove_tokens") {
      world.tokens = world.tokens.filter((t) => !(a.p_tokens as unknown as string[]).includes(t));
      return { data: 1, error: null };
    }
    if (name === "push_receipts_due") return { data: world.tickets.filter((t) => !t.checked).map((t) => t.id), error: null };
    if (name === "push_receipts_done") {
      const { p_checked, p_dead } = a as unknown as { p_checked: string[]; p_dead: string[] };
      for (const t of world.tickets) if (p_checked.includes(t.id)) t.checked = true;
      const dead = world.tickets.filter((t) => p_dead.includes(t.id)).map((t) => t.token);
      const before = world.tokens.length;
      world.tokens = world.tokens.filter((t) => !dead.includes(t));
      return { data: before - world.tokens.length, error: null };
    }
    return { data: null, error: { message: `unexpected ${name}` } };
  };
  const expo: Fetch = async (url, init) => {
    const status = world.expoStatus.shift() ?? 200;
    const body = JSON.parse(init.body);
    if (url.endsWith("/send")) {
      world.sends.push((body as PushMessage[]).map((m) => m.to));
      return { ok: status === 200, status, json: async () => ({ data: (body as PushMessage[]).map((m) => answer(m.to)) }) };
    }
    const ids = (body as { ids: string[] }).ids;
    world.receiptAsks.push(ids);
    return { ok: status === 200, status, json: async () => ({ data: Object.fromEntries(ids.filter((i) => i in world.receipts).map((i) => [i, world.receipts[i]])) }) };
  };
  const report = (_e: unknown, stage: string) => { world.reports.push(stage); };
  return { world, rpc, expo, send: () => sendPush(rpc, expo, "n1", report), read: () => readPushReceipts(rpc, expo) };
}

test("a push is sent once to every device, with the lock-screen wording, and its tickets are kept", async () => {
  const w = pushWorld([T1, T2]);
  let wire = "";
  const spy: Fetch = (url, init) => { wire = init.body; return w.expo(url, init); };
  const out = await sendPush(w.rpc, spy, "n1", () => assert.fail("nothing to report"));
  assert.deepEqual(out, { sent: 2, failed: 0, gone: 0 });
  assert.deepEqual(w.world.sends, [[T1, T2]]);
  assert.ok(wire.includes(PLAIN_PUSH.message.title) && !wire.includes("Ravi") && !wire.includes("typed text"));
  assert.deepEqual(w.world.tickets.map((t) => [t.id, t.token]), [["tk-a", T1], ["tk-b", T2]]);
  // What Inngest keeps of the run is counts: no token, title or body.
  assert.ok(Object.values(out).every((v) => typeof v === "number"));
});

test("a repeated run (Inngest lost the answer) does not send the push a second time", async () => {
  const w = pushWorld([T1, T2]);
  await w.send();
  assert.deepEqual(await w.send(), { sent: 0, failed: 0, gone: 0 });
  assert.equal(w.world.sends.length, 1);
});

test("no device, no notification: Expo is not called", async () => {
  const w = pushWorld([]);
  assert.deepEqual(await w.send(), { sent: 0, failed: 0, gone: 0 });
  assert.equal(w.world.sends.length, 0);
});

test("when Expo or the database cannot be reached the run throws, so the retry delivers it: nothing is lost", async () => {
  const w = pushWorld([T1]);
  w.world.broken.add("push_job_load");
  await assert.rejects(w.send(), /push_job_load/);
  assert.equal(w.world.sends.length, 0);
  w.world.broken.clear();
  w.world.expoStatus = [503];
  await assert.rejects(w.send(), /HTTP 503/);
  assert.equal(w.world.tickets.length, 0);
  assert.deepEqual(await w.send(), { sent: 1, failed: 0, gone: 0 });
});

test("partial failure: accepted, gone and refused devices are each handled, and the run does not throw", async () => {
  const w = pushWorld([T1, T2, T3], (t) =>
    t === T1 ? { status: "ok", id: "tk-a" } : { status: "error", details: { error: t === T2 ? "DeviceNotRegistered" : "MessageRateExceeded" } });
  assert.deepEqual(await w.send(), { sent: 1, failed: 1, gone: 1 });
  assert.deepEqual(w.world.tokens, [T1, T3]);
  assert.deepEqual(w.world.tickets.map((t) => t.token), [T1]);
  assert.deepEqual(w.world.reports, []);
});

test("once Expo has the message a database failure is reported, never thrown, so it is not sent again", async () => {
  const w = pushWorld([T1, T2], (t) => (t === T1 ? { status: "ok", id: "tk-a" } : { status: "error", details: { error: "DeviceNotRegistered" } }));
  w.world.broken.add("push_tickets_record").add("push_remove_tokens");
  assert.deepEqual(await w.send(), { sent: 1, failed: 0, gone: 1 });
  assert.deepEqual(w.world.reports, ["keep tickets", "remove dead tokens"]);
  assert.equal(w.world.sends.length, 1);
});

test("only the first hundred devices are in one send", async () => {
  const many = Array.from({ length: PUSH_MAX_MESSAGES + 5 }, (_, i) => `ExponentPushToken[${i}]`);
  const w = pushWorld(many, (t) => ({ status: "ok", id: t }));
  assert.equal((await w.send()).sent, PUSH_MAX_MESSAGES);
  assert.equal(w.world.sends[0].length, PUSH_MAX_MESSAGES);
});

test("receipts: one run reads every push at once and forgets only the devices that are gone", async () => {
  const w = pushWorld([T1, T2, T3]);
  await w.send();
  w.world.receipts = {
    "tk-a": { status: "ok" },
    "tk-b": { status: "error", details: { error: "DeviceNotRegistered" } },
    // tk-c: Expo has no answer yet
  };
  assert.deepEqual(await w.read(), { asked: 3, answered: 2, gone: 1 });
  assert.deepEqual(w.world.receiptAsks, [["tk-a", "tk-b", "tk-c"]]);
  assert.deepEqual(w.world.tokens, [T1, T3]);
  // Next hour only the unanswered one is asked about; an error that is not "gone" keeps the device.
  w.world.receipts = { "tk-c": { status: "error", details: { error: "MessageTooBig" } } };
  assert.deepEqual(await w.read(), { asked: 1, answered: 1, gone: 0 });
  assert.deepEqual(w.world.tokens, [T1, T3]);
  assert.deepEqual(await w.read(), { asked: 0, answered: 0, gone: 0 });
  assert.equal(w.world.receiptAsks.length, 2, "nothing due: Expo is not called");
});

test("receipts: tickets go to Expo a thousand at a time; a failed batch is retried without redoing the others", async () => {
  const w = pushWorld([T1]);
  const ids = Array.from({ length: RECEIPT_BATCH + 2 }, (_, i) => `r${i}`);
  w.world.tickets = ids.map((id) => ({ id, token: T1, checked: false }));
  w.world.receipts = Object.fromEntries(ids.map((id) => [id, { status: "ok" }]));
  w.world.expoStatus = [200, 500];
  await assert.rejects(w.read(), /HTTP 500/);
  assert.equal(w.world.tickets.filter((t) => t.checked).length, RECEIPT_BATCH);
  assert.deepEqual(await w.read(), { asked: 2, answered: 2, gone: 0 });
  assert.deepEqual(w.world.receiptAsks.map((a) => a.length), [RECEIPT_BATCH, 2, 2]);
});

test("receipts: if the database cannot record them the run throws and asks again", async () => {
  const w = pushWorld([T1]);
  await w.send();
  w.world.receipts = { "tk-a": { status: "ok" } };
  w.world.broken.add("push_receipts_done");
  await assert.rejects(w.read(), /push_receipts_done/);
  w.world.broken.clear();
  assert.deepEqual(await w.read(), { asked: 1, answered: 1, gone: 0 });
});

test("one push is one execution: push-send and push-receipts use no steps, and only push-send hears new pushes", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const body = (name: string) => src.slice(src.indexOf(`const ${name} = inngest.createFunction(`), src.indexOf("\n);", src.indexOf(`const ${name} = inngest.createFunction(`)));
  for (const name of ["pushSend", "pushReceipts", "taskAlertsPush"]) {
    assert.ok(body(name).length > 50, `${name} exists`);
    assert.doesNotMatch(body(name), /\bstep\b/, `${name} must use no step`);
  }
  assert.equal(src.match(/event: "taskdrop\/notification\.created" \}/g)?.length, 1);
  assert.ok(body("pushSend").includes('event: "taskdrop/notification.created" }'));
  // The retired function keeps its id and steps, so a run it had started is never sent twice.
  assert.ok(body("pushNotification").includes('id: "push-notification"'));
  assert.ok(body("pushNotification").includes('step.run("send"'));
  assert.ok(body("pushNotification").includes("notification.created.retired"));
  assert.match(src, /functions: \[[^\]]*pushSend, pushReceipts, pushNotification,/);
});

// ----------------------------------------------------------------- pictures --

import { MEDIA_PURGE_BATCH, purgeMediaBatch } from "./jobs.ts";

const IK = { publicKey: "public_t", privateKey: "private_t", urlEndpoint: "https://ik.imagekit.io/demo", env: "local" };

/** A fake database that lists `rows` for the purge and records what was marked, and a fake ImageKit. */
function purgeKit(
  rows: { id: string; provider_file_id: string | null; path: string }[],
  imagekit: (url: string, method: string) => number | { status: number; body: unknown },
) {
  const marked: string[][] = [];
  const asked: string[] = [];
  const rpc: Rpc = async (name, args) => {
    if (name === "media_purge_batch") return { data: rows, error: null };
    if (name === "media_mark_purged") {
      marked.push((args as { p_ids: string[] }).p_ids);
      return { data: (args as { p_ids: string[] }).p_ids.length, error: null };
    }
    return { data: null, error: { message: `unexpected ${name}` } };
  };
  const fetcher = async (url: string, init?: { method?: string }) => {
    const method = init?.method ?? "GET";
    asked.push(`${method} ${url.replace("https://api.imagekit.io/v1", "")}`);
    const r = imagekit(url, method);
    const status = typeof r === "number" ? r : r.status;
    return { ok: status >= 200 && status < 300, status, json: async () => (typeof r === "number" ? null : r.body) };
  };
  return { rpc, fetcher, marked, asked };
}

test("pictures: a deleted picture is removed from ImageKit by its file id and then marked purged", async () => {
  const kit = purgeKit([{ id: "m1", provider_file_id: "f1", path: "/local/u/x/m1.jpg" }], () => 204);
  const r = await purgeMediaBatch(kit.rpc, IK, kit.fetcher);
  assert.deepEqual(kit.asked, ["DELETE /files/f1"]);
  assert.deepEqual(kit.marked, [["m1"]]);
  assert.deepEqual(r, { purged: 1, more: false });
});

test("pictures: one that was never attached is found by its path; if ImageKit has nothing it counts as gone", async () => {
  const rows = [
    { id: "m1", provider_file_id: null, path: "/local/u/x/m1.jpg" },
    { id: "m2", provider_file_id: null, path: "/local/u/x/m2.jpg" },
  ];
  const kit = purgeKit(rows, (url, method) => {
    if (method === "DELETE") return 204;
    return { status: 200, body: url.includes("m1.jpg") ? [{ fileId: "found", filePath: "/local/u/x/m1.jpg" }] : [] };
  });
  const r = await purgeMediaBatch(kit.rpc, IK, kit.fetcher);
  assert.ok(kit.asked.some((a) => a === "DELETE /files/found"));
  assert.equal(kit.asked.filter((a) => a.startsWith("DELETE")).length, 1, "nothing to delete for m2");
  assert.deepEqual(kit.marked, [["m1", "m2"]]);
  assert.equal(r.purged, 2);
});

test("pictures: a failure is retried later, and the pictures that did go are still recorded", async () => {
  const rows = [
    { id: "ok", provider_file_id: "f1", path: "/p1" },
    { id: "bad", provider_file_id: "f2", path: "/p2" },
  ];
  const kit = purgeKit(rows, (url) => (url.endsWith("/files/f2") ? 500 : 204));
  await assert.rejects(purgeMediaBatch(kit.rpc, IK, kit.fetcher), /1 of 2 pictures could not be removed/);
  assert.deepEqual(kit.marked, [["ok"]]);
});

test("pictures: a full batch says there may be more; an empty one does nothing", async () => {
  const many = Array.from({ length: MEDIA_PURGE_BATCH }, (_, i) => ({ id: `m${i}`, provider_file_id: `f${i}`, path: `/p${i}` }));
  const full = purgeKit(many, () => 204);
  assert.equal((await purgeMediaBatch(full.rpc, IK, full.fetcher)).more, true);
  const none = purgeKit([], () => 204);
  assert.deepEqual(await purgeMediaBatch(none.rpc, IK, none.fetcher), { purged: 0, more: false });
  assert.deepEqual(none.marked, []);
});

// ------------------------------------------------- stray ImageKit files --

import { ORPHAN_MAX_DELETES, ORPHAN_PAGE, runStraySweep, sweepStrayImageKitFiles, type KnownFiles } from "./jobs.ts";

const NOW = new Date("2026-11-05T12:00:00.000Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
type IkFile = { fileId: string; filePath: string; createdAt: string };
const ikFile = (n: number, ageDays: number, folder = "local"): IkFile => ({ fileId: `f${n}`, filePath: `/${folder}/u/x/${n}.jpg`, createdAt: daysAgo(ageDays) });

/** A fake ImageKit holding `files` (oldest first), recording every request. */
function strayKit(files: IkFile[], deleteStatus = 204) {
  const asked: string[] = [];
  const fetcher = async (url: string, init?: { method?: string }) => {
    const method = init?.method ?? "GET";
    asked.push(`${method} ${url.replace("https://api.imagekit.io/v1", "")}`);
    if (method === "DELETE") return { ok: deleteStatus < 300, status: deleteStatus, json: async () => null };
    const q = new URL(url).searchParams;
    const skip = Number(q.get("skip"));
    const limit = Number(q.get("limit"));
    return { ok: true, status: 200, json: async () => files.slice(skip, skip + limit) };
  };
  const deletes = () => asked.filter((a) => a.startsWith("DELETE")).map((a) => a.replace("DELETE /files/", ""));
  return { fetcher, asked, deletes };
}
const knowing = (paths: string[] = [], fileIds: string[] = []): KnownFiles => async () => ({ paths: new Set(paths), fileIds: new Set(fileIds) });

test("stray files: an old file with no media row is removed; one with a row (by path or by id), a young one and another folder are not", async () => {
  const files = [
    ikFile(1, 10), // stray
    ikFile(2, 10), // known by path
    ikFile(3, 10), // known by file id
    ikFile(4, 10, "prod"), // another deployment's folder
    ikFile(5, 1), // too young
    { fileId: "f6", filePath: "/local/u/x/6.jpg", createdAt: "not a date" }, // age unknown
  ];
  const kit = strayKit(files);
  const r = await sweepStrayImageKitFiles(IK, kit.fetcher, knowing([files[1].filePath], ["f3"]), { now: NOW });
  assert.deepEqual(kit.deletes(), ["f1"]);
  assert.deepEqual(r, { scanned: 6, strays: 1, deleted: 1, failed: 0, dryRun: false });
});

test("stray files: exactly two days old counts as old, a minute younger does not", async () => {
  const edge: IkFile = { fileId: "e1", filePath: "/local/u/x/e1.jpg", createdAt: daysAgo(2) };
  const young: IkFile = { fileId: "e2", filePath: "/local/u/x/e2.jpg", createdAt: new Date(NOW.getTime() - 2 * 86_400_000 + 60_000).toISOString() };
  const kit = strayKit([edge, young]);
  await sweepStrayImageKitFiles(IK, kit.fetcher, knowing(), { now: NOW });
  assert.deepEqual(kit.deletes(), ["e1"]);
});

test("stray files: a dry run counts the strays and deletes nothing", async () => {
  const kit = strayKit([ikFile(1, 10), ikFile(2, 10)]);
  const r = await sweepStrayImageKitFiles(IK, kit.fetcher, knowing(), { now: NOW, dryRun: true });
  assert.deepEqual(r, { scanned: 2, strays: 2, deleted: 0, failed: 0, dryRun: true });
  assert.equal(kit.deletes().length, 0);
});

test("stray files: at most 200 are removed in one run, whatever is asked", async () => {
  assert.equal(ORPHAN_MAX_DELETES, 200);
  const files = Array.from({ length: 450 }, (_, i) => ikFile(i, 10));
  const kit = strayKit(files);
  const r = await sweepStrayImageKitFiles(IK, kit.fetcher, knowing(), { now: NOW, maxDeletes: 5000 });
  assert.equal(kit.deletes().length, 200);
  assert.equal(r.deleted, 200);
  assert.equal(r.strays, 200);
  // The cap is a ceiling the caller can only lower.
  const small = strayKit(files);
  await sweepStrayImageKitFiles(IK, small.fetcher, knowing(), { now: NOW, maxDeletes: 7 });
  assert.equal(small.deletes().length, 7);
});

test("stray files: pages are read until a short page or a page that ends in a too-young file", async () => {
  const many = Array.from({ length: ORPHAN_PAGE + 10 }, (_, i) => ikFile(i, 10));
  const kit = strayKit(many);
  const r = await sweepStrayImageKitFiles(IK, kit.fetcher, knowing(many.map((f) => f.filePath)), { now: NOW });
  assert.equal(r.scanned, ORPHAN_PAGE + 10);
  assert.equal(kit.asked.filter((a) => a.startsWith("GET")).length, 2);
  assert.equal(kit.deletes().length, 0);
  // A first page whose last file is too young ends the scan after one request.
  const young = strayKit([ikFile(1, 10), ...Array.from({ length: ORPHAN_PAGE - 1 }, (_, i) => ikFile(i + 2, 0.5))]);
  await sweepStrayImageKitFiles(IK, young.fetcher, knowing(), { now: NOW });
  assert.equal(young.asked.filter((a) => a.startsWith("GET")).length, 1);
});

test("stray files: if the database cannot be asked, or a listing fails, nothing is removed", async () => {
  const kit = strayKit([ikFile(1, 10)]);
  const cannot: KnownFiles = async () => { throw new Error("media lookup: down"); };
  await assert.rejects(sweepStrayImageKitFiles(IK, kit.fetcher, cannot, { now: NOW }), /media lookup/);
  assert.equal(kit.deletes().length, 0);
  const broken = async () => ({ ok: false, status: 500, json: async () => null });
  await assert.rejects(sweepStrayImageKitFiles(IK, broken, knowing(), { now: NOW }), /HTTP 500/);
});

test("stray files: a failed delete is reported so Inngest retries, after the others were tried", async () => {
  const kit = strayKit([ikFile(1, 10), ikFile(2, 10)], 500);
  await assert.rejects(sweepStrayImageKitFiles(IK, kit.fetcher, knowing(), { now: NOW }), /2 of 2 could not be removed/);
  assert.equal(kit.deletes().length, 2);
});

test("stray files: without ImageKit's keys the job does nothing at all", async () => {
  let touched = 0;
  const spy = async () => { touched++; return { ok: true, status: 200, json: async () => [] }; };
  const known: KnownFiles = async () => { touched++; return { paths: new Set(), fileIds: new Set() }; };
  assert.deepEqual(await runStraySweep(null, spy, known, { now: NOW }), { skipped: "ImageKit is not configured" });
  assert.equal(touched, 0);
});

test("stray files: the result carries counts only, never a path or a file name", async () => {
  const kit = strayKit([ikFile(1, 10)]);
  const r = await sweepStrayImageKitFiles(IK, kit.fetcher, knowing(), { now: NOW });
  assert.ok(Object.values(r).every((v) => typeof v === "number" || typeof v === "boolean"));
});

// ------------------------------------------------- plain lock-screen pushes (H42) --

/** What the database writes for each sensitive kind (staging wording), with the private facts in it. */
const SENSITIVE: Record<string, { title: string; body: string; secrets: string[] }> = {
  message: { title: "Ravi sent you a message", body: "Call me on 9876543210 at 12 Cross Road", secrets: ["Ravi", "9876543210", "Cross Road"] },
  question: { title: 'Ravi asked about "Fix the flat"', body: "Is the lift working at Block C?", secrets: ["Ravi", "Fix the flat", "lift", "Block C"] },
  payout_paid: { title: "Money sent to your account", body: "Your withdrawal of 100.00 rupees has been sent.", secrets: ["100", "rupees", "withdrawal"] },
  payout_failed: { title: "Withdrawal could not be sent", body: "UPI id asha@okbank not found. The money is back in your wallet.", secrets: ["asha@okbank", "UPI", "money", "wallet"] },
  wallet: { title: "₹500 added to your wallet", body: "Open your wallet to see why.", secrets: ["500", "₹"] },
  wallet_refund: { title: "₹98 is back in your wallet", body: '"Fix the tap" was cancelled. ₹5 went to the worker.', secrets: ["98", "₹", "Fix the tap", "worker"] },
  cancel_fine: { title: "Asha cancelled after you started", body: 'You were paid ₹5 for your time on "Fix the tap".', secrets: ["Asha", "₹", "Fix the tap"] },
  money_refunded: { title: "Your money is coming back", body: "Asha cancelled \"Fix the tap\". Rupees on the way.", secrets: ["Asha","Fix the tap","Rupees"] },
  money_released: { title: "Your money is on its way", body: "Asha approved Fix the tap.", secrets: ["Asha","Fix the tap"] },
  refund_sent: { title: "Refund sent", body: "Your refund for Fix the tap has been sent.", secrets: ["refund","Fix the tap"] },
  task_funded: { title: "Paid and held: you can start", body: "Asha paid for Fix the tap.", secrets: ["Asha","Fix the tap"] },
  payment_held: { title: "Your payment is held", body: "Fix the tap is funded; money is safe.", secrets: ["Fix the tap","funded"] },
  hire_expired: { title: "Hire expired", body: "You did not pay for Fix the tap in time.", secrets: ["Fix the tap"] },
  support: { title: "Support replied", body: "Your refund of 450 is approved, ref ABC123", secrets: ["refund", "450", "ABC123"] },
  security: { title: "Wrong password entered on your account", body: "Password sign-in is paused for 15 minutes.", secrets: ["password", "Password", "15 minutes"] },
  admin_warning: { title: "A warning from TaskDrop", body: "You posted a phone number in a task. Please follow the rules.", secrets: ["phone number", "warning", "rules"] },
};

const pushOf = (kind: string, title: string, body: string): PushMessage => ({
  to: T1, title, body, sound: "default", priority: "high", channelId: "default",
  data: { notificationId: "n1", kind, taskId: "t1" },
});

test("every sensitive kind gets a plain line with none of its private facts, and every listed kind is covered", () => {
  assert.deepEqual(Object.keys(SENSITIVE).sort(), Object.keys(PLAIN_PUSH).sort());
  for (const [kind, s] of Object.entries(SENSITIVE)) {
    const out = lockScreenSafe(pushOf(kind, s.title, s.body));
    assert.equal(out.title, PLAIN_PUSH[kind].title, kind);
    assert.equal(out.body, PLAIN_PUSH[kind].body, kind);
    const shown = `${out.title} ${out.body}`;
    for (const secret of s.secrets) assert.ok(!shown.includes(secret), `${kind} still shows "${secret}"`);
    assert.ok(!/\d/.test(shown), `${kind} shows a digit`);
    assert.ok(!/[₹@"]/.test(shown), `${kind} shows a rupee sign, @ or quote`);
  }
});

test("a plain push keeps the deep link data and delivery settings, and the in-app text is not touched", () => {
  const input = pushOf("message", "Ravi sent you a message", "See you at 5");
  const frozen = structuredClone(input);
  const out = lockScreenSafe(input);
  assert.deepEqual(out.data, frozen.data);
  assert.equal(out.to, T1);
  assert.equal(out.sound, "default");
  assert.equal(out.priority, "high");
  assert.equal(out.channelId, "default");
  // The input (what the database wrote, and what the notifications list shows) is unchanged.
  assert.deepEqual(input, frozen);
  assert.notEqual(out, input);
});

test("the database's direct push road (latest private.push_plain_line) uses the very same plain lines", () => {
  // The newest migration that defines it (155, then 290 for the Plan B money kinds).
  const dir = new URL("../../migrations/", import.meta.url);
  const file = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .filter((f) => readFileSync(new URL(f, dir), "utf8").includes("function private.push_plain_line"))
    .pop();
  assert.ok(file, "a migration defines private.push_plain_line");
  const sql = readFileSync(new URL(file, dir), "utf8");
  const rows = [...sql.matchAll(/when '([a-z_]+)'\s+then array\['([^']+)', '([^']+)'\]/g)];
  assert.deepEqual(rows.map((r) => r[1]).sort(), Object.keys(PLAIN_PUSH).sort());
  for (const [, kind, title, body] of rows) {
    assert.deepEqual({ title, body }, PLAIN_PUSH[kind], kind);
  }
});

test("other kinds (offers, task progress) keep the database wording", () => {
  for (const kind of ["quote", "picked", "funded", "started", "submitted", "released", "cancelled", "dispute", "review_reminder", "due_reminder", "announcement", "feedback", "staff_alert", "bid", "locked", "review"]) {
    const m = pushOf(kind, "Ravi offered ₹100", 'To do "Fix the tap".');
    assert.equal(lockScreenSafe(m), m, kind);
  }
  // No kind, or odd data, is left alone and never throws.
  const bare = { to: T1, title: "Hi", body: "There" };
  assert.equal(lockScreenSafe(bare), bare);
  const odd = { to: T1, title: "Hi", body: "There", data: { kind: 7 } };
  assert.equal(lockScreenSafe(odd), odd);
  const proto = pushOf("constructor", "Hi", "There");
  assert.equal(lockScreenSafe(proto), proto);
});

test("a job.failed event becomes a Sentry message with ids and codes only", () => {
  assert.deepEqual(jobFailure({ job: "overdue-tasks", sqlstate: "57014", run_id: 42, money: false }), {
    job: "overdue-tasks", sqlstate: "57014", runId: "42", money: false, message: "pg_cron job overdue-tasks failed (57014)",
  });
  assert.equal(jobFailure({ job: "settle-cleared-often", sqlstate: "STALE", run_id: null, money: true })?.money, true);
  assert.equal(jobFailure({ job: "job-watchdog", sqlstate: "STALE" })?.message, "pg_cron job job-watchdog stopped (no run in time)");
  assert.equal(jobFailure({ job: "housekeeping", sqlstate: "CRON" })?.message, "pg_cron job housekeeping failed inside pg_cron");
  // Malformed or foreign events are not reported, and nothing but the known fields is read.
  assert.equal(jobFailure({ job: "Robert'); drop table", sqlstate: "P0001" }), null);
  assert.equal(jobFailure({ job: "housekeeping", sqlstate: "anything at all" }), null);
  assert.equal(jobFailure(undefined), null);
  assert.equal(jobFailure({ job: "housekeeping", sqlstate: "P0001", money: "yes" })?.money, false);
});

test("cron_health is reported only when it says so, and money makes it fatal", () => {
  assert.equal(cronHealthReport(null), null);
  assert.equal(cronHealthReport({ stopped: [], money: false, report: true }), null);
  assert.equal(cronHealthReport({ stopped: [{ job: "overdue-tasks", money: false }], money: false, report: false }), null);
  assert.deepEqual(cronHealthReport({ stopped: [{ job: "overdue-tasks", money: false }, { job: "job-watchdog", money: false }], money: false, report: true }), {
    message: "pg_cron jobs stopped: overdue-tasks, job-watchdog", money: false, jobs: ["overdue-tasks", "job-watchdog"],
  });
  assert.equal(cronHealthReport({ stopped: [{ job: "auto-complete-due", money: true }], money: true, report: true })?.money, true);
});

// ------------------------------------------------- task alerts: one run per batch (migration 322) --
import { sendPushBatch } from "./jobs.ts";

/** A fake database where each notification goes to its own phone, and a kept ticket is not loaded again. */
function batchWorld() {
  const kept = new Set<string>();
  const sends: string[][] = [];
  const broken = new Set<string>();
  const rpc: Rpc = async (name, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (name === "push_job_load") {
      const id = String(a.p_notification);
      if (broken.has(id)) return { data: null, error: { message: "database down" } };
      return { data: kept.has(id) ? [] : [{ to: `ExponentPushToken[${id}]`, title: "New task near you", body: '"Fix a tap" in Indiranagar, 2 km away.', data: { kind: "task_alert", notificationId: id } }], error: null };
    }
    if (name === "push_tickets_record") { kept.add(String(a.p_notification)); return { data: 1, error: null }; }
    return { data: null, error: { message: `unexpected ${name}` } };
  };
  const expo: Fetch = async (_url, init) => {
    const body = JSON.parse(init.body) as PushMessage[];
    sends.push(body.map((m) => m.to));
    return { ok: true, status: 200, json: async () => ({ data: body.map((_, i) => ({ status: "ok", id: `t${sends.length}-${i}` })) }) };
  };
  return { rpc, expo, sends, broken };
}

test("task alerts: one run sends every notification of the batch, and a repeated run sends none again", async () => {
  const w = batchWorld();
  const reports: string[] = [];
  const out = await sendPushBatch(w.rpc, w.expo, ["n1", "n2", "n3"], (_e, s) => { reports.push(s); });
  assert.deepEqual(out, { sent: 3, failed: 0, gone: 0, errors: 0 });
  assert.equal(w.sends.length, 3);
  const again = await sendPushBatch(w.rpc, w.expo, ["n1", "n2", "n3"], (_e, s) => { reports.push(s); });
  assert.equal(again.sent, 0);
  assert.equal(w.sends.length, 3);
  assert.deepEqual(reports, []);
});

test("task alerts: one broken notification is reported and the rest still go; all broken throws for a retry", async () => {
  const w = batchWorld();
  const reports: string[] = [];
  w.broken.add("n2");
  const out = await sendPushBatch(w.rpc, w.expo, ["n1", "n2", "n3"], (_e, s) => { reports.push(s); });
  assert.deepEqual(out, { sent: 2, failed: 0, gone: 0, errors: 1 });
  assert.deepEqual(reports, ["task alert batch"]);
  const w2 = batchWorld();
  w2.broken.add("n9");
  await assert.rejects(sendPushBatch(w2.rpc, w2.expo, ["n9"], () => {}), /push_job_load/);
});
