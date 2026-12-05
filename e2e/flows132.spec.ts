import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { test, expect, type APIRequestContext, type Browser } from "@playwright/test";
import { ANON_KEY, ASHA, MEERA, RAVI, SUPABASE_URL, accessToken, apiAs, must } from "./helpers";
import { closedLine, posterActions, posterListTab, posterPill, statusBadge } from "../apps/mobile/src/lib/myTasksBoard";

/**
 * Task 1.32 row D: every task move from posted to done, on both sides, on STAGING with fake money (Plan B, simulated
 * provider). Asha posts, Ravi and Meera offer. Each test makes its own "[flow-132]" task and, after each move, reads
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
const PREFIX = "[flow-132]";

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
      description: "Task 1.32 flow test on staging. Fake money, safe to ignore.",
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



const hasNote = (notes: string[], re: RegExp) => notes.some((n) => re.test(n));
/** A refused call: ok false (the api answers a plain-words error, never a 500). */
const refused = (r: { ok: boolean }) => r.ok === false;

// Staging answers slowly while other suites run: each move is several api calls.
test.setTimeout(300_000);

test.beforeAll(async ({ browser, playwright }) => {
  // About 25 tasks and a few hundred calls: run by hand (FLOW132=1), not on every push (staging is near its free quota).
  test.skip(!!process.env.CI && !process.env.FLOW132, "run by hand: FLOW132=1 npx playwright test e2e/flows132.spec.ts");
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
  appendFileSync(process.env.FLOW132_LOG || "e2e/.auth/flows132.jsonl", log.map((l) => JSON.stringify(l)).join("\n") + "\n");
  if (process.env.FLOW132_KEEP) return;
  for (const id of made) {
    const t = await poster<{ task: Task }>("getTaskDetail", { taskId: id });
    const s = t.ok ? t.data.task.status : "";
    if (["OPEN", "LOCKED", "TASK_STARTED", "OVERDUE", "REVISION_REQUESTED"].includes(s)) await poster("cancelTask", { taskId: id, reason: "Flow test cleanup." });
    else if (s === "WORK_DONE") await poster("confirmRelease", { taskId: id });
    await settle(id);
  }
});

test("1. post: normal, Emergency, no fixed date + remote, template, then edit date and top up", async () => {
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
  expect.soft(urgent.some((t) => t.id === emergency), "Emergency shows in the worker's urgent list").toBe(true);

  const remote = await post("Remote no date post", {});
  ({ p } = await record("post remote, no fixed date", remote));
  expect.soft(p.task.due_at).toBeNull();
  const remoteList = must(await ravi<{ id: string }[]>("remoteTasks", {}), "remoteTasks");
  log.push({ move: "remote in worker remote list", seen: remoteList.some((t) => t.id === remote) });
  expect.soft(remoteList.some((t) => t.id === remote), "no-date post shows in the worker's remote list").toBe(true);

  // Template: templates only prefill the composer, the post itself is the same createTask call with a category and skills.
  const tpl = await post("Template post", { category: "cleaning", skills: ["cleaning"], difficulty: "easy" });
  ({ p } = await record("post from a template (category + skills prefilled)", tpl));
  expect.soft(p.tab).toBe("Open");

  // Negative: another person cannot edit the poster's post.
  const stranger = await ravi("setTaskDue", { taskId: normal, dueAt: new Date(Date.now() + 9 * 86_400_000).toISOString() });
  expect.soft(refused(stranger), "another person cannot move the poster's date").toBe(true);
  const strangerTop = await ravi("raiseTopUp", { taskId: normal, topUpPct: 20 });
  expect.soft(refused(strangerTop), "another person cannot top up the poster's task").toBe(true);

  // Edit: a new date, then a top-up of 10%; a top-up cannot go down.
  const newDue = new Date(Date.now() + 5 * 86_400_000).toISOString();
  must(await poster("setTaskDue", { taskId: normal, dueAt: newDue }), "setTaskDue");
  const raised = must(await poster<{ benchmark_minor: number }>("raiseTopUp", { taskId: normal, topUpPct: 10 }), "raiseTopUp");
  const lower = await poster("raiseTopUp", { taskId: normal, topUpPct: 5 });
  log.push({ move: "top up down (5% after 10%)", result: lower.ok ? "ok" : lower.error });
  expect.soft(refused(lower), "a top-up only goes up").toBe(true);
  ({ p, w } = await record("edit date + top up 10%", normal));
  expect.soft(raised?.benchmark_minor, "top-up raises the price").toBeGreaterThan(PRICE);
  expect.soft(Date.parse(p.task.due_at ?? "")).toBe(Date.parse(newDue));
  const seen = await ravi<{ task: Task }>("getTaskDetail", { taskId: normal });
  expect.soft(seen.ok && seen.data.task.benchmark_minor, "the worker sees the new price").toBe(raised?.benchmark_minor);
});

test("2. poster cancels before any offer; a cancelled task cannot be offered on, topped up or cancelled twice", async () => {
  const id = await post("Cancel before offers");
  must(await poster("cancelTask", { taskId: id, reason: "Flow test: changed my mind." }), "cancelTask");
  const { p } = await record("cancel before any offer", id);
  expect.soft(p.tab).toBe("Closed");
  expect.soft(p.buttons).toEqual(["Post again"]);
  expect.soft(p.closed).toContain("₹0 charged");
  const late = await ravi("placeBid", { taskId: id, priceMinor: PRICE, timeLimitMinutes: 60, message: "Too late." });
  log.push({ move: "offer on a cancelled task", result: late.ok ? "ok" : late.error });
  expect.soft(refused(late), "no offers on a cancelled task").toBe(true);
  const again = await poster("cancelTask", { taskId: id, reason: "Flow test: twice." });
  log.push({ move: "cancel a cancelled task", result: again.ok ? "ok" : again.error });
  expect.soft(refused(again), "a closed task cannot be cancelled again").toBe(true);
  const topup = await poster("raiseTopUp", { taskId: id, topUpPct: 10 });
  expect.soft(refused(topup), "no top-up on a cancelled task").toBe(true);
});

test("3. offers: asked price, counteroffer, edit; poster cancels with offers waiting", async () => {
  const id = await post("Cancel with offers waiting");
  await offer(ravi, id);
  const meeraBid = await offer(meera, id, PRICE + 2_000);
  let { p } = await record("two offers (asked price + counteroffer)", id);
  expect.soft(p.pill).toBe("2 offers in");
  expect.soft(p.notes.length, "the poster hears about offers").toBeGreaterThan(0);
  const dup = await ravi("placeBid", { taskId: id, priceMinor: PRICE, timeLimitMinutes: 60, message: "Again." });
  log.push({ move: "second offer by the same worker", result: dup.ok ? "ok" : dup.error });
  expect.soft(refused(dup), "one offer per worker per task").toBe(true);
  const self = await poster("placeBid", { taskId: id, priceMinor: PRICE, timeLimitMinutes: 60, message: "Self." });
  expect.soft(refused(self), "a poster cannot offer on their own task").toBe(true);
  must(await meera("updateBid", { bidId: meeraBid, priceMinor: PRICE + 1_000, timeLimitMinutes: 90, message: "Lower price." }), "updateBid");
  ({ p } = await record("worker edits offer", id, meera));
  expect.soft(hasNote(p.notes, /changed their offer/i), "the poster hears about the edit").toBe(true);
  must(await poster("cancelTask", { taskId: id, reason: "Flow test: not needed now." }), "cancelTask");
  const after = await record("cancel with offers waiting", id);
  const m = await workerSide(meera, id);
  log.push({ move: "cancel with offers waiting (Meera)", worker: m });
  expect.soft(after.p.tab).toBe("Closed");
  expect.soft(hasNote(after.w.notes, /clos|cancel/i), "Ravi is told the task closed").toBe(true);
  expect.soft(hasNote(m.notes, /clos|cancel/i), "Meera is told the task closed").toBe(true);
  const edit = await meera("updateBid", { bidId: meeraBid, priceMinor: PRICE, timeLimitMinutes: 60, message: "Edit after close." });
  log.push({ move: "edit an offer on a closed task", result: edit.ok ? "ok" : edit.error });
  expect.soft(refused(edit), "an offer on a closed task cannot be edited").toBe(true);
});

test("4. worker withdraws; poster declines (Undo = no call); declined worker cannot re-offer; wrong-person refusals", async () => {
  const id = await post("Withdraw and decline");
  const raviBid = await offer(ravi, id);
  const meeraBid = await offer(meera, id, PRICE + 500);

  // Negative first: the poster has no offer to withdraw, a worker cannot decline another worker's offer.
  const posterWithdraw = await poster("withdrawOffer", { taskId: id });
  expect.soft(refused(posterWithdraw), "the poster has no offer to withdraw").toBe(true);
  const workerDecline = await meera("declineOffer", { bidId: raviBid });
  expect.soft(refused(workerDecline), "a worker cannot decline another worker's offer").toBe(true);

  // Undo: the decline is only sent after 5 s (lib/declineQueue), so Undo is "no server call": both offers must still count.
  const counts0 = must(await poster<Record<string, number>>("countBidsByTask", { taskIds: [id] }), "countBidsByTask");
  expect.soft(counts0[id], "after Undo (nothing sent) both offers still count").toBe(2);

  // Meera withdraws.
  must(await meera("withdrawOffer", { taskId: id }), "withdrawOffer");
  let { p } = await record("worker withdraws an offer", id, meera);
  const mw = await workerSide(meera, id);
  expect.soft(mw.bid, "Meera's offer is gone from her list").toBeNull();
  expect.soft(p.pill, "the poster now has 1 offer").toBe("1 offer in");
  const again = await meera("withdrawOffer", { taskId: id });
  expect.soft(refused(again), "nothing left to withdraw").toBe(true);
  // She may offer again (the usual limits apply).
  const reoffer = await meera<{ id: string }>("placeBid", { taskId: id, priceMinor: PRICE + 700, timeLimitMinutes: 60, message: "Back again." });
  log.push({ move: "offer again after withdrawing", result: reoffer.ok ? "ok" : reoffer.error });
  expect.soft(reoffer.ok, "a worker can offer again after withdrawing").toBe(true);

  // Poster declines Ravi.
  must(await poster("declineOffer", { bidId: raviBid }), "declineOffer");
  const rec = await record("poster declines Ravi", id);
  expect.soft(rec.w.bid, "Ravi's offer is gone").toBeNull();
  expect.soft(rec.w.notes.filter((n) => /offer_declined/.test(n)).length, "Ravi gets exactly one notice").toBe(1);
  const blocked = await ravi("placeBid", { taskId: id, priceMinor: PRICE, timeLimitMinutes: 60, message: "Please?" });
  log.push({ move: "declined worker offers again", result: blocked.ok ? "ok" : blocked.error });
  expect.soft(refused(blocked), "a declined worker cannot offer on the same task again").toBe(true);
  const declineTwice = await poster("declineOffer", { bidId: raviBid });
  expect.soft(refused(declineTwice), "declining a gone offer is refused").toBe(true);
  expect.soft(rec.p.pill).toBe("1 offer in");

  // Hire Meera: her offer cannot be withdrawn or declined once accepted.
  const meeraNew = reoffer.ok ? reoffer.data.id : meeraBid;
  must(await poster("lockBid", { bidId: meeraNew }), "lockBid");
  const wd = await meera("withdrawOffer", { taskId: id });
  log.push({ move: "withdraw after being hired", result: wd.ok ? "ok" : wd.error });
  expect.soft(refused(wd), "a hired worker cannot withdraw an accepted offer").toBe(true);
  const dec = await poster("declineOffer", { bidId: meeraNew });
  expect.soft(refused(dec), "an accepted offer cannot be declined").toBe(true);
  // Ravi (declined) must not also get a "not picked" notice.
  const rv = await workerSide(ravi, id);
  expect.soft(rv.notes.filter((n) => /offer_not_picked/.test(n)).length, "a declined worker is not also told 'not picked'").toBe(0);
});

test("5. poster hires one of several offers: the others are told 'not picked' once; the hired one is not", async () => {
  const id = await post("Not picked");
  const raviBid = await offer(ravi, id);
  await offer(meera, id, PRICE + 500);
  must(await poster("lockBid", { bidId: raviBid }), "lockBid");
  const rv = await workerSide(ravi, id);
  const mv = await workerSide(meera, id);
  log.push({ move: "hire Ravi: both workers' sides", ravi: rv, meera: mv });
  expect.soft(mv.notes.filter((n) => /offer_not_picked/.test(n)).length, "Meera is told once").toBe(1);
  expect.soft(rv.notes.filter((n) => /offer_not_picked/.test(n)).length, "the hired worker is not told 'not picked'").toBe(0);
  expect.soft(hasNote(rv.notes, /picked you|hired/i), "Ravi is told he was picked").toBe(true);
  const another = await meera("placeBid", { taskId: id, priceMinor: PRICE, timeLimitMinutes: 60, message: "Still?" });
  expect.soft(refused(another), "no new offers on a hired task").toBe(true);
  const meeraWithdraw = await meera("withdrawOffer", { taskId: id });
  log.push({ move: "not-picked worker withdraws after the hire", result: meeraWithdraw.ok ? "ok" : meeraWithdraw.error });
  const second = await poster("lockBid", { bidId: raviBid });
  log.push({ move: "lock the same offer twice", result: second.ok ? "ok" : second.error });
});

test("6. payment abandoned, then retried; a repeated payment message changes nothing", async () => {
  const id = await post("Payment abandoned");
  const raviBid = await offer(ravi, id);
  must(await poster("lockBid", { bidId: raviBid }), "lockBid");
  const out = await money(tokens.poster, { action: "checkout", taskId: id, returnUrl: `${SUPABASE_URL}/` });
  expect.soft(out.error, `checkout: ${String(out.error)}`).toBeUndefined();
  // Abandoned: the poster closes the payment sheet. A sync without the test payment says still waiting.
  const waiting = await money(tokens.poster, { action: "sync", taskId: id });
  expect.soft(waiting.status, "an abandoned payment stays awaiting_payment").toBe("awaiting_payment");
  let { p, w } = await record("payment abandoned (sheet closed)", id);
  expect.soft(p.funded).toBe(false);
  expect.soft(p.pill).toBe("Waiting for payment");
  expect.soft(p.buttons).toEqual(["Pay to start"]);
  expect.soft(w.hire ?? "", "worker sees an unpaid hire").toContain("funded false");
  const early = await ravi("startTask", { taskId: id });
  log.push({ move: "worker starts an unpaid hire", result: early.ok ? "ok" : early.error });
  expect.soft(refused(early), "the worker cannot start before the poster has paid").toBe(true);
  // A worker cannot pay for the poster.
  const wrongPayer = await money(tokens.ravi, { action: "sync", taskId: id, simulate: true });
  log.push({ move: "worker tries to mark the hold paid", result: wrongPayer });
  expect.soft(wrongPayer.status, "only the poster pays").not.toBe("held");
  // Retry: checkout again re-uses the order, the test payment lands once.
  await payHold(id);
  ({ p, w } = await record("payment retried and held", id));
  expect.soft(p.funded).toBe(true);
  expect.soft(p.pill).toBe("Worker to start");
  const again = await money(tokens.poster, { action: "sync", taskId: id, simulate: true });
  expect.soft(again.status, "a repeated payment message does nothing more").toBe("held");
  const holdNotes = (await posterSide(id)).notes.filter((n) => /payment held/i.test(n)).length;
  expect.soft(holdNotes, "one 'payment held' notice, not two").toBeLessThanOrEqual(1);
  // Failed payment: the simulated provider has no failure mode, so a declined card is covered by planB.spec / by code only.
  log.push({ move: "payment failed (card declined)", result: "not testable on staging: simulated provider cannot fail a payment" });
});

test("7. poster drops an unpaid hire and picks someone else", async () => {
  const id = await post("Unpaid hire dropped");
  const raviBid = await offer(ravi, id);
  const meeraBid = await offer(meera, id, PRICE + 500);
  must(await poster("lockBid", { bidId: raviBid }), "lockBid");
  const drop = await poster("dropUnpaidHire", { taskId: id });
  log.push({ move: "poster drops the unpaid hire", result: drop.ok ? "ok" : drop.error });
  let { p, w } = await record("poster drops unpaid hire", id);
  // By design (plan_b_drop_unpaid_hire): the poster may drop an unpaid hire only while the worker has no UPI or bank
  // to be paid to. Ravi has one, so the answer is "you can pay now"; the hire stays and Meera's offer waits.
  expect.soft(refused(drop), "drop refused while the worker can be paid").toBe(true);
  expect.soft(String((drop as { error?: { message?: string } }).error?.message ?? ""), "says why").toMatch(/UPI or bank/i);
  expect.soft(p.status, "the hire stays").toBe("LOCKED");
  void w; void meeraBid;
  await poster("cancelTask", { taskId: id, reason: "Flow test cleanup." });
  await settle(id);
});

test("8. cancel after hire before paying: no charge, worker told", async () => {
  const id = await post("Cancel unpaid hire");
  must(await poster("lockBid", { bidId: await offer(ravi, id) }), "lockBid");
  must(await poster("cancelTask", { taskId: id, reason: "Flow test: plans changed before paying." }), "cancelTask");
  const { p, w } = await record("poster cancels after hire, before paying", id);
  expect.soft(p.tab).toBe("Closed");
  expect.soft(p.closed ?? "").toContain("₹0 charged");
  expect.soft(hasNote(w.notes, /cancel/i), "Ravi is told").toBe(true);
  expect.soft(p.hold ?? "", "no live hold left").not.toContain("held");
});

test("9. happy path: pay, start, proof, changes, approve, reviews both ways; later actions refused", async () => {
  const id = await post("Happy path");
  const raviBid = await offer(ravi, id);
  await offer(meera, id, PRICE + 500);
  must(await poster("lockBid", { bidId: raviBid }), "lockBid");
  let { p, w } = await record("hire Ravi (not paid yet)", id);
  expect.soft(p.pill).toBe("Waiting for payment");
  expect.soft(p.buttons).toEqual(["Pay to start"]);

  await payHold(id);
  ({ p, w } = await record("pay (held)", id));
  expect.soft(p.funded, "the task reads paid").toBe(true);
  expect.soft(p.pill).toBe("Worker to start");
  expect.soft(w.hire).toContain("funded true");

  const strangerStart = await meera("startTask", { taskId: id });
  expect.soft(refused(strangerStart), "only the hired worker can start").toBe(true);
  must(await ravi("startTask", { taskId: id }), "startTask");
  ({ p, w } = await record("worker starts", id));
  expect.soft(p.pill).toBe("In progress");
  const earlyApprove = await poster("confirmRelease", { taskId: id });
  log.push({ move: "poster approves before any proof", result: earlyApprove.ok ? "ok" : earlyApprove.error });
  expect.soft(refused(earlyApprove), "no approval before the worker sends the work").toBe(true);

  must(await ravi("submitProof", { taskId: id, summary: "Finished the work, photos attached.", files: [] }), "submitProof");
  must(await ravi("markWorkDone", { taskId: id }), "markWorkDone");
  ({ p, w } = await record("worker sends proof", id));
  expect.soft(p.pill).toBe("Review work");
  expect.soft(p.task.auto_complete_at, "auto-approve time set").not.toBeNull();

  must(await poster("requestRevision", { taskId: id, note: "Please redo the corner." }), "requestRevision");
  ({ p, w } = await record("poster asks for changes", id));
  expect.soft(p.status).toBe("REVISION_REQUESTED");
  expect.soft(hasNote(w.notes, /change/i), "Ravi is told about the changes").toBe(true);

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
  expect.soft(hasNote(w.notes, /approved/i), "Ravi is told the work was approved").toBe(true);

  const r1 = await poster("submitReview", { taskId: id, rating: 5, comment: "Great work, on time." });
  const r2 = await ravi("submitReview", { taskId: id, rating: 5, comment: "Clear task, quick approval." });
  log.push({ move: "reviews both ways", poster: r1.ok ? "ok" : r1.error, worker: r2.ok ? "ok" : r2.error });
  expect.soft(r1.ok, "poster can review").toBe(true);
  expect.soft(r2.ok, "worker can review").toBe(true);
  const r3 = await poster("submitReview", { taskId: id, rating: 1, comment: "Changed my mind later." });
  log.push({ move: "review twice", result: r3.ok ? "ok" : r3.error });
  expect.soft(refused(r3), "a second review is refused").toBe(true);
  const cancelDone = await poster("cancelTask", { taskId: id, reason: "Flow test: after done." });
  expect.soft(refused(cancelDone), "a completed task cannot be cancelled").toBe(true);
  const dispAfter = await poster("openDispute", { taskId: id, reason: "Flow test: after done." });
  log.push({ move: "report a problem after approving", result: dispAfter.ok ? "ok" : dispAfter.error });
  // Closed tab filing (migration 325).
  const closed = await poster("setTaskClosed", { taskId: id, closed: true });
  expect.soft(closed.ok, "a completed task can be filed to Closed").toBe(true);
  const back = await posterSide(id);
  expect.soft(back.tab).toBe("Closed");
  await poster("setTaskClosed", { taskId: id, closed: false });
});

test("10. repeat when done + the next copy", async () => {
  const id = await post("Repeat when done", { dueAt: new Date(Date.now() + 86_400_000).toISOString() });
  must(await poster("setRepeat", { taskId: id, every: "week" }), "setRepeat");
  await hire(id, await offer(ravi, id));
  must(await ravi("startTask", { taskId: id }), "startTask");
  must(await ravi("submitProof", { taskId: id, summary: "Done, repeat check.", files: [] }), "submitProof");
  must(await ravi("markWorkDone", { taskId: id }), "markWorkDone");
  must(await poster("confirmRelease", { taskId: id }), "confirmRelease");
  await settle(id);
  const { p } = await record("repeat task approved", id);
  void p;
  const active = must(await poster<Task[]>("listMyTasks", { part: "active" }), "listMyTasks");
  const copy = active.find((t) => t.title.includes("Repeat when done") && t.id !== id);
  // The "Posted again" notice belongs to the new copy (migration 134 notifies with the copy's id), so it opens the copy.
  const copyNotes = copy ? (await posterSide(copy.id)).notes : [];
  expect.soft(hasNote(copyNotes, /repeat_posted|Posted again/i), "poster told the next copy is posted").toBe(true);
  log.push({ move: "repeat copy posted", copy: copy ? { id: copy.id, status: copy.status, due: copy.due_at } : null });
  expect.soft(copy?.status, "the repeat copy is an OPEN post").toBe("OPEN");
  if (copy) made.push(copy.id);
  // Repeat cannot be set on a cancelled task.
  const dead = await post("Repeat on a cancelled one");
  await poster("cancelTask", { taskId: dead, reason: "Flow test." });
  const r = await poster("setRepeat", { taskId: dead, every: "month" });
  log.push({ move: "set repeat on a cancelled task", result: r.ok ? "ok" : r.error });
  expect.soft(refused(r), "no repeat on a cancelled task").toBe(true);
});

test("11. promote an open post: start, listed, cancel; not someone else's", async () => {
  const id = await post("Promote me");
  const start = await poster<{ id: string; status: string }>("startPromotion", { taskId: id, days: 1, amountMinor: 5_000 });
  log.push({ move: "start promotion", result: start.ok ? start.data : start.error });
  expect.soft(start.ok, "a promotion can be started on an open post").toBe(true);
  const other = await ravi("startPromotion", { taskId: id, days: 1, amountMinor: 5_000 });
  expect.soft(refused(other), "nobody promotes someone else's task").toBe(true);
  if (start.ok) {
    const list = must(await poster<{ id: string; status: string }[]>("listPromotions", {}), "listPromotions");
    expect.soft(list.some((x) => x.id === start.data.id), "the campaign is listed").toBe(true);
    // Asking again for the same campaign while paying returns the same one (migration 304); a different one is refused.
    const same = await poster<{ id: string }>("startPromotion", { taskId: id, days: 1, amountMinor: 5_000 });
    expect.soft(same.ok && same.data.id === start.data.id, "same request = same pending campaign").toBe(true);
    const dup = await poster("startPromotion", { taskId: id, days: 2, amountMinor: 9_000 });
    expect.soft(refused(dup), "one live campaign per task").toBe(true);
    const cancel = await poster("cancelPromotion", { promotionId: start.data.id });
    log.push({ move: "cancel promotion", result: cancel.ok ? "ok" : cancel.error });
    expect.soft(cancel.ok, "an unpaid campaign can be cancelled").toBe(true);
  }
  // Paying for a campaign is the promotion checkout (promotions.spec): not a simulated move here.
  log.push({ move: "promotion paid and live", result: "not driven here: needs the promotion checkout, see e2e/promotions.spec.ts" });
});

test("12. cancel after hire and pay, before start: full refund", async () => {
  const id = await post("Cancel after pay");
  await hire(id, await offer(ravi, id));
  must(await poster("cancelTask", { taskId: id, reason: "Flow test: plans changed." }), "cancelTask");
  await settle(id);
  const { p, w } = await record("cancel after pay, before start", id);
  expect.soft(p.tab).toBe("Closed");
  expect.soft(p.hold ?? "").toContain("refunded");
  expect.soft(p.closed ?? "", "closed money line says refunded").toMatch(/refunded to you/);
  expect.soft(hasNote(w.notes, /cancel/i), "Ravi is told").toBe(true);
});

test("13. cancel after work started: 5% to the worker", async () => {
  const id = await post("Cancel after start");
  await hire(id, await offer(ravi, id));
  must(await ravi("startTask", { taskId: id }), "startTask");
  must(await poster("cancelTask", { taskId: id, reason: "Flow test: no longer needed." }), "cancelTask");
  await settle(id);
  const { p, w } = await record("cancel after start", id);
  expect.soft(p.closed ?? "").toMatch(/less the 5% fine/);
  expect.soft(w.hold ?? "").toMatch(/release 500/);
  expect.soft(hasNote(w.notes, /cancel/i), "Ravi is told about the fine").toBe(true);
});

test("14. report a problem after proof: money stays held; no second report; no approve or cancel while reported", async () => {
  const id = await post("Dispute");
  await hire(id, await offer(ravi, id));
  must(await ravi("startTask", { taskId: id }), "startTask");
  must(await ravi("submitProof", { taskId: id, summary: "Done as agreed today.", files: [] }), "submitProof");
  must(await ravi("markWorkDone", { taskId: id }), "markWorkDone");
  must(await poster("openDispute", { taskId: id, reason: "Flow test: not what was agreed." }), "openDispute");
  const { p, w } = await record("poster reports a problem", id);
  expect.soft(p.pill).toBe("Problem reported");
  expect.soft(p.hold ?? "").toContain("held");
  expect.soft(hasNote(w.notes, /problem|dispute|report/i), "Ravi is told").toBe(true);
  const dw = await ravi("openDispute", { taskId: id, reason: "Flow test: second report." });
  log.push({ move: "worker reports on a disputed task", result: dw.ok ? "ok" : dw.error });
  expect.soft(refused(dw), "a second report is refused").toBe(true);
  const approve = await poster("confirmRelease", { taskId: id });
  log.push({ move: "poster approves a reported task", result: approve.ok ? "ok" : approve.error });
  expect.soft(refused(approve), "the poster cannot release money while a problem is open").toBe(true);
  const cancel = await poster("cancelTask", { taskId: id, reason: "Flow test: cancel while reported." });
  log.push({ move: "poster cancels a reported task", result: cancel.ok ? "ok" : cancel.error });
  expect.soft(refused(cancel), "a reported task cannot be cancelled by the poster").toBe(true);
  // Left DISPUTED on staging: only an admin can close it (known from 1.31).
});

test("15. worker walks off after hire and pay; the task is back open, refund asked", async () => {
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
  expect.soft(p.status, "the task goes back to offers").toBe("OPEN");
  expect.soft(hasNote(p.notes, /left|step|back|cancel/i), "the poster is told").toBe(true);
  expect.soft(p.hold ?? "", "the poster's money is refunded").toContain("refunded");
  expect.soft(w.hire ?? "").toMatch(/refunded|cancel/i);
  expect.soft(m.bid, "Meera's offer still stands").not.toBeNull();
  const restart = await ravi("startTask", { taskId: id });
  expect.soft(refused(restart), "the worker who left cannot start").toBe(true);
});

test("16. worker walks off an unpaid hire; the task is back open", async () => {
  const id = await post("Unpaid drop out");
  await offer(meera, id, PRICE + 500);
  must(await poster("lockBid", { bidId: await offer(ravi, id) }), "lockBid");
  must(await ravi("cancelTask", { taskId: id, reason: "Flow test: stepping off before payment." }), "cancelTask");
  const { p, w } = await record("worker leaves unpaid hire", id);
  expect.soft(p.status, "the task goes back to offers").toBe("OPEN");
  expect.soft(w.hire ?? "").toContain("refunded");
  expect.soft(hasNote(p.notes, /left|step|cancel/i), "the poster is told").toBe(true);
});

test("17. wrong person: a stranger cannot cancel, approve or see the hold; the worker cannot approve own work", async () => {
  const id = await post("Wrong person");
  await hire(id, await offer(ravi, id));
  const c = await meera("cancelTask", { taskId: id, reason: "Flow test: stranger cancels." });
  expect.soft(refused(c), "a stranger cannot cancel").toBe(true);
  must(await ravi("startTask", { taskId: id }), "startTask");
  must(await ravi("submitProof", { taskId: id, summary: "Done for wrong-person check.", files: [] }), "submitProof");
  must(await ravi("markWorkDone", { taskId: id }), "markWorkDone");
  const self = await ravi("confirmRelease", { taskId: id });
  log.push({ move: "worker approves own work", result: self.ok ? "ok" : self.error });
  expect.soft(refused(self), "the worker cannot approve their own work").toBe(true);
  const rev = await meera("requestRevision", { taskId: id, note: "stranger" });
  expect.soft(refused(rev), "a stranger cannot ask for changes").toBe(true);
  const holdSeen = await meera<Hold>("getTaskHold", { taskId: id });
  expect.soft(holdSeen.ok && holdSeen.data, "a stranger sees no hold on someone else's task").toBeFalsy();
  must(await poster("confirmRelease", { taskId: id }), "confirmRelease");
  await settle(id);
});

test("18. set up the time-based moves (auto-approve, date passed, overdue)", async () => {
  const auto = await post("Auto approve");
  await hire(auto, await offer(ravi, auto));
  must(await ravi("startTask", { taskId: auto }), "startTask");
  must(await ravi("submitProof", { taskId: auto, summary: "Done, waiting for approval.", files: [] }), "submitProof");
  must(await ravi("markWorkDone", { taskId: auto }), "markWorkDone");
  const lapsed = await post("Date passed", { dueAt: new Date(Date.now() + 2 * 3_600_000).toISOString() });
  const overdue = await post("Overdue", { timeLimitMinutes: 1 });
  await hire(overdue, await offer(ravi, overdue));
  must(await ravi("startTask", { taskId: overdue }), "startTask");
  // The clock is moved on by hand (SQL on staging, then private.run_cron_job('auto-complete-due' / 'overdue-tasks' /
  // 'task-reminders')): with FLOW132_KEEP=1 these three stay open for that, and their ids are written here.
  writeFileSync("e2e/.auth/flows132-timed.json", JSON.stringify({ auto, lapsed, overdue }));
});

test("19. check the time-based moves after the clock was moved (FLOW132_CHECK=1)", async () => {
  test.skip(!process.env.FLOW132_CHECK, "run after the SQL clock move: FLOW132_CHECK=1");
  const ids = JSON.parse(readFileSync("e2e/.auth/flows132-timed.json", "utf8")) as { auto: string; lapsed: string; overdue: string };
  const a = await record("auto-approve ran", ids.auto);
  expect.soft(a.p.status, "silent poster: approved for them").toBe("AUTO_COMPLETED");
  expect.soft(a.p.hold ?? "").toContain("released");
  expect.soft(hasNote(a.w.notes, /automatic|approved/i), "worker told").toBe(true);
  const l = await record("date passed, nobody hired", ids.lapsed);
  expect.soft(l.p.task.due_at, "date cleared").toBeNull();
  expect.soft(l.p.task.due_lapsed_at, "lapse remembered").not.toBeNull();
  expect.soft(hasNote(l.p.notes, /date passed/i), "poster told").toBe(true);
  const o = await record("deadline missed (overdue)", ids.overdue);
  expect.soft(o.p.status).toBe("OVERDUE");
  expect.soft(hasNote(o.p.notes, /overdue|late|time/i), "poster told it is overdue").toBe(true);
  expect.soft(hasNote(o.w.notes, /overdue|late|time/i), "worker told it is overdue").toBe(true);
});
