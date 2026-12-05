import { appendFileSync, writeFileSync } from "node:fs";
import { test, expect, type APIRequestContext, type Browser } from "@playwright/test";
import { ANON_KEY, ASHA, MEERA, RAVI, SUPABASE_URL, accessToken, apiAs, must } from "./helpers";
import { closedLine, posterActions, posterListTab, posterPill, statusBadge } from "../apps/mobile/src/lib/myTasksBoard";

/**
 * Task 1.31 row F: every task move from posted to done, on both sides, on STAGING with fake money (Plan B, simulated
 * provider). Asha posts, Ravi and Meera offer. Each test makes its own "[flow-131]" task and, after each move, reads
 * what the poster and the worker are shown (status, list tab, pill, buttons, hold, notifications) through the same
 * api calls the screens make, and checks it with the same word rules the cards use (lib/myTasksBoard).
 *
 * The title prefix is not "[e2e": other suites tidy those away while they run. Every task is closed at the end.
 * Skips itself unless staging runs Plan B.
 */

type Call = ReturnType<typeof apiAs>;
type Task = {
  id: string;
  title: string;
  status: string;
  funded_at: string | null;
  funded_minor?: number | null;
  due_at: string | null;
  due_lapsed_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  auto_complete_at: string | null;
  wallet_refunded_at: string | null;
  poster_closed_at?: string | null;
  benchmark_minor: number;
  locked_minor: number | null;
  flag: string;
  loc_lat: number | null;
};
type Hold = { status: string; charged_minor: number; offer_minor: number; release_minor: number | null; refund_minor: number | null } | null;
type Note = { kind: string; title: string; body: string | null; task_id: string | null };
type Assignment = { task_id: string; status: string; escrow_minor: number; tasks: Task | null };
type Bid = { id: string; task_id: string; price_minor: number; is_locked: boolean; tasks: Task | null };

const PRICE = 10_000; // ₹100
const PREFIX = "[flow-131]";

let request: APIRequestContext;
let browserRef: Browser;
let poster: Call;
let ravi: Call;
let meera: Call;
const tokens: Record<string, string> = {};
const made: string[] = [];
const log: Record<string, unknown>[] = [];

async function tokenOf(who: typeof ASHA): Promise<string> {
  const context = await browserRef.newContext({ storageState: who.state });
  const page = await context.newPage();
  await page.goto("/");
  const tk = await accessToken(page);
  await context.close();
  return tk;
}

async function money(tk: string, body: Record<string, unknown>) {
  const res = await request.post(`${SUPABASE_URL}/functions/v1/money`, {
    headers: { Authorization: `Bearer ${tk}`, apikey: ANON_KEY, "x-taskdrop-platform": "web", "x-taskdrop-app-version": "1.0.0" },
    data: body,
  });
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

async function post(title: string, extra: Record<string, unknown> = {}): Promise<string> {
  const t = must(
    await poster<{ id: string }>("createTask", {
      pillar: "services",
      title: `${PREFIX} ${title}`,
      description: "Task 1.31 flow test on staging. Fake money, safe to ignore.",
      benchmarkMinor: PRICE,
      timeLimitMinutes: 60,
      kind: "request",
      assignmentMode: "bids",
      ...extra,
    }),
    "createTask",
  );
  made.push(t.id);
  return t.id;
}

const offer = async (who: Call, taskId: string, price = PRICE) =>
  must(await who<{ id: string }>("placeBid", { taskId, priceMinor: price, timeLimitMinutes: 60, message: "I can do this today." }), "placeBid").id;

async function payHold(taskId: string) {
  const out = await money(tokens.poster, { action: "checkout", taskId, returnUrl: `${SUPABASE_URL}/` });
  expect(out.error, `checkout: ${String(out.error)}`).toBeUndefined();
  const synced = await money(tokens.poster, { action: "sync", taskId, simulate: true });
  expect(synced.status, `sync: ${JSON.stringify(synced)}`).toBe("held");
}

async function hire(taskId: string, bidId: string) {
  must(await poster("lockBid", { bidId }), "lockBid");
  await payHold(taskId);
}

async function settle(taskId: string) {
  await money(tokens.poster, { action: "settle", taskId });
  await money(tokens.ravi, { action: "settle", taskId });
}

/** What the poster is shown for this task: the row, its list tab, pill, buttons, closed money line, hold, notes. */
async function posterSide(taskId: string) {
  const detail = must(await poster<{ task: Task }>("getTaskDetail", { taskId }), "getTaskDetail");
  const t = detail.task;
  const active = must(await poster<Task[]>("listMyTasks", { part: "active" }), "listMyTasks active");
  const past = must(await poster<Task[]>("listMyTasks", { part: "past" }), "listMyTasks past");
  const counts = must(await poster<Record<string, number>>("countBidsByTask", { taskIds: [taskId] }), "countBidsByTask");
  const offers = counts[taskId] ?? 0;
  const hold = must(await poster<Hold>("getTaskHold", { taskId }), "getTaskHold");
  const notes = must(await poster<Note[]>("listNotifications", { limit: 100 }), "listNotifications").filter((n) => n.task_id === taskId);
  const now = Date.now();
  return {
    status: t.status,
    funded: !!t.funded_at,
    inList: active.some((x) => x.id === taskId) ? "active" : past.some((x) => x.id === taskId) ? "past" : "none",
    tab: ["Open", "In progress", "Completed", "Closed"][posterListTab(t)],
    pill: posterPill(t, offers, now).label,
    badge: statusBadge(t).label,
    buttons: posterActions(t, { offers, now, canNotify: false, canNewDate: true, canTopUp: true }).map((a) => a.label),
    closed: ["CANCELLED"].includes(t.status) ? closedLine(t, { money: (m) => `₹${m / 100}`, fineMinor: Math.round((t.funded_minor ?? 0) * 0.05), finePct: 5 }) : null,
    hold: hold ? `${hold.status} charged ${hold.charged_minor} release ${hold.release_minor} refund ${hold.refund_minor}` : null,
    notes: notes.map((n) => `${n.kind}: ${n.title}`),
    task: t,
  };
}

/** What a worker is shown: their hire (if any), their offer (if any), the hold as they see it, their notes. */
async function workerSide(who: Call, taskId: string) {
  const jobs = must(await who<Assignment[]>("listMyAssignments", {}), "listMyAssignments").filter((a) => a.task_id === taskId);
  const bids = must(await who<Bid[]>("listMyBids", {}), "listMyBids").filter((b) => b.task_id === taskId);
  const hold = must(await who<Hold>("getTaskHold", { taskId }), "getTaskHold");
  const notes = must(await who<Note[]>("listNotifications", { limit: 100 }), "listNotifications").filter((n) => n.task_id === taskId);
  const detail = await who<{ task: Task } | null>("getTaskDetail", { taskId });
  return {
    hire: jobs[0] ? `${jobs[0].status} (task ${jobs[0].tasks?.status}, funded ${!!jobs[0].tasks?.funded_at})` : null,
    hireStatus: jobs[0]?.status ?? null,
    bid: bids[0] ? `locked ${bids[0].is_locked} price ${bids[0].price_minor} (task ${bids[0].tasks?.status})` : null,
    taskSeen: detail.ok ? detail.data?.task?.status ?? "hidden" : `error ${detail.error.code}`,
    hold: hold ? `${hold.status} release ${hold.release_minor} refund ${hold.refund_minor}` : null,
    notes: notes.map((n) => `${n.kind}: ${n.title}`),
  };
}

async function record(move: string, taskId: string, worker: Call = ravi) {
  const p = await posterSide(taskId);
  const w = await workerSide(worker, taskId);
  const { task: _t, ...shown } = p;
  log.push({ move, taskId, poster: shown, worker: w });
  return { p, w };
}



// Staging answers slowly while other suites run: each move is several api calls.
test.setTimeout(300_000);

test.beforeAll(async ({ browser, playwright }) => {
  // About 20 tasks and a few hundred calls: run by hand (FLOW131=1), not on every push, so CI does not add to
  // staging's load (the 5 Dec overload).
  test.skip(!!process.env.CI && !process.env.FLOW131, "run by hand: FLOW131=1 npx playwright test e2e/flows131.spec.ts");
  test.setTimeout(180_000);
  browserRef = browser;
  request = await playwright.request.newContext();
  tokens.poster = await tokenOf(ASHA);
  tokens.ravi = await tokenOf(RAVI);
  tokens.meera = await tokenOf(MEERA);
  poster = apiAs(request, tokens.poster);
  ravi = apiAs(request, tokens.ravi);
  meera = apiAs(request, tokens.meera);
  const mode = must(await poster<{ flow: string }>("getMoneyMode"), "getMoneyMode");
  test.skip(mode.flow !== "plan_b", "staging is not on Plan B");
});

test.afterAll(async () => {
  test.setTimeout(600_000);
  appendFileSync(process.env.FLOW131_LOG || "e2e/.auth/flows131.jsonl", log.map((l) => JSON.stringify(l)).join("\n") + "\n");
  if (process.env.FLOW131_KEEP) return;
  for (const id of made) {
    const t = await poster<{ task: Task }>("getTaskDetail", { taskId: id });
    const s = t.ok ? t.data.task.status : "";
    if (["OPEN", "LOCKED", "TASK_STARTED", "OVERDUE"].includes(s)) await poster("cancelTask", { taskId: id, reason: "Flow test cleanup." });
    else if (s === "WORK_DONE") await poster("confirmRelease", { taskId: id });
    await settle(id);
  }
});

test("1. post: normal, Emergency, no fixed date + remote, then edit date and top up", async () => {
  const due = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const normal = await post("Normal post", { dueAt: due, locLabel: "Kondapur", locLat: 17.46, locLng: 78.35 });
  let { p, w } = await record("post normal", normal);
  expect.soft(p.tab, "normal post sits in Open").toBe("Open");
  expect.soft(p.pill).toBe("Waiting for offers");
  expect.soft(w.taskSeen, "a worker can open the post").toBe("OPEN");

  const emergency = await post("Emergency post", { flag: "emergency", locLabel: "Kondapur", locLat: 17.46, locLng: 78.35 });
  ({ p } = await record("post Emergency", emergency));
  expect.soft(p.task.flag).toBe("emergency");
  const urgent = must(await ravi<{ id: string }[]>("urgentTasks", { limit: 50 }), "urgentTasks");
  log.push({ move: "Emergency in worker urgent list", seen: urgent.some((t) => t.id === emergency) });

  const remote = await post("Remote no date post", {});
  ({ p } = await record("post remote, no fixed date", remote));
  expect.soft(p.task.due_at).toBeNull();
  const remoteList = must(await ravi<{ id: string }[]>("remoteTasks", {}), "remoteTasks");
  log.push({ move: "remote in worker remote list", seen: remoteList.some((t) => t.id === remote) });

  // Edit: a new date, then a top-up of 10%.
  const newDue = new Date(Date.now() + 5 * 86_400_000).toISOString();
  must(await poster("setTaskDue", { taskId: normal, dueAt: newDue }), "setTaskDue");
  const raised = must(await poster<{ benchmark_minor: number }>("raiseTopUp", { taskId: normal, topUpPct: 10 }), "raiseTopUp");
  ({ p } = await record("edit date + top up 10%", normal));
  expect.soft(raised?.benchmark_minor, "top-up raises the price").toBeGreaterThan(PRICE);
  expect.soft(Date.parse(p.task.due_at ?? "")).toBe(Date.parse(newDue));
});

test("2. poster cancels before any offer", async () => {
  const id = await post("Cancel before offers");
  must(await poster("cancelTask", { taskId: id, reason: "Flow test: changed my mind." }), "cancelTask");
  const { p } = await record("cancel before any offer", id);
  expect.soft(p.tab).toBe("Closed");
  expect.soft(p.buttons).toEqual(["Post again"]);
  expect.soft(p.closed).toContain("₹0 charged");
});

test("3. offers: at the asked price, a counteroffer, an edit; poster cancels with offers waiting", async () => {
  const id = await post("Cancel with offers waiting");
  await offer(ravi, id);
  const meeraBid = await offer(meera, id, PRICE + 2_000);
  let { p } = await record("two offers (asked price + counteroffer)", id);
  expect.soft(p.pill).toBe("2 offers in");
  expect.soft(p.notes.length, "the poster hears about offers").toBeGreaterThan(0);
  must(await meera("updateBid", { bidId: meeraBid, priceMinor: PRICE + 1_000, timeLimitMinutes: 90, message: "Lower price." }), "updateBid");
  ({ p } = await record("worker edits offer", id, meera));
  must(await poster("cancelTask", { taskId: id, reason: "Flow test: not needed now." }), "cancelTask");
  const after = await record("cancel with offers waiting", id);
  const m = await workerSide(meera, id);
  log.push({ move: "cancel with offers waiting (Meera)", worker: m });
  expect.soft(after.p.tab).toBe("Closed");
  expect.soft(after.w.notes.some((n) => /clos|cancel/i.test(n)), "Ravi is told the task closed").toBe(true);
});

test("4. pick one of several offers, pay, start, proof, changes, approve, reviews both ways", async () => {
  const id = await post("Happy path");
  const raviBid = await offer(ravi, id);
  await offer(meera, id, PRICE + 500);
  must(await poster("lockBid", { bidId: raviBid }), "lockBid");
  let { p, w } = await record("hire Ravi (not paid yet)", id);
  expect.soft(p.pill).toBe("Waiting for payment");
  expect.soft(p.buttons).toEqual(["Pay to start"]);
  const m = await workerSide(meera, id);
  log.push({ move: "hire Ravi: Meera's side", worker: m });

  await payHold(id);
  ({ p, w } = await record("pay (held)", id));
  expect.soft(p.funded, "the task reads paid").toBe(true);
  expect.soft(p.pill).toBe("Worker to start");
  expect.soft(w.hire).toContain("funded true");

  must(await ravi("startTask", { taskId: id }), "startTask");
  ({ p, w } = await record("worker starts", id));
  expect.soft(p.pill).toBe("In progress");

  must(await ravi("submitProof", { taskId: id, summary: "Finished the work, photos attached.", files: [] }), "submitProof");
  must(await ravi("markWorkDone", { taskId: id }), "markWorkDone");
  ({ p, w } = await record("worker sends proof", id));
  expect.soft(p.pill).toBe("Review work");
  expect.soft(p.task.auto_complete_at, "auto-approve time set").not.toBeNull();

  must(await poster("requestRevision", { taskId: id, note: "Please redo the corner." }), "requestRevision");
  ({ p, w } = await record("poster asks for changes", id));
  expect.soft(p.status).toBe("REVISION_REQUESTED");
  expect.soft(w.notes.some((n) => /change/i.test(n)), "Ravi is told about the changes").toBe(true);

  must(await ravi("submitProof", { taskId: id, summary: "Redid the corner as asked.", files: [] }), "submitProof 2");
  must(await ravi("markWorkDone", { taskId: id }), "markWorkDone 2");
  ({ p, w } = await record("worker sends again", id));
  expect.soft(p.status).toBe("WORK_DONE");

  must(await poster("confirmRelease", { taskId: id }), "confirmRelease");
  await settle(id);
  ({ p, w } = await record("poster approves (released)", id));
  expect.soft(p.tab).toBe("Completed");
  expect.soft(p.hold ?? "").toContain("released");
  expect.soft(w.hold ?? "").toContain("released");

  const r1 = await poster("submitReview", { taskId: id, rating: 5, comment: "Great work, on time." });
  const r2 = await ravi("submitReview", { taskId: id, rating: 5, comment: "Clear task, quick approval." });
  log.push({ move: "reviews both ways", poster: r1.ok ? "ok" : r1.error, worker: r2.ok ? "ok" : r2.error });
  expect.soft(r1.ok, "poster can review").toBe(true);
  expect.soft(r2.ok, "worker can review").toBe(true);
});

test("5. cancel after hiring and paying, before work starts: full refund", async () => {
  const id = await post("Cancel after pay");
  await hire(id, await offer(ravi, id));
  must(await poster("cancelTask", { taskId: id, reason: "Flow test: plans changed." }), "cancelTask");
  await settle(id);
  const { p, w } = await record("cancel after pay, before start", id);
  expect.soft(p.tab).toBe("Closed");
  expect.soft(p.hold ?? "").toContain("refunded");
  expect.soft(p.closed ?? "", "closed money line says refunded").toMatch(/refunded to you/);
  expect.soft(w.notes.some((n) => /cancel/i.test(n)), "Ravi is told").toBe(true);
});

test("6. cancel after work started: 5% to the worker", async () => {
  const id = await post("Cancel after start");
  await hire(id, await offer(ravi, id));
  must(await ravi("startTask", { taskId: id }), "startTask");
  must(await poster("cancelTask", { taskId: id, reason: "Flow test: no longer needed." }), "cancelTask");
  await settle(id);
  const { p, w } = await record("cancel after start", id);
  expect.soft(p.closed ?? "").toMatch(/less the 5% fine/);
  expect.soft(w.hold ?? "").toMatch(/release 500/);
});

test("7. report a problem after proof: money stays held", async () => {
  const id = await post("Dispute");
  await hire(id, await offer(ravi, id));
  must(await ravi("startTask", { taskId: id }), "startTask");
  must(await ravi("submitProof", { taskId: id, summary: "Done as agreed today.", files: [] }), "submitProof");
  must(await ravi("markWorkDone", { taskId: id }), "markWorkDone");
  must(await poster("openDispute", { taskId: id, reason: "Flow test: not what was agreed." }), "openDispute");
  const { p, w } = await record("poster reports a problem", id);
  expect.soft(p.pill).toBe("Problem reported");
  expect.soft(p.hold ?? "").toContain("held");
  expect.soft(w.notes.some((n) => /problem|dispute|report/i.test(n)), "Ravi is told").toBe(true);
  const dw = await ravi("openDispute", { taskId: id, reason: "Flow test: second report." });
  log.push({ move: "worker reports on a disputed task", result: dw.ok ? "ok" : dw.error });
});

test("8. worker drops out after being hired and paid", async () => {
  const id = await post("Worker drops out");
  const meeraBid = await offer(meera, id, PRICE + 500);
  await hire(id, await offer(ravi, id));
  const out = await ravi("cancelTask", { taskId: id, reason: "Flow test: I cannot make it." });
  log.push({ move: "worker steps back after pay", result: out.ok ? "ok" : out.error });
  await settle(id);
  const { p, w } = await record("worker drops out after pay", id);
  const m = await workerSide(meera, id);
  log.push({ move: "worker drops out: Meera's side", worker: m, meeraBid });
  expect.soft(out.ok, "the worker can step back").toBe(true);
  expect.soft(p.notes.some((n) => /step|back|cancel|left|drop/i.test(n)), "the poster is told").toBe(true);
});

test("9. worker drops out of an unpaid hire; poster picks someone else", async () => {
  const id = await post("Unpaid drop out");
  await offer(meera, id, PRICE + 500);
  must(await poster("lockBid", { bidId: await offer(ravi, id) }), "lockBid");
  must(await ravi("cancelTask", { taskId: id, reason: "Flow test: stepping off before payment." }), "cancelTask");
  const { p, w } = await record("worker leaves unpaid hire", id);
  expect.soft(p.status, "the task goes back to offers").toBe("OPEN");
  expect.soft(w.hire ?? "").toContain("refunded");
});

test("10. set up the time-based moves (auto-approve, date passed, overdue)", async () => {
  const auto = await post("Auto approve");
  await hire(auto, await offer(ravi, auto));
  must(await ravi("startTask", { taskId: auto }), "startTask");
  must(await ravi("submitProof", { taskId: auto, summary: "Done, waiting for approval.", files: [] }), "submitProof");
  must(await ravi("markWorkDone", { taskId: auto }), "markWorkDone");
  const lapsed = await post("Date passed", { dueAt: new Date(Date.now() + 2 * 3_600_000).toISOString() });
  const overdue = await post("Overdue", { timeLimitMinutes: 1 });
  await hire(overdue, await offer(ravi, overdue));
  must(await ravi("startTask", { taskId: overdue }), "startTask");
  // The clock is moved on by hand (SQL on staging, then private.run_cron_job('auto-complete-due' / 'overdue-tasks')):
  // with FLOW131_KEEP=1 these three stay open for that, and their ids are written here.
  writeFileSync("e2e/.auth/flows131-timed.json", JSON.stringify({ auto, lapsed, overdue }));
});
