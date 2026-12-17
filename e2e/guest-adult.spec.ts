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

// Shared links (H68 gap): a signed-out visitor who opens a task, profile or ideas link is asked before the page.
const TASK_ID = "3f2b8c1e-5d4a-4e6b-9a7c-1b2d3e4f5a6b";
const dialogBox = (page: Page) => page.getByRole("button", { name: "I am 18 or older", exact: true });

async function openLink(page: Page, path: string) {
  await page.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === "localhost" || host === "127.0.0.1" ? route.continue() : route.abort();
  });
  await page.goto(path);
}

for (const path of [`/task/${TASK_ID}`, `/profile/${TASK_ID}`, "/ideas"]) {
  test(`H68: a shared link ${path.replace(TASK_ID, "<id>")} asks once, then stays on that page`, async ({ page }) => {
    await openLink(page, path);
    await expect(question(page)).toBeVisible({ timeout: 30_000 });
    // Going back is the sign-in page, never the page itself.
    await page.getByRole("button", { name: "Go back", exact: true }).click();
    await expect(question(page)).toHaveCount(0);
    await expect(guestButton(page)).toBeVisible({ timeout: 30_000 });

    // Opened again: asked, answered, and the exact page they opened stays (not Home).
    await page.goto(path);
    await expect(question(page)).toBeVisible({ timeout: 30_000 });
    // The question sits over the consent bar on a fresh device, so it is answered first.
    await sayAdult(page);
    await answerConsent(page);
    await expect(question(page)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${path.replace(/\//g, "\\/")}$`));
    await expect(guestButton(page)).toHaveCount(0);

    // Answered on this device: not asked again, on this link or another.
    await page.reload();
    await page.waitForTimeout(3000);
    await expect(question(page)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${path.replace(/\//g, "\\/")}$`));
  });
}

test("H68: legal and help pages opened from a link are never asked", { tag: "@smoke" }, async ({ page }) => {
  for (const path of ["/terms", "/privacy", "/support"]) {
    await openLink(page, path);
    await answerConsent(page);
    await page.waitForTimeout(2500);
    await expect(question(page), path).toHaveCount(0);
    await expect(dialogBox(page), path).toHaveCount(0);
  }
});

test("H68: a shared link on a device that already answered opens straight, with no question", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("taskdrop.guest.adult.v1", "1"));
  await openLink(page, `/profile/${TASK_ID}`);
  await answerConsent(page);
  await page.waitForTimeout(3000);
  await expect(question(page)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`\\/profile\\/${TASK_ID}$`));
});

test("H68: a shared link on a device with an under-18 lock goes to the sign-in page, not the page", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("taskdrop.ageLock", JSON.stringify({ v: 1, at: "2026-12-16T00:00:00Z" })));
  await openLink(page, `/profile/${TASK_ID}`);
  await expect(guestButton(page)).toBeVisible({ timeout: 30_000 });
  await expect(question(page)).toHaveCount(0);
});
