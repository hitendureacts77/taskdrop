import { test, expect, type APIRequestContext, type Browser } from "@playwright/test";
import { ASHA, accessToken, apiAs } from "./helpers";

/**
 * There is no wallet any more (migration 339): pay per task is the only money flow, and planB.spec.ts walks it end
 * to end (hire, pay, hold, start, proof, approve, cancel with the fine, dispute). What is left here is what older
 * apps may still ask: the wallet reads answer "nothing here", and every wallet action is refused in plain words.
 */

type Call = ReturnType<typeof apiAs>;

let call: Call;
const contexts: { close(): Promise<void> }[] = [];

async function session(browser: Browser, state: string, request: APIRequestContext): Promise<Call> {
  const context = await browser.newContext({ storageState: state });
  contexts.push(context);
  const page = await context.newPage();
  await page.goto("/");
  return apiAs(request, await accessToken(page));
}

test.beforeAll(async ({ browser, playwright }) => {
  call = await session(browser, ASHA.state, await playwright.request.newContext());
});

test.afterAll(async () => {
  await Promise.all(contexts.map((c) => c.close()));
});

test("the old wallet reads answer with nothing", async () => {
  const wallet = await call<{ balance_minor: number; clearing_minor: number; credits_minor: number }>("getWallet");
  expect(wallet.ok).toBe(true);
  if (wallet.ok) expect([wallet.data.balance_minor, wallet.data.clearing_minor, wallet.data.credits_minor]).toEqual([0, 0, 0]);
  for (const op of ["listWalletActivity", "listPayouts", "listPayoutDestinations"]) {
    const res = await call<unknown[]>(op);
    expect(res.ok, op).toBe(true);
    if (res.ok) expect(res.data, op).toEqual([]);
  }
  const settled = await call<number>("settleClearedEarnings");
  expect(settled.ok).toBe(true);
  if (settled.ok) expect(settled.data).toBe(0);
});

test("every wallet action is refused: there is no wallet any more", async () => {
  const id = "00000000-0000-0000-0000-000000000000";
  const asks: [string, Record<string, unknown>][] = [
    ["payTaskFromWallet", { taskId: id }],
    ["requestWithdrawal", { amountMinor: 10_000, destinationId: id }],
    ["cancelWithdrawal", { payoutId: id }],
    ["addPayoutDestination", { kind: "upi", upiId: "seed.e2e@okaxis", label: "e2e UPI" }],
    ["removePayoutDestination", { destinationId: id }],
    ["setDefaultPayoutDestination", { destinationId: id }],
  ];
  for (const [op, args] of asks) {
    const res = await call(op, args);
    expect(res.ok, op).toBe(false);
    expect(res.ok ? "" : res.error?.message ?? "", op).toMatch(/no wallet/i);
  }
});
