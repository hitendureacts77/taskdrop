import { expect, test, type Page } from "@playwright/test";
import { ASHA, answerConsent, closeStagingCard, sayAdult } from "./helpers";
import { NEW_DEVICE, WALK_SEEN_PREFIX } from "./freshBrowser";

/**
 * "How TaskDrop works" is the demo videos (components/DemoIntro.tsx) with a bar each for Hire, Earn and Map, on every screen width:
 * a phone-shaped column of at most 460 px in the middle of a dark page on desktop. Asha (a seed account, fake data)
 * opens it from the account menu and from Profile; it opens by itself once for each person on Home, never on the
 * sign-in page. The videos stream from the staging storage, so these tests need internet.
 */

const btn = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const title = (page: Page) => page.getByRole("heading", { name: "How TaskDrop works", exact: true });

const videoState = (page: Page) =>
  page.evaluate(() => {
    const v = document.querySelector("video");
    return v ? { src: v.currentSrc, t: v.currentTime } : null;
  });

async function home(page: Page) {
  await page.goto("/");
  await expect(page.getByText("Money", { exact: true }).first()).toBeVisible();
  await closeStagingCard(page);
  await page.getByText("Hire", { exact: true }).first().click();
}

/** The video the demo plays: its file, and that it really moves. */
async function expectPlaying(page: Page, file: RegExp) {
  await expect.poll(async () => (await videoState(page))?.src ?? "", { timeout: 20_000 }).toMatch(file);
  await page.evaluate(() => document.querySelector("video")?.play().catch(() => undefined));
  await expect.poll(async () => (await videoState(page))?.t ?? 0, { timeout: 20_000 }).toBeGreaterThan(0.5);
}

/** Skip and Continue lie fully inside the window; the column is at most 460 px wide and centred. */
async function expectColumn(page: Page) {
  const vp = page.viewportSize()!;
  const skip = (await btn(page, "Skip").boundingBox())!;
  const cont = (await btn(page, "Continue").boundingBox())!;
  for (const b of [skip, cont]) {
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(vp.width);
    expect(b.y + b.height).toBeLessThanOrEqual(vp.height);
  }
  const video = (await page.locator("video").first().boundingBox())!;
  expect(video.width).toBeLessThanOrEqual(460.5);
  expect(video.x).toBeGreaterThanOrEqual(0);
  expect(video.x + video.width).toBeLessThanOrEqual(vp.width);
  expect(Math.abs(video.x + video.width / 2 - vp.width / 2)).toBeLessThanOrEqual(2);
  // Continue sits under the phone, inside the same column.
  expect(cont.x).toBeGreaterThanOrEqual(video.x - 1);
  expect(cont.x + cont.width).toBeLessThanOrEqual(video.x + video.width + 1);
}

/** Skip goes straight back to the app: no start card. */
async function skipToApp(page: Page) {
  await btn(page, "Skip").click();
  await expect(title(page)).toHaveCount(0);
  await expect(btn(page, "Post your first task")).toHaveCount(0);
  await expect(page.getByText("Money", { exact: true }).first()).toBeVisible();
}

test.use({ storageState: ASHA.state });

test("the account menu plays the demo: the Hire video, Continue, then the Earn side", async ({ page }) => {
  await home(page);
  await page.getByLabel("Account menu").click();
  await page.getByText("How TaskDrop works", { exact: true }).click();
  await expect(title(page)).toBeVisible();
  await expectPlaying(page, /demo-hire-v\d+\.mp4/);
  await expectColumn(page);
  await btn(page, "Continue").click();
  await expect.poll(async () => (await videoState(page))?.t ?? 0, { timeout: 15_000 }).toBeGreaterThanOrEqual(5.6);
  await page.getByRole("tab", { name: "Earn side" }).click();
  await expectPlaying(page, /demo-earn-v\d+\.mp4/);
  await skipToApp(page);
});

test("Profile has How TaskDrop works, which plays the demo, and the old practice tour is gone", async ({ page }) => {
  await home(page);
  await page.getByLabel("Account menu").click();
  await expect(page.getByText("Take the app tour", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByText("Profile", { exact: true }).first().click();
  await page.getByText("How TaskDrop works", { exact: true }).first().click();
  await expectPlaying(page, /demo-hire-v\d+\.mp4/);
  await skipToApp(page);
});

test("Help & support: safety line, search and articles, Contact support, links in a short list, rarely used pages under More", async ({ page }) => {
  await home(page);
  await page.getByText("Profile", { exact: true }).first().click();
  await page.getByText("Help & support", { exact: true }).first().click();
  await expect(page.getByText("How can we help?", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("In danger right now?", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Search help articles")).toBeVisible();
  await expect(page.getByRole("button", { name: "Ask us in the app", exact: true })).toBeVisible();
  await expect(page.getByText("Terms of Service", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /^More/ }).click();
  for (const name of ["Copyright and takedowns", "Security reports and contact", "Terms of Service", "Privacy Policy"]) {
    await expect(page.getByRole("button", { name }).first()).toBeVisible();
  }
});

test("Home has the small Help improve TaskDrop card, and Suggest a feature opens the idea sheet", async ({ page }) => {
  await home(page);
  const card = page.getByText("Help improve TaskDrop", { exact: true }).first();
  await card.scrollIntoViewIfNeeded();
  await expect(card).toBeVisible();
  await page.getByRole("button", { name: "Suggest a feature", exact: true }).first().click();
  await expect(page.getByText("Suggest an idea").first()).toBeVisible();
});

test("an account's first time on a device: the demo opens once by itself on Home", async ({ page }) => {
  // This browser has Asha's sign-in but has never shown her the demo (the marks are cleared once).
  await page.addInitScript((prefix) => {
    if (!sessionStorage.getItem("wt-once")) {
      for (const k of Object.keys(localStorage)) if (k.startsWith(prefix)) localStorage.removeItem(k);
      // The guest on this device has seen it: an account still gets its own first time.
      localStorage.setItem(`${prefix}guest`, "1");
      sessionStorage.setItem("wt-once", "1");
    }
  }, WALK_SEEN_PREFIX);
  await page.goto("/");
  // The tester card comes first if this browser has not closed it; the demo follows on its own.
  const staging = btn(page, "Got it");
  await staging.or(title(page)).first().waitFor({ timeout: 30_000 });
  if (await staging.isVisible().catch(() => false)) await staging.click();
  await expect(title(page)).toBeVisible({ timeout: 15_000 });
  await skipToApp(page);
  await page.reload();
  await expect(page.getByText("Money", { exact: true }).first()).toBeVisible();
  await page.waitForTimeout(3000);
  await expect(title(page)).toHaveCount(0);
});

test.describe("a new device, signed out (owner, 27 Nov + 6 Dec: never on the sign-in page, once after Continue as guest)", { tag: "@smoke" }, () => {
  test.use({ storageState: NEW_DEVICE });

  test("the sign-in page does not show the demo; Continue as guest lands on Home and it opens once by itself", async ({ page }) => {
    await page.goto("/");
    await answerConsent(page);
    await expect(page.getByPlaceholder("98765 43210")).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(title(page)).toHaveCount(0);

    await page.getByRole("button", { name: /^(Look around first|Continue as guest)$/ }).first().click();
    await sayAdult(page);
    await expect(title(page)).toBeVisible({ timeout: 30_000 });
    await btn(page, "Skip").click();
    await expect(title(page)).toHaveCount(0);

    // A reload does not open it again.
    await page.reload();
    await page.waitForTimeout(3000);
    await expect(title(page)).toHaveCount(0);
  });
});
