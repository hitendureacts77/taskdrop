import { createHmac } from "node:crypto";
import { test, expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { ANON_KEY, ASHA, RAVI, SUPABASE_URL, accessToken, apiAs, closeStagingCard, must, tidyE2eTasks } from "./helpers";

/**
 * Plan B money (pay per task: the money is held until the poster approves), end to end on the staging project, no
 * real money. Pay per task is the only money flow. Staging runs either the SIMULATED provider (the test-payment sheet)
 * or current Plan B on the Razorpay TEST account (`taskdrop_account`, the owner's hand walks, 9 Dec 2026). On the
 * second a robot cannot finish Razorpay's checkout, so the tests pay with the signed "payment captured" message
 * Razorpay sends after a real payment (needs STAGING_RAZORPAY_WEBHOOK_SECRET).
 * For the same reason Razorpay refuses to refund those made-up payments: tests d and e then check the server's refund
 * amounts and that the hold stops "stuck" for staff, and skip the "Refunded" notice and lines.
 *
 * Driven through the screens: the worker's "Get paid" set-up, hiring, the test payment, the hold line, the
 * poster's approval, and the Money screen. Set-up steps (post, offer, start, proof) use the api; cancels and the
 * dispute use the api too, and the screens are asked what they show afterwards.
 * Admin resolution of a dispute, and a real Razorpay test checkout with its own webhooks and refund, are in
 * e2e/live/h11Money.live.ts (run by hand: npm run test:e2e:live).
 *
 * With STAGING_RAZORPAY_WEBHOOK_SECRET (the TEST account's webhook secret, a repository secret in CI) test d pays
 * through the `money-webhook` function with a signed message, the way Razorpay would; without it, d uses the
 * simulated test payment.
 */

type Call = ReturnType<typeof apiAs>;
type Mode = { flow: "plan_b"; provider: string; paused: boolean; payee: { status: string } | null };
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
const SENT_AT = Math.floor(Date.now() / 1000);

let request: APIRequestContext;
let poster: Call;
let worker: Call;
let posterToken = "";
let workerToken = "";
let posterAccount = ASHA;
/** money_provider on staging, read once (getMoneyMode). */
let provider = "simulated";
let workerAccount = RAVI;
const contexts: BrowserContext[] = [];
let browserRef: Browser;

async function open(who: typeof ASHA, mode: "poster" | "worker"): Promise<Page> {
  const context = await browserRef.newContext({ storageState: who.state, viewport: { width: 1280, height: 900 } });
  contexts.push(context);
  const page = await context.newPage();
  await page.addInitScript((m) => localStorage.setItem("taskdrop.mode", m), mode);
  await page.goto("/");
  await expect(page.getByText("Money", { exact: true }).first()).toBeVisible();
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

/**
 * A cancel's refund: on simulated it finishes. On Razorpay the test's payment was made up (a signed webhook, no real
 * checkout), so Razorpay refuses the refund and the hold stops at the asked step with stuck: true (staff get a
 * money_move_failed alert). Either way the amounts the tests check are the server's own decision.
 */
async function refundSettles(taskId: string, done: string, asked: string): Promise<Hold> {
  if (provider === "simulated") return holdReaches(poster, taskId, [done], posterToken);
  const until = Date.now() + 60_000;
  let h: Hold | null = null;
  while (Date.now() < until) {
    h = await hold(poster, taskId);
    if (h && (h.status === done || h.stuck)) break;
    await money(posterToken, { action: "settle", taskId });
    await new Promise((r) => setTimeout(r, 4000));
  }
  expect(h?.status === done || (h?.stuck === true && h.status === asked), `hold ended ${h?.status} (stuck: ${h?.stuck})`).toBe(true);
  if (h!.status !== done) test.info().annotations.push({ type: "refund-refused", description: `${provider}: Razorpay refused the refund of a made-up test payment` });
  return h!;
}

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

/**
 * The order a checkout opened: the simulated provider's is `sim_order_<hold>`; Razorpay's is in the checkout page it
 * returns (the hidden order_id field the page posts to Razorpay). Provider ids are never in the app's api.
 */
function orderIdOf(out: Record<string, unknown>): string {
  if (provider === "simulated") return `sim_order_${String(out.holdId)}`;
  const html = String((out.checkout as { html?: string } | undefined)?.html ?? "");
  const id = /name="order_id" value="([^"]+)"/.exec(html)?.[1];
  expect(id, "the Razorpay checkout page carries the order id").toBeTruthy();
  return id!;
}

const paymentIdOf = (out: Record<string, unknown>) => `pay_e2e_${String(out.holdId).replace(/-/g, "").slice(0, 20)}`;

/**
 * Pay the hold without a screen: the simulated test payment, the way the test sheet does, or on Razorpay the signed
 * "payment captured" message for the hold's own order (the server checks the signature and the amount).
 */
async function payHold(taskId: string) {
  const out = await money(posterToken, { action: "checkout", taskId, returnUrl: `${SUPABASE_URL}/` });
  expect(out.error, `checkout: ${String(out.error)}`).toBeUndefined();
  if (provider === "simulated") {
    const synced = await money(posterToken, { action: "sync", taskId, simulate: true });
    expect(synced.status, `sync: ${JSON.stringify(synced)}`).toBe("held");
    return;
  }
  expect(await webhookPaid(orderIdOf(out), paymentIdOf(out), Number(out.chargedMinor))).toBe(200);
  expect((await hold(poster, taskId))?.status).toBe("held");
}

/** A "payment captured" message to the money webhook, signed the way Razorpay signs it (or wrongly, with `key`). */
async function webhookPaid(orderId: string, paymentId: string, amountMinor: number, key = WEBHOOK_SECRET) {
  // Razorpay's own envelope (event, contains, created_at around the payment entity), as the real messages have it.
  const raw = JSON.stringify({
    entity: "event",
    event: "payment.captured",
    contains: ["payment"],
    payload: { payment: { entity: { id: paymentId, entity: "payment", amount: amountMinor, currency: "INR", status: "captured", order_id: orderId, method: "netbanking", captured: true } } },
    created_at: SENT_AT, // one value, so a replay is byte for byte the same message
  });
  const res = await request.post(`${SUPABASE_URL}/functions/v1/money-webhook`, {
    headers: { "Content-Type": "application/json", "x-razorpay-signature": createHmac("sha256", key).update(raw).digest("hex"), "x-razorpay-event-id": `evt_e2e_${paymentId}` },
    data: raw,
  });
  return res.status();
}

/**
 * The webhook path on a real hire: a forged message changes nothing, the signed one holds the money, and the same
 * message again does nothing more. The order id is the hold's own (orderIdOf).
 */
async function payByWebhook(job: { taskId: string }) {
  const out = await money(posterToken, { action: "checkout", taskId: job.taskId, returnUrl: `${SUPABASE_URL}/` });
  expect(out.error, `checkout: ${String(out.error)}`).toBeUndefined();
  const orderId = orderIdOf(out);
  const paymentId = paymentIdOf(out);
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
  expect(mode.flow).toBe("plan_b");
  provider = mode.provider;
  expect(["simulated", "taskdrop_account", "razorpay_route"]).toContain(provider);
  // On Razorpay the only way to pay without a person is the signed webhook: say so at once, not four minutes later.
  if (provider !== "simulated") expect(WEBHOOK_SECRET, `staging money_provider is ${provider}: set STAGING_RAZORPAY_WEBHOOK_SECRET`).not.toBe("");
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

test.afterAll(async () => {
  if (poster) await tidyE2eTasks(poster).catch(() => 0);
  if (worker) await tidyE2eTasks(worker).catch(() => 0);
  await Promise.all(contexts.map((c) => c.close()));
});

test("a. the worker adds Get paid details on the Money screen", async () => {
  const page = await open(workerAccount, "worker");
  await page.getByText("Money", { exact: true }).first().click();
  await expect(page.getByText("Each task is paid for on its own")).toBeVisible();
  const status = must(await worker<Mode>("getMoneyMode"), "getMoneyMode").payee?.status;
  if (status !== "active") {
    await page.getByText("Set up", { exact: true }).click();
    await page.getByLabel("Name on your bank account").fill("Test Worker");
    await page.getByLabel("I agree to TaskDrop using these details to pay me").click();
    await page.getByLabel("UPI ID").fill("success@razorpay");
    await page.getByRole("button", { name: "Save payout details" }).click();
    await expect(page.getByText("You are set up to get paid")).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
  }
  // On a computer the line is said once, in the "Where your money goes" card.
  await expect(page.locator("#moneyCards").getByText(/Get paid is set up/)).toBeVisible();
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
  // On Razorpay the checkout opens in a new tab inside that tap: listen before tapping.
  const checkoutTab = page.context().waitForEvent("page", { timeout: 20_000 }).catch(() => null);
  await page.getByText(/^Pay ₹[\d,.]+ to start$/).filter({ visible: true }).first().click();
  // Hire-and-pay is one confirm (review A6): the payment opens by itself; tap Pay only if it did not.
  const sheet = page.getByText("Test payment (staging)");
  const payButton = page.getByText(/^Pay ₹[\d,.]+$/).filter({ visible: true });
  const waitingForPayment = page.getByText("Waiting for your payment…").filter({ visible: true });
  // Test a set the worker up, so the poster must never be left waiting for their UPI (the 9 Dec hang: an account
  // saved under another provider was shown as set up; migration 376).
  const payeeWait = page.getByText(/^Waiting for .+ to add their UPI$/).filter({ visible: true });
  await expect(sheet.or(payButton).or(waitingForPayment).or(payeeWait).first()).toBeVisible({ timeout: 30_000 });
  await expect(payeeWait, "the worker set up Get paid in test a, so the poster can pay").toHaveCount(0);

  if (provider === "simulated") {
    if (!(await sheet.isVisible().catch(() => false))) {
      await sheet.waitFor({ state: "visible", timeout: 5_000 }).catch(async () => {
        await payButton.first().click();
      });
    }
    // The simulated provider: the test-payment sheet, not Razorpay.
    await expect(page.getByText("Test payment (staging)")).toBeVisible({ timeout: 30_000 });
    await page.getByText(/\(test\)$/).click();
  } else {
    // Razorpay's test checkout opened in its own tab and the screen waits for the money. A robot cannot finish that
    // checkout, so Razorpay's signed "payment captured" message is sent for the same order; the screen finds it.
    if (await payButton.first().isVisible().catch(() => false)) await payButton.first().click();
    await expect(waitingForPayment.first()).toBeVisible({ timeout: 30_000 });
    await payHold(job.taskId);
    await (await checkoutTab)?.close().catch(() => undefined);
  }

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

  // The worker's money record has the release, and their Money screen says TaskDrop sends the share (migration 341:
  // the money is in TaskDrop's account and the payout is sent from there; the old "Sent to your bank or UPI" is gone).
  const ledger = must(await worker<{ rows: { kind: string; task_id: string | null }[] }>("getMoneyLedger", { limit: 50 }), "getMoneyLedger");
  expect(ledger.rows.some((r) => r.kind === "released" && r.task_id === job.taskId), "a released row for this task").toBe(true);
  const wpage = await open(workerAccount, "worker");
  await wpage.getByText("Money", { exact: true }).first().click();
  await expect(wpage.getByText("Approved, TaskDrop sends your share").filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 });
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
  const h = await refundSettles(job.taskId, "refunded", "refund_asked");
  expect(h.refund_minor).toBe(h.charged_minor);
  if (h.status !== "refunded") return; // the notice and the "Refunded" line follow a refund that went through
  // Row A (1.19): deleting a paid task tells the poster the money is coming back.
  const notes = must(await poster<{ kind: string; task_id: string | null }[]>("listNotifications", { limit: 50 }), "listNotifications");
  expect(notes.some((n) => n.kind === "money_refunded" && n.task_id === job.taskId)).toBe(true);

  const page = await open(posterAccount, "poster");
  await page.getByText("Money", { exact: true }).first().click();
  // The money itself is checked above (refund_minor = charged_minor). PR 724 (rows H-J, 1 Dec): the Hire Money tab shows
  // what is held now, and past payments and refunds are folded under one link.
  await page.getByRole("button", { name: "Past payments" }).first().click();
  await expect(page.getByText("Refunded to your card or UPI").first()).toBeVisible({ timeout: 30_000 });
});

test("e. cancel after the work started: 5% goes to the worker", async () => {
  const job = await paidAndHired("planb cancel after start");
  must(await worker("startTask", { taskId: job.taskId }), "startTask");
  must(await poster("cancelTask", { taskId: job.taskId, reason: "End-to-end test: cancel after start." }), "cancelTask");
  const h = await refundSettles(job.taskId, "split", "split_asked");
  expect(h.release_minor).toBe(Math.round(PRICE * FINE_PCT));
  expect(h.refund_minor).toBe(h.charged_minor - Math.round(PRICE * FINE_PCT));
  expect((await hold(worker, job.taskId))?.release_minor).toBe(Math.round(PRICE * FINE_PCT));
  if (h.status !== "split") return; // a split sends the refund first; the worker's 5% line follows it

  const page = await open(workerAccount, "worker");
  await page.getByText("Money", { exact: true }).first().click();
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
  // Only an admin resolves it (admin_resolve_dispute): e2e/live/h11Money.live.ts decides it in the staging admin.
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
