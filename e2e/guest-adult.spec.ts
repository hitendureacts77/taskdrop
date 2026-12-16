import { expect, test, type Page } from "@playwright/test";
import { FRESH_BROWSER } from "./freshBrowser";
import { answerConsent, sayAdult } from "./helpers";

/**
 * H68 (owner decision 25): "I am 18 or older", one tap before guest mode, once on each device. Only the local build is
 * used (every other host is cut off), so nothing here depends on the test project.
 */
test.use({ storageState: FRESH_BROWSER });

const guestButton = (page: Page) => page.getByRole("button", { name: /^(Look around first|Continue as guest)$/ }).first();
const question = (page: Page) => page.getByText("Are you 18 or older?", { exact: true });
const phoneBox = (page: Page) => page.getByPlaceholder("98765 43210");

async function open(page: Page) {
  await page.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === "localhost" || host === "127.0.0.1" ? route.continue() : route.abort();
  });
  await page.goto("/");
  await answerConsent(page);
  await expect(guestButton(page)).toBeVisible({ timeout: 30_000 });
}

test("H68: a guest is asked once, and the answer is remembered on the device", { tag: "@smoke" }, async ({ page }) => {
  await open(page);

  // Going back stays on the sign-in page, where signing in is still possible; nothing is remembered.
  await guestButton(page).click();
  await expect(question(page)).toBeVisible();
  await page.getByRole("button", { name: "Go back", exact: true }).click();
  await expect(question(page)).toHaveCount(0);
  await expect(guestButton(page)).toBeVisible();

  // One tap and they are in.
  await guestButton(page).click();
  await sayAdult(page);
  await expect(question(page)).toHaveCount(0);
  await expect(guestButton(page)).toHaveCount(0);

  // Opened again: straight in, no question.
  await page.reload();
  await page.waitForTimeout(3000);
  await expect(question(page)).toHaveCount(0);
  await expect(guestButton(page)).toHaveCount(0);

  // Back on the sign-in page (signing in and out again clears the guest choice, not the answer): not asked twice.
  await page.evaluate(() => window.localStorage.removeItem("taskdrop.guest.v1"));
  await page.reload();
  await expect(guestButton(page)).toBeVisible({ timeout: 30_000 });
  await guestButton(page).click();
  await expect(guestButton(page)).toHaveCount(0);
  await expect(question(page)).toHaveCount(0);
});

test("H68: someone who was a guest before the question existed is asked too", async ({ page }) => {
  await page.addInitScript(() => {
    if (!window.localStorage.getItem("taskdrop.guest.adult.v1")) window.localStorage.setItem("taskdrop.guest.v1", "1");
  });
  await open(page);
  await guestButton(page).click();
  await expect(question(page)).toBeVisible();
});

test("H68: a device that gave an under-18 birth date is refused, not asked", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("taskdrop.ageLock", JSON.stringify({ v: 1, at: "2026-12-16T00:00:00Z" })));
  await open(page);
  await guestButton(page).click();
  await expect(page.getByText("You need to be 18 or older to use TaskDrop.")).toBeVisible();
  await expect(question(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "I am 18 or older", exact: true })).toHaveCount(0);
  await expect(phoneBox(page)).toHaveCount(0);
});
