import { expect, test, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { answerConsent, continueAsGuest } from "./helpers";

/**
 * Full app review D15: the website installs like an app and shows an offline page.
 *
 *   - the service worker (/sw.js, apps/mobile/scripts/service-worker.mjs) takes over the page, keeps only the offline
 *     page and the app's own fingerprinted files, and answers a page that cannot load with "You're offline";
 *   - a new deploy (a new sw.js) reaches a tab that is already open: the new worker takes over and the old cache goes;
 *   - "Install TaskDrop" shows only when the browser offers to install, and never on an Android phone.
 *
 * Runs on the exported build (`npm run web:export`), served by e2e/serve-dist.mjs like the other specs.
 */
const SW_FILE = resolve("apps/mobile/dist/sw.js");

async function controlled(page: Page): Promise<string[]> {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 30_000 });
  return page.evaluate(() => caches.keys());
}

test("D15: the worker takes over, keeps only the shell, and an offline page load gets the offline page", async ({ page, context }) => {
  await page.goto("/");
  // The first load is the one that installs it; it claims the open page at once.
  const keys = await controlled(page);
  expect(keys).toHaveLength(1);
  expect(keys[0]).toMatch(/^taskdrop-shell-[0-9a-f]{16}$/);
  const kept = await page.evaluate(async (k) => (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname), keys[0]!);
  expect(kept).toContain("/offline.html");
  for (const p of kept) expect(p).toMatch(/^\/(offline\.html|icon-192\.png|_expo\/static\/.+|assets\/.+\.[0-9a-f]{32}(@\d+(\.\d+)?x)?\.\w+)$/);

  await context.setOffline(true);
  await page.goto("/wallet").catch(() => undefined);
  await expect(page.getByRole("heading", { name: "You're offline" })).toBeVisible();
  await expect(page.getByText("Your draft task is saved on this device. We'll reconnect when you're back.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await context.setOffline(false);
  // Back online, the offline page reloads itself and the same address loads the app again
  // (the page is never kept in the cache).
  await expect(page.getByRole("heading", { name: "You're offline" })).toBeHidden({ timeout: 60_000 });
});

test("D15: a new deploy reaches a tab that is already open", async ({ page }) => {
  await page.goto("/");
  const [before] = await controlled(page);
  const original = readFileSync(SW_FILE, "utf8");
  try {
    // A new deploy writes a new sw.js (its version is a hash of the build).
    writeFileSync(SW_FILE, original.replace(/const VERSION = "[0-9a-f]+";/, 'const VERSION = "0123456789abcdef";'));
    const changed = page.evaluate(() => new Promise<void>((done) => navigator.serviceWorker.addEventListener("controllerchange", () => done(), { once: true })));
    // What the browser does on its own on the next page load or check: ask for sw.js again.
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update());
    await changed;
    await expect.poll(() => page.evaluate(() => caches.keys())).toEqual(["taskdrop-shell-0123456789abcdef"]);
    expect(before).not.toBe("taskdrop-shell-0123456789abcdef");
  } finally {
    writeFileSync(SW_FILE, original);
  }
});

/** The browser's own install offer, as Chrome sends it when the site can be installed. */
async function offerInstall(page: Page): Promise<void> {
  await page.evaluate(() => {
    const e = new Event("beforeinstallprompt", { cancelable: true }) as Event & { prompt?: () => Promise<void>; userChoice?: Promise<unknown> };
    e.prompt = async () => {
      (window as unknown as { __prompted: boolean }).__prompted = true;
    };
    e.userChoice = Promise.resolve({ outcome: "dismissed" });
    window.dispatchEvent(e);
  });
}

test("D15: Install TaskDrop shows only once the browser offers it, and opens the browser's dialog", async ({ page }) => {
  await page.goto("/");
  await continueAsGuest(page);
  const card = page.getByTestId("install-card");
  await expect(page.getByText("Install TaskDrop")).toHaveCount(0);
  await offerInstall(page);
  await expect(card.first()).toBeVisible();
  await expect(card.first().getByText("Opens like an app, from your home screen")).toBeVisible();
  await card.first().getByRole("button", { name: "Install TaskDrop" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __prompted?: boolean }).__prompted === true)).toBe(true);
  // The browser lets an offer be used once: the card goes until it offers again.
  await expect(card).toHaveCount(0);
});

test.describe("on an Android phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  });
  test("D15: Android web never shows Install TaskDrop (the Get the app bar stays)", async ({ page }) => {
    await page.goto("/");
    await answerConsent(page);
    await offerInstall(page);
    await page.waitForTimeout(500);
    await expect(page.getByTestId("install-card")).toHaveCount(0);
  });
});
