import { test, expect, type APIRequestContext, type Browser } from "@playwright/test";
import { ANON_KEY, SUPABASE_URL, apiAs, moneyCall, must, tidyE2eTasks } from "../helpers";

/**
 * H11 money tests, live on STAGING (see playwright.config.ts in this folder for how to run them).
 *
 *   1. A real Razorpay TEST-mode payment (the hosted checkout, the demo bank "Netbanking → PNB → Success") for a real
 *      hire. Nobody calls sync: the hold turns "held" only because Razorpay itself sent payment.captured / order.paid
 *      to the deployed money-webhook function and the signature matched. The event ids are Razorpay's own.
 *   2. The worker marks the work done, the customer opens a dispute, test_admin signs in to the staging admin
 *      (admin.taskdrop.in) and decides it: "The work stands" (release) on one job, "Refund" on the other.
 *   3. The money ends right for both sides: released → the worker's share is waiting in admin Payouts and the
 *      customer gets nothing back; refunded → the full charge goes back through Razorpay (a real test refund, which
 *      the signed-message tests in planB.spec.ts cannot do) and the worker gets nothing.
 *
 * The forged-signature (401) and replay (same event id, changes nothing) halves run on every merge in planB.spec.ts
 * test d, with the TEST webhook secret from CI.
 *
 * Test money only: the staging Razorpay account is in test mode, the people are the staging test logins.
 */

const STAGING_REF = "wjxvingpfbfvkfqhrguj";
const ADMIN_URL = process.env.H11_ADMIN_URL || "https://admin.taskdrop.in";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const PASSWORD = {
  test_poster: process.env.TEST_LOGIN_STAGING_POSTER_PASSWORD ?? "",
  test_worker: process.env.TEST_LOGIN_STAGING_WORKER_PASSWORD ?? "",
  test_admin: process.env.TEST_LOGIN_STAGING_ADMIN_PASSWORD ?? "",
};
const PRICE = 10_000; // ₹100 of test money

type Call = ReturnType<typeof apiAs>;
type Hold = { status: string; stuck: boolean; charged_minor: number; offer_minor: number; release_minor: number | null; refund_minor: number | null };

let request: APIRequestContext;
let poster: Call;
let worker: Call;
let posterToken = "";

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright }) => {
  test.skip(!SUPABASE_URL.includes(STAGING_REF), "these tests run on the staging project only");
  test.skip(!SERVICE || Object.values(PASSWORD).some((p) => !p), "the staging test logins or service key are not in SECRETS_FILE");
  request = await playwright.request.newContext();
  // A young account may post 5 tasks a day: the one of the pair that posted less today is the customer.
  const tokens = { test_poster: await signIn("test_poster"), test_worker: await signIn("test_worker") };
  const today = async (tk: string) => {
    const mine = await apiAs(request, tk)<{ created_at: string }[]>("listMyTasks");
    return mine.ok && Array.isArray(mine.data) ? mine.data.filter((t) => Date.parse(t.created_at) > Date.now() - 86_400_000).length : 0;
  };
  const swap = (await today(tokens.test_worker)) < (await today(tokens.test_poster));
  posterToken = swap ? tokens.test_worker : tokens.test_poster;
  const workerToken = swap ? tokens.test_poster : tokens.test_worker;
  poster = apiAs(request, posterToken);
  worker = apiAs(request, workerToken);
  const mode = must(await poster<{ flow: string; provider: string }>("getMoneyMode"), "getMoneyMode");
  expect(mode.flow).toBe("plan_b");
  expect(mode.provider, "these tests pay through Razorpay; staging is on the simulated provider").not.toBe("simulated");
  // The worker must be able to get paid, or the customer cannot pay (the screen waits for their UPI). Fake test values.
  const payee = must(await worker<{ payee: { status: string } | null }>("getMoneyMode"), "getMoneyMode").payee;
  if (payee?.status !== "active") {
    const out = await moneyCall(request, workerToken, {
      action: "payout-setup", name: swap ? "Test Poster" : "Test Worker", pan: swap ? "ABCPP1234F" : "ABCPE1234F", method: "upi", upi: "success@razorpay",
    });
    expect(String(out.status ?? out.error), "payout set-up").toBe("active");
  }
});

test.afterAll(async () => {
  if (poster) await tidyE2eTasks(poster).catch(() => 0);
  if (worker) await tidyE2eTasks(worker).catch(() => 0);
});

/** Username + password sign-in to the app (the password-auth function), as the app does. */
async function signIn(username: keyof typeof PASSWORD): Promise<string> {
  const res = await request.post(`${SUPABASE_URL}/functions/v1/password-auth`, {
    headers: { apikey: ANON_KEY, "Content-Type": "application/json" },
    data: { username, password: PASSWORD[username] },
  });
  const out = (await res.json().catch(() => ({}))) as { access_token?: string };
  expect(res.status(), `${username} signs in`).toBe(200);
  return out.access_token!;
}

/** Read-only service reads of the rows the api does not show (provider ids, webhook event ids, payouts). */
async function rows<T>(path: string): Promise<T[]> {
  const res = await request.get(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` } });
  expect(res.status(), `read ${path.split("?")[0]}`).toBe(200);
  return (await res.json()) as T[];
}

const hold = async (who: Call, taskId: string) => must(await who<Hold | null>("getTaskHold", { taskId }), "getTaskHold");

async function until<T>(what: string, fn: () => Promise<T | null | undefined | false>, ms = 120_000, every = 4_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, every));
  }
}

/** A posted [e2e] task with test_worker's offer chosen; the hold is open, waiting for the payment. */
async function hiredJob(title: string) {
  const task = must(
    await poster<{ id: string }>("createTask", {
      pillar: "services",
      title: `[e2e] ${title}`,
      description: "H11 live money test on staging (Razorpay test mode). Safe to ignore.",
      benchmarkMinor: PRICE,
      timeLimitMinutes: 60,
      kind: "request",
      assignmentMode: "bids",
    }),
    "createTask",
  );
  const bid = must(await worker<{ id: string }>("placeBid", { taskId: task.id, priceMinor: PRICE, timeLimitMinutes: 60, message: "I can do this today." }), "placeBid");
  must(await poster("lockBid", { bidId: bid.id }), "lockBid");
  return task.id;
}

/**
 * Pays the hold's Razorpay order on the hosted checkout the app opens (the `money` function's checkout page), in test
 * mode with the demo bank. Returns once Razorpay has said the payment went through; it does not tell our server.
 */
async function payOnRazorpay(browser: Browser, taskId: string): Promise<{ chargedMinor: number; orderId: string }> {
  const out = await moneyCall(request, posterToken, { action: "checkout", taskId, returnUrl: "https://taskdrop.in/" });
  expect(out.error, `checkout: ${String(out.error)}`).toBeUndefined();
  const html = String((out.checkout as { html?: string } | undefined)?.html ?? "");
  const orderId = /name="order_id" value="([^"]+)"/.exec(html)?.[1] ?? "";
  expect(orderId, "the checkout page carries a Razorpay order").toMatch(/^order_/);
  // Never pay a live checkout: the page must carry the TEST account's key.
  expect(/name="key_id" value="([^"]+)"/.exec(html)?.[1] ?? "", "the checkout uses a Razorpay TEST key").toMatch(/^rzp_test_/);
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    await page.setContent(html); // posts itself to Razorpay's hosted checkout
    await page.waitForURL(/razorpay\.com/, { timeout: 30_000 });
    const snap = (n: string) => page.screenshot({ path: test.info().outputPath(`checkout-${n}.png`) }).catch(() => undefined);
    await page.getByText("Contact Details").first().waitFor({ timeout: 30_000 });
    await page.getByText("Contact", { exact: true }).locator("xpath=following::input[1]").fill("9888000001"); // a fake seed number
    await page.getByText("Email", { exact: true }).locator("xpath=following::input[1]").fill("test-poster@taskdrop.test");
    await page.getByText("Netbanking", { exact: true }).first().click();
    await snap("1-netbanking");
    await page.getByText("State Bank of India", { exact: true }).first().click({ timeout: 15_000 }); // test mode: every bank is the demo bank
    await snap("2-bank");
    const popup = ctx.waitForEvent("page", { timeout: 30_000 }).catch(() => null);
    await page.getByRole("button", { name: /pay now/i }).first().click();
    const bank = await Promise.race([popup.then((p) => p ?? page), page.waitForURL(/bank|mock|demo/i, { timeout: 30_000 }).then(() => page).catch(() => page)]);
    await bank.getByText(/demo bank/i).first().waitFor({ timeout: 45_000 }).catch(async (e) => {
      await snap("3-no-bank");
      throw e;
    });
    await bank.getByRole("button", { name: /^success$/i }).first().click();
    await page.waitForTimeout(8_000); // Razorpay finishes and sends its webhooks
    await snap("4-after");
    return { chargedMinor: Number(out.chargedMinor), orderId };
  } finally {
    await ctx.close();
  }
}

type HoldRow = { id: string; status: string; provider: string; provider_order_id: string; provider_payment_id: string | null; paid_at: string | null };
type EventRow = { event_id: string; kind: string; received_at: string };

/** Paid on Razorpay, then held by Razorpay's own webhook (nobody calls sync). */
async function paidByRazorpayWebhook(browser: Browser, taskId: string) {
  const since = new Date(Date.now() - 5_000).toISOString();
  const { orderId, chargedMinor } = await payOnRazorpay(browser, taskId);
  const h = await until("the webhook holds the money", async () => {
    const r = (await rows<HoldRow>(`task_holds?select=id,status,provider,provider_order_id,provider_payment_id,paid_at&provider_order_id=eq.${orderId}`))[0];
    return r?.status === "held" ? r : null;
  });
  expect(h.provider_payment_id, "a real Razorpay payment id, not a made-up one").toMatch(/^pay_(?!e2e)/);
  const events = await rows<EventRow>(`money_webhook_events?select=event_id,kind,received_at&received_at=gte.${since}&order=received_at.asc`);
  const real = events.filter((e) => !e.event_id.startsWith("evt_e2e_") && /^(payment\.captured|order\.paid)$/.test(e.kind));
  expect(real.length, `Razorpay's own payment events reached money-webhook (${events.map((e) => e.kind).join(", ")})`).toBeGreaterThan(0);
  const first = Math.min(...real.map((e) => Date.parse(e.received_at)));
  // The hold was paid by the first of those messages (paid_at is written in the same transaction).
  expect(Math.abs(Date.parse(h.paid_at!) - first), "paid_at is the webhook's own moment").toBeLessThan(2_000);
  const view = await hold(poster, taskId);
  expect(view?.status).toBe("held");
  expect(view?.charged_minor).toBe(chargedMinor);
  // Razorpay sends two messages for one payment (payment.captured and order.paid): the second changes nothing, so
  // the customer is told once and the worker once.
  const notes = must(await poster<{ kind: string; task_id: string | null }[]>("listNotifications", { limit: 100 }), "listNotifications");
  expect(notes.filter((n) => n.task_id === taskId && n.kind === "payment_held"), "one payment_held notice").toHaveLength(1);
  test.info().annotations.push({ type: "webhook", description: `hold ${h.id}: held by ${real.map((e) => `${e.kind} ${e.event_id}`).join(" + ")}` });
  return h;
}

async function disputed(taskId: string) {
  must(await worker("startTask", { taskId }), "startTask");
  must(await worker("submitProof", { taskId, summary: "Done as agreed.", files: [] }), "submitProof");
  must(await worker("markWorkDone", { taskId }), "markWorkDone");
  must(await poster("openDispute", { taskId, reason: "H11 live test: the work was not what was agreed." }), "openDispute");
  expect(must(await poster<{ task: { status: string } }>("getTaskDetail", { taskId }), "getTaskDetail").task.status).toBe("DISPUTED");
  expect((await hold(poster, taskId))?.status).toBe("held");
}

/** test_admin decides the dispute on the staging admin's job page, through the Confirm box (word DECIDE). */
async function adminDecides(browser: Browser, taskId: string, outcome: "worker" | "poster") {
  const ctx = await browser.newContext({ baseURL: ADMIN_URL });
  try {
    // The panel's own username + password route sets the session cookies on this browser context.
    const login = await ctx.request.post("/api/auth/password", { data: { username: "test_admin", password: PASSWORD.test_admin } });
    expect(login.status(), "test_admin signs in to the staging admin").toBe(200);
    const page = await ctx.newPage();
    await page.goto(`/tasks/${taskId}`);
    const box = page.locator(".wp2-decide");
    await expect(box, "the job page offers the decision").toBeVisible({ timeout: 45_000 });
    await box.locator("label.wp2-opt").filter({ hasText: outcome === "worker" ? /The work stands/ : /^Refund / }).click();
    await box.getByRole("button", { name: "Confirm decision" }).click();
    const modal = page.locator(".v2-modal").last();
    await expect(modal).toBeVisible();
    await modal.locator('textarea[name="reason"]').fill(`H11 live test: ${outcome === "worker" ? "the work stands" : "refund the customer"}.`);
    await modal.locator("input.word").fill("DECIDE");
    // The toast can come and go before the box has closed: keep every one that shows (as the admin harness does).
    await page.evaluate(() => {
      const w = window as unknown as { __toasts: string[] };
      w.__toasts = [];
      new MutationObserver(() => {
        for (const el of Array.from(document.querySelectorAll(".v2-toast"))) {
          const t = `${el.classList.contains("bad") ? "BAD:" : ""}${(el as HTMLElement).innerText}`;
          if (!w.__toasts.includes(t)) w.__toasts.push(t);
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await modal.locator('.mf button[type="submit"]').click();
    await expect(modal).toBeHidden({ timeout: 90_000 });
    const toasts = await until("the decision's toast", async () => {
      const t = await page.evaluate(() => (window as unknown as { __toasts: string[] }).__toasts).catch(() => [] as string[]);
      return t.length ? t : null;
    }, 30_000, 500);
    expect(toasts.filter((t) => t.startsWith("BAD:")), "no error toast").toEqual([]);
  } finally {
    await ctx.close();
  }
}

test("dispute → admin releases: the worker's share is waiting in Payouts, the customer gets nothing back", async ({ browser }) => {
  const taskId = await hiredJob("h11 live dispute release");
  const paid = await paidByRazorpayWebhook(browser, taskId);
  await disputed(taskId);
  await adminDecides(browser, taskId, "worker");

  const h = await until("released", async () => {
    const v = await hold(poster, taskId);
    if (v?.stuck) throw new Error(`the release is stuck at ${v.status}`);
    if (v?.status === "released") return v;
    await moneyCall(request, posterToken, { action: "settle", taskId });
    return null;
  });
  expect(h.refund_minor ?? 0, "nothing back to the customer").toBe(0);
  expect(h.release_minor ?? 0).toBeGreaterThan(0);
  expect((await hold(worker, taskId))?.release_minor).toBe(h.release_minor);
  expect(must(await poster<{ task: { status: string } }>("getTaskDetail", { taskId }), "getTaskDetail").task.status).toBe("COMPLETED");
  const ledger = must(await worker<{ rows: { kind: string; task_id: string | null }[] }>("getMoneyLedger", { limit: 50 }), "getMoneyLedger");
  expect(ledger.rows.some((r) => r.kind === "released" && r.task_id === taskId), "the worker's money record has the release").toBe(true);
  // TaskDrop's account holds it; staff send the share by hand from admin Payouts.
  const payout = (await rows<{ amount_minor: number; status: string; kind: string }>(`worker_payouts?select=amount_minor,status,kind&hold_id=eq.${paid.id}`))[0];
  expect(payout?.amount_minor, "a payout row for the worker's share").toBe(h.release_minor);
  test.info().annotations.push({ type: "release", description: `task ${taskId}: hold released ${h.release_minor} of ${h.charged_minor}; payout ${payout?.kind} ${payout?.status}` });
});

test("dispute → admin refunds: the full charge goes back through Razorpay, the worker gets nothing", async ({ browser }) => {
  const taskId = await hiredJob("h11 live dispute refund");
  const paid = await paidByRazorpayWebhook(browser, taskId);
  await disputed(taskId);
  const since = new Date().toISOString();
  await adminDecides(browser, taskId, "poster");

  const h = await until("refunded", async () => {
    const v = await hold(poster, taskId);
    if (v?.stuck) throw new Error(`the refund is stuck at ${v.status}`);
    if (v?.status === "refunded") return v;
    await moneyCall(request, posterToken, { action: "settle", taskId });
    return null;
  }, 180_000, 5_000);
  expect(h.refund_minor, "everything paid comes back, service fee included").toBe(h.charged_minor);
  expect(h.release_minor ?? 0, "nothing to the worker").toBe(0);
  expect(must(await poster<{ task: { status: string } }>("getTaskDetail", { taskId }), "getTaskDetail").task.status).toBe("CANCELLED");
  expect(await rows(`worker_payouts?select=id&hold_id=eq.${paid.id}`), "no payout to the worker").toHaveLength(0);
  // Razorpay confirms the refund with its own signed message (no state change: the hold is already refunded).
  const refundEvent = await until("Razorpay's refund.processed reaches money-webhook", async () => {
    const ev = await rows<EventRow>(`money_webhook_events?select=event_id,kind,received_at&kind=eq.refund.processed&received_at=gte.${since}`);
    return ev[0] ?? null;
  }, 120_000, 5_000).catch(() => null);
  test.info().annotations.push({ type: "refund", description: `task ${taskId}: hold refunded ${h.refund_minor} of ${h.charged_minor}; refund.processed ${refundEvent ? refundEvent.event_id : "not seen within 2 min"}` });
});
