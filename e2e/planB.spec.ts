import { createHmac } from "node:crypto";
import { test, expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { ANON_KEY, ASHA, RAVI, SUPABASE_URL, accessToken, apiAs, closeStagingCard, must, tidyE2eTasks } from "./helpers";

/**
 * Plan B money (pay per task: the payment company holds the money until the poster approves), end to end on
 * the staging project with the SIMULATED provider (no real money). Skips itself unless the server says
 * money_flow = plan_b, so the normal wallet suite (money.spec.ts) is not affected.
 *
 * Driven through the screens: the worker's "Get paid" set-up, hiring, the test payment, the hold line, the
 * poster's approval, and the Money screen. Set-up steps (post, offer, start, proof) use the api; cancels and the
 * dispute use the api too, and the screens are asked what they show afterwards.
 * Admin resolution of a dispute is not covered here (no seed admin).
 *
 * With STAGING_RAZORPAY_WEBHOOK_SECRET (the TEST account's webhook secret, a repository secret in CI) test d pays
 * through the `money-webhook` function with a signed message, the way Razorpay would; without it, d uses the
 * simulated test payment.
 */

type Call = ReturnType<typeof apiAs>;
type Mode = { flow: "wallet" | "plan_b"; provider: string; paused: boolean; payee: { status: string } | null };
type Hold = {
  status: string;
  stuck: boolean;
  charged_minor: number;
  offer_minor: number;
  release_minor: number | null;
  refund_minor: number | null;
  mine: "poster" | "worker";
};

const PRICE = 10_000; // ₹100
const FINE_PCT = 0.05;
const WEBHOOK_SECRET = process.env.STAGING_RAZORPAY_WEBHOOK_SECRET ?? "";

let request: APIRequestContext;
let poster: Call;
let worker: Call;
let posterToken = "";
let workerToken = "";
let posterAccount = ASHA;
let workerAccount = RAVI;
let planB = false;
const contexts: BrowserContext[] = [];
let browserRef: Browser;

async function open(who: typeof ASHA, mode: "poster" | "worker"): Promise<Page> {
  const context = await browserRef.newContext({ storageState: who.state, viewport: { width: 1280, height: 900 } });
  contexts.push(context);
  const page = await context.newPage();
  await page.addInitScript((m) => localStorage.setItem("taskdrop.mode", m), mode);
  await page.goto("/");
  await expect(page.getByText("Wallet").first()).toBeVisible();
  await closeStagingCard(page);
  return page;
}

async function token(who: typeof ASHA): Promise<string> {
  const context = await browserRef.newContext({ storageState: who.state });
  const page = await context.newPage();
  await page.goto("/");
  const tk = await accessToken(page);
  await context.close();
  return tk;
}

/** The `money` Edge Function, as a signed-in person (checkout, sync, settle). */
async function money(tk: string, body: Record<string, unknown>) {
  const res = await request.post(`${SUPABASE_URL}/functions/v1/money`, {
    headers: { Authorization: `Bearer ${tk}`, apikey: ANON_KEY, "x-taskdrop-platform": "web", "x-taskdrop-app-version": "1.0.0" },
    data: body,
  });
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

const hold = async (who: Call, taskId: string) => must(await who<Hold | null>("getTaskHold", { taskId }), "getTaskHold");

/** Poll until the hold reaches one of the states (releases and refunds are carried out a moment after the tap). */
async function holdReaches(who: Call, taskId: string, states: string[], tk: string, timeoutMs = 60_000): Promise<Hold> {
  const until = Date.now() + timeoutMs;
  let last: Hold | null = null;
  while (Date.now() < until) {
    last = await hold(who, taskId);
    if (last && states.includes(last.status)) return last;
    await money(tk, { action: "settle", taskId });
    await new Promise((r) => setTimeout(r, 4000));
  }
  throw new Error(`The hold on ${taskId} never reached ${states.join("/")}; last seen: ${last?.status ?? "none"}`);
}

/** A posted task with the worker's offer on it. */
async function offeredJob(title: string) {
  const task = must(
    await poster<{ id: string }>("createTask", {
      pillar: "services",
      title: `[e2e] ${title}`,
      description: "End-to-end test of Plan B. Safe to ignore; it is removed when the test data is reset.",
      benchmarkMinor: PRICE,
      timeLimitMinutes: 60,
      kind: "request",
      assignmentMode: "bids",
    }),
    "createTask",
  );
  const bid = must(
    await worker<{ id: string }>("placeBid", { taskId: task.id, priceMinor: PRICE, timeLimitMinutes: 60, message: "I can do this today." }),
    "placeBid",
  );
  return { taskId: task.id, bidId: bid.id, title: `[e2e] ${title}` };
}

/** Pay the hold with the simulated test payment, the way the test sheet does (no screen). */
async function payHold(taskId: string) {
  const out = await money(posterToken, { action: "checkout", taskId, returnUrl: `${SUPABASE_URL}/` });
  expect(out.error, `checkout: ${String(out.error)}`).toBeUndefined();
  const synced = await money(posterToken, { action: "sync", taskId, simulate: true });
  expect(synced.status, `sync: ${JSON.stringify(synced)}`).toBe("held");
}

/** A "payment captured" message to the money webhook, signed the way Razorpay signs it (or wrongly, with `key`). */
async function webhookPaid(orderId: string, paymentId: string, amountMinor: number, key = WEBHOOK_SECRET) {
  const raw = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: paymentId, order_id: orderId, amount: amountMinor, status: "captured" } } } });
  const res = await request.post(`${SUPABASE_URL}/functions/v1/money-webhook`, {
    headers: { "Content-Type": "application/json", "x-razorpay-signature": createHmac("sha256", key).update(raw).digest("hex"), "x-razorpay-event-id": `evt_e2e_${paymentId}` },
    data: raw,
  });
  return res.status();
}

/**
 * The webhook path on a real hire: a forged message changes nothing, the signed one holds the money, and the same
 * message again does nothing more. The order id is the simulated provider's (`sim_order_<hold>`).
 */
async function payByWebhook(job: { taskId: string }) {
  const out = await money(posterToken, { action: "checkout", taskId: job.taskId, returnUrl: `${SUPABASE_URL}/` });
  expect(out.error, `checkout: ${String(out.error)}`).toBeUndefined();
  const orderId = `sim_order_${String(out.holdId)}`;
  const paymentId = `pay_e2e_${String(out.holdId).replace(/-/g, "").slice(0, 20)}`;
  const charged = Number(out.chargedMinor);

  expect(await webhookPaid(orderId, paymentId, charged, "not-the-secret")).toBe(401);
  expect((await hold(poster, job.taskId))?.status).toBe("awaiting_payment");

  expect(await webhookPaid(orderId, paymentId, charged)).toBe(200);
  expect((await hold(poster, job.taskId))?.status).toBe("held");

  // Razorpay sends a message again until it is answered: the second time must not pay or tell anyone twice.
  expect(await webhookPaid(orderId, paymentId, charged)).toBe(200);
  expect((await hold(poster, job.taskId))?.status).toBe("held");
  expect((await notesFor(poster, job.taskId)).filter((n) => n.kind === "payment_held")).toHaveLength(1);
}

async function paidAndHired(title: string) {
  const job = await offeredJob(title);
  must(await poster("lockBid", { bidId: job.bidId }), "lockBid");
  await payHold(job.taskId);
  return job;
}

test.describe.configure({ mode: "serial", timeout: 240_000 });

test.beforeAll(async ({ browser, playwright }) => {
  browserRef = browser;
  request = await playwright.request.newContext();
  const asha = apiAs(request, await token(ASHA));
  const ravi = apiAs(request, await token(RAVI));
  const mode = must(await asha<Mode>("getMoneyMode"), "getMoneyMode");
  planB = mode.flow === "plan_b";
  if (!planB) return;
  // A young account may post only a few jobs a day; this file posts 4. The one that posted less today is the poster.
  const today = async (who: Call) => {
    const mine = await who<{ created_at: string }[]>("listMyTasks");
    return mine.ok && Array.isArray(mine.data) ? mine.data.filter((t) => Date.parse(t.created_at) > Date.now() - 86_400_000).length : 0;
  };
  const a = await today(asha);
  const r = await today(ravi);
  if (a <= r) {
    poster = asha;
    worker = ravi;
    posterAccount = ASHA;
    workerAccount = RAVI;
  } else {
    poster = ravi;
    worker = asha;
    posterAccount = RAVI;
    workerAccount = ASHA;
  }
  posterToken = await token(posterAccount);
  workerToken = await token(workerAccount);
});

test.afterEach(async () => {
  // A page left open keeps asking the server (notifications, lists) and the per-person limit answers 429.
  await Promise.all(contexts.splice(0).map((c) => c.close().catch(() => undefined)));
});

test.beforeEach(() => {
  test.skip(!planB, "The server is on the wallet flow (money_flow != plan_b): the Plan B walk-through does not apply.");
});

test.afterAll(async () => {
  if (poster) await tidyE2eTasks(poster).catch(() => 0);
  if (worker) await tidyE2eTasks(worker).catch(() => 0);
  await Promise.all(contexts.map((c) => c.close()));
});

test("a. the worker adds Get paid details on the Money screen", async () => {
  const page = await open(workerAccount, "worker");
  await page.getByText("Wallet", { exact: true }).first().click();
  await expect(page.getByText("Each task is paid for on its own")).toBeVisible();
  const status = must(await worker<Mode>("getMoneyMode"), "getMoneyMode").payee?.status;
  if (status !== "active") {
    await page.getByText("Set up", { exact: true }).click();
    await page.getByLabel("Name as on your PAN").fill("Test Worker");
    await page.getByLabel("PAN", { exact: true }).fill("ABCPE1234F");
    await page.getByLabel("UPI ID").fill("success@razorpay");
    await page.getByRole("button", { name: "Save payout details" }).click();
    await expect(page.getByText("You are set up to get paid")).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
  }
  // On a computer the line is said once, in the "Where your money goes" card.
  await expect(page.locator("#walletCards").getByText(/Get paid is set up/)).toBeVisible();
  await expect(page.getByText(/Get paid is set up/).filter({ visible: true })).toHaveCount(1);
  expect(must(await worker<Mode>("getMoneyMode"), "getMoneyMode").payee?.status).toBe("active");
});

test("b+c. hire, pay on the Plan B sheet, held, start, proof, done, approve, released", async () => {
  const job = await offeredJob("planb happy path");
  const page = await open(posterAccount, "poster");

  // Hire through the screens: My Tasks -> the task -> the offer -> Choose this offer -> pay.
  await page.getByText("My Tasks", { exact: true }).first().click();
  await page.getByText(job.title, { exact: true }).filter({ visible: true }).first().click();
  await page.getByText(/Review the offer|Compare offers/).filter({ visible: true }).first().click();
  await page.getByText(/^Choose this offer ·/).filter({ visible: true }).first().click();
  await expect(page.getByText("How paying works").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Your money is held safely by TaskDrop.").first()).toBeVisible();
  // The hire question (plan 1.40 A): what is paid and what cancelling costs, then one Pay button.
  await page.getByText(/^Pay ₹[\d,.]+ to start$/).filter({ visible: true }).first().click();
  // Hire-and-pay is one confirm (review A6): the payment opens by itself; tap Pay only if it did not.
  const sheet = page.getByText("Test payment (staging)");
  if (!(await sheet.isVisible().catch(() => false))) {
    await sheet.waitFor({ state: "visible", timeout: 5_000 }).catch(async () => {
      await page.getByText(/^Pay ₹[\d,.]+$/).first().click();
    });
  }

  // Staging runs the simulated provider: the test-payment sheet, not Razorpay.
  await expect(page.getByText("Test payment (staging)")).toBeVisible({ timeout: 30_000 });
  await page.getByText(/\(test\)$/).click();

  // The task screen says where the money is once, as the work tracker's "Paid and held" step, now done.
  await expect(page.getByLabel(/^Paid and held, done/).filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 });
  const held = await hold(poster, job.taskId);
  expect(held?.status).toBe("held");
  expect(held?.charged_minor).toBe(Math.round(PRICE * 1.03));

  // Browser Back after paying goes to My Tasks, and no further Back brings back the pay screen or the old Compare
  // offers page of the paid task (recordings, 4 Dec 2026).
  await page.goBack();
  await expect(page).toHaveTitle("My tasks · TaskDrop");
  for (let i = 0; i < 4 && new URL(page.url()).pathname !== "/"; i += 1) {
    await page.goBack();
    await page.waitForTimeout(1_000); // the app answers popstate after goBack returns
    await expect(page).toHaveTitle(/^(My tasks|Home) · TaskDrop$/);
    await expect(page.getByText(/^Choose this offer ·/).filter({ visible: true })).toHaveCount(0);
    await expect(page.getByText("How paying works").filter({ visible: true })).toHaveCount(0);
    await expect(page.getByText("Test payment (staging)").filter({ visible: true })).toHaveCount(0);
  }

  // The worker does the work (api), the poster approves on the screen.
  must(await worker("startTask", { taskId: job.taskId }), "startTask");
  must(await worker("submitProof", { taskId: job.taskId, summary: "Finished. Photos in the chat.", files: [] }), "submitProof");
  must(await worker("markWorkDone", { taskId: job.taskId }), "markWorkDone");

  await page.getByText("Home", { exact: true }).first().click();
  await page.getByText("My Tasks", { exact: true }).first().click();
  // A hired task is listed under "In progress"; the list opens on "Open", where only a stale copy still shows it.
  await page.getByText("In progress", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText(job.title, { exact: true }).filter({ visible: true }).first().click();
  // On a computer the row opens the review itself. Where a row button comes first, it can still say "Track the
  // work" (the list is kept from the first visit); every way leads to a release button.
  const release = page.getByText(/^(Confirm and release payment|Approve and release payment)$/).filter({ visible: true }).first();
  const rowButton = page.getByText(/^(Review the work and release|Track the work|Open the work page|Review the work)$/).filter({ visible: true }).first();
  await expect(release.or(rowButton).first()).toBeVisible();
  if (await rowButton.isVisible()) await rowButton.click();
  await release.click();
  await page.getByText("Yes, release payment").filter({ visible: true }).first().click({ timeout: 5_000 }).catch(() => undefined);

  // The app runs the release itself right after the tap: no settle from the test here.
  await expect.poll(async () => (await hold(poster, job.taskId))?.status, { timeout: 30_000, intervals: [2_000] }).toBe("released");
  const done = await holdReaches(poster, job.taskId, ["released"], posterToken);
  expect(done.release_minor ?? 0).toBeGreaterThan(0);

  // The worker's Money screen shows the release.
  const wpage = await open(workerAccount, "worker");
  await wpage.getByText("Wallet", { exact: true }).first().click();
  await expect(wpage.getByText("Sent to your bank or UPI").first()).toBeVisible({ timeout: 30_000 });
});

test("d. paid through the Razorpay webhook, cancel before the work starts: full refund", async () => {
  let job: Awaited<ReturnType<typeof offeredJob>>;
  if (WEBHOOK_SECRET) {
    job = await offeredJob("planb cancel before start");
    must(await poster("lockBid", { bidId: job.bidId }), "lockBid");
    await payByWebhook(job);
  } else {
    test.info().annotations.push({ type: "webhook-not-tested", description: "STAGING_RAZORPAY_WEBHOOK_SECRET is not set" });
    job = await paidAndHired("planb cancel before start");
  }
  must(await poster("cancelTask", { taskId: job.taskId, reason: "End-to-end test: cancel before start." }), "cancelTask");
  const h = await holdReaches(poster, job.taskId, ["refunded"], posterToken);
  expect(h.refund_minor).toBe(h.charged_minor);
  // Row A (1.19): deleting a paid task tells the poster the money is coming back.
  const notes = must(await poster<{ kind: string; task_id: string | null }[]>("listNotifications", { limit: 50 }), "listNotifications");
  expect(notes.some((n) => n.kind === "money_refunded" && n.task_id === job.taskId)).toBe(true);

  const page = await open(posterAccount, "poster");
  await page.getByText("Wallet", { exact: true }).first().click();
  // The money itself is checked above (refund_minor = charged_minor). PR 724 (rows H-J, 1 Dec): the Hire wallet shows
  // what is held now, and past payments and refunds are folded under one link.
  await page.getByRole("button", { name: "Past payments" }).first().click();
  await expect(page.getByText("Refunded to your card or UPI").first()).toBeVisible({ timeout: 30_000 });
});

test("e. cancel after the work started: 5% goes to the worker", async () => {
  const job = await paidAndHired("planb cancel after start");
  must(await worker("startTask", { taskId: job.taskId }), "startTask");
  must(await poster("cancelTask", { taskId: job.taskId, reason: "End-to-end test: cancel after start." }), "cancelTask");
  const h = await holdReaches(poster, job.taskId, ["split"], posterToken);
  expect(h.release_minor).toBe(Math.round(PRICE * FINE_PCT));
  expect(h.refund_minor).toBe(h.charged_minor - Math.round(PRICE * FINE_PCT));
  expect((await hold(worker, job.taskId))?.release_minor).toBe(Math.round(PRICE * FINE_PCT));

  const page = await open(workerAccount, "worker");
  await page.getByText("Wallet", { exact: true }).first().click();
  await expect(page.getByText("For your time (cancelled after start)").first()).toBeVisible({ timeout: 30_000 });
  void workerToken;
});

test("f. a dispute keeps the money held; approving over it is refused", async () => {
  const job = await paidAndHired("planb dispute");
  must(await worker("startTask", { taskId: job.taskId }), "startTask");
  must(await worker("submitProof", { taskId: job.taskId, summary: "Done as agreed.", files: [] }), "submitProof");
  must(await worker("markWorkDone", { taskId: job.taskId }), "markWorkDone");
  must(await poster("openDispute", { taskId: job.taskId, reason: "End-to-end test: the work was not what was agreed." }), "openDispute");

  const h = await hold(poster, job.taskId);
  expect(h?.status).toBe("held");
  expect((await poster("confirmRelease", { taskId: job.taskId })).ok).toBe(false);
  const detail = must(await poster<{ task: { status: string } }>("getTaskDetail", { taskId: job.taskId }), "getTaskDetail");
  expect(detail.task.status).toBe("DISPUTED");
  // Only an admin resolves it (admin_resolve_dispute): there is no seed admin, so that half is not covered here.
});

// Poster flow sweep (2 Dec 2026, migration 290): who hears what, through the real api.
type Note = { kind: string; task_id: string | null; title: string; body: string | null };
const notesFor = async (who: Call, taskId: string) =>
  must(await who<Note[]>("listNotifications", { limit: 200 }), "listNotifications").filter((n) => n.task_id === taskId);

test("g. paying tells the worker once and gives the poster a receipt; a price change reaches the poster", async () => {
  const job = await offeredJob("planb notices");
  // The worker changes the price before the hire: the poster hears the new price.
  must(await worker("updateBid", { bidId: job.bidId, priceMinor: PRICE + 1_000, timeLimitMinutes: 60, message: "I can do this today." }), "updateBid");
  await expect.poll(async () => (await notesFor(poster, job.taskId)).some((n) => n.kind === "quote" && /changed their offer/.test(n.title)), { timeout: 15_000 }).toBe(true);

  must(await poster("lockBid", { bidId: job.bidId, expectedPriceMinor: PRICE + 1_000 }), "lockBid");
  await payHold(job.taskId);
  const workerNotes = await notesFor(worker, job.taskId);
  expect(workerNotes.filter((n) => n.kind === "funded" || n.kind === "task_funded")).toHaveLength(1);
  expect(workerNotes.find((n) => n.kind === "funded")?.body ?? "").not.toMatch(/your payment/);
  expect((await notesFor(poster, job.taskId)).some((n) => n.kind === "payment_held")).toBe(true);
});

test("h. a worker leaving an unpaid hire still tells the poster; the hold ends unpaid", async () => {
  const job = await offeredJob("planb leave unpaid");
  must(await poster("lockBid", { bidId: job.bidId }), "lockBid");
  must(await worker("cancelTask", { taskId: job.taskId, reason: "End-to-end test: stepping off before payment." }), "cancelTask");
  expect((await hold(poster, job.taskId))?.status).toBe("expired");
  expect((await notesFor(poster, job.taskId)).some((n) => n.kind === "reopened")).toBe(true);
  // Paying for the ended hire is refused, so nothing can be charged for it.
  const out = await money(posterToken, { action: "checkout", taskId: job.taskId, returnUrl: `${SUPABASE_URL}/` });
  expect(out.error).toBeTruthy();
});
