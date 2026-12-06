import { expect, test, type Page } from "@playwright/test";
import { ASHA, answerConsent, closeStagingCard } from "./helpers";
import { DEMO_SEEN_KEY, NEW_DEVICE } from "./freshBrowser";

/**
 * Plan 1.33 + owner 6 Dec: "How TaskDrop works" is the onboarding demo video (components/DemoIntro.tsx) on every
 * screen width, in a phone-shaped column of at most 460 px in the middle of a dark page on desktop. Asha (a seed
 * account, fake data) replays it from the account menu and from Profile; a device that never played it opens the
 * Hire/Earn pick once by itself on Home. (The old five-screen walkthrough is gone.) The videos stream from the
 * staging storage, so these tests need internet.
 */

const btn = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const pickHire = (page: Page) => btn(page, "I want to hire");

const videoState = (page: Page) =>
  page.evaluate(() => {
    const v = document.querySelector("video");
    return v ? { src: v.currentSrc, t: v.currentTime } : null;
  });

async function home(page: Page) {
  await page.goto("/");
  await expect(page.getByText("Wallet").first()).toBeVisible();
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
  // The buttons sit over the video, so they are inside its column too.
  for (const b of [skip, cont]) {
    expect(b.x).toBeGreaterThanOrEqual(video.x - 1);
    expect(b.x + b.width).toBeLessThanOrEqual(video.x + video.width + 1);
  }
}

/** Plays the demo from the opened replay: the video, the column, Continue, then Skip to the start card, then Back to Home. */
async function walkReplay(page: Page, file: RegExp, cta: string) {
  await expectPlaying(page, file);
  await expectColumn(page);
  await btn(page, "Continue").click();
  await expect.poll(async () => (await videoState(page))?.t ?? 0, { timeout: 15_000 }).toBeGreaterThanOrEqual(5);
  await btn(page, "Skip").click();
  await expect(btn(page, cta)).toBeVisible({ timeout: 15_000 });
  // Signed in: there is no account to make.
  await expect(btn(page, "Create my account")).toHaveCount(0);
  await btn(page, "Back to Home").click();
  await expect(btn(page, cta)).toHaveCount(0);
  await expect(page.getByText("Wallet").first()).toBeVisible();
}

test.use({ storageState: ASHA.state });

test("the account menu plays the demo straight away: Hire video, then the Earn side", async ({ page }) => {
  await home(page);
  await page.getByLabel("Account menu").click();
  await page.getByText("How TaskDrop works", { exact: true }).click();
  // No pick on a replay: the Hire side's video starts at once.
  await expect(pickHire(page)).toHaveCount(0);
  await walkReplay(page, /demo-hire-v\d+\.mp4/, "Post your first task");

  await page.getByText("Earn", { exact: true }).first().click();
  await page.getByLabel("Account menu").click();
  await page.getByText("How TaskDrop works", { exact: true }).click();
  await walkReplay(page, /demo-earn-v\d+\.mp4/, "Find your first task");
});

test("Profile has How TaskDrop works, which plays the demo, and the old practice tour is gone", async ({ page }) => {
  await home(page);
  await page.getByLabel("Account menu").click();
  await expect(page.getByText("Take the app tour", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByText("Profile", { exact: true }).first().click();
  await page.getByText("How TaskDrop works", { exact: true }).first().click();
  await expect(pickHire(page)).toHaveCount(0);
  await walkReplay(page, /demo-hire-v\d+\.mp4/, "Post your first task");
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

test("signed in on a device that never played the demo, the pick opens once by itself on Home", async ({ page }) => {
  // This browser has Asha's sign-in but has never played the demo (the device mark is cleared once).
  await page.addInitScript((key) => {
    if (!sessionStorage.getItem("wt-once")) {
      localStorage.removeItem(key);
      sessionStorage.setItem("wt-once", "1");
    }
  }, DEMO_SEEN_KEY);
  await page.goto("/");
  // The tester card comes first if this browser has not closed it; the pick follows on its own.
  const staging = btn(page, "Got it");
  await staging.or(pickHire(page)).first().waitFor({ timeout: 30_000 });
  if (await staging.isVisible().catch(() => false)) await staging.click();
  await expect(pickHire(page)).toBeVisible({ timeout: 15_000 });
  await expect(btn(page, "I want to earn")).toBeVisible();
  await pickHire(page).click();
  await expectPlaying(page, /demo-hire-v\d+\.mp4/);
  await btn(page, "Skip").click();
  await expect(btn(page, "Post your first task")).toBeVisible({ timeout: 15_000 });
  await btn(page, "Back to Home").click();
  await expect(page.getByText("Wallet").first()).toBeVisible();
  await page.reload();
  await expect(page.getByText("Wallet").first()).toBeVisible();
  await page.waitForTimeout(3000);
  await expect(pickHire(page)).toHaveCount(0);
});

test.describe("a new device, signed out (owner, 27 Nov: never on the sign-in page, once after Continue as guest)", { tag: "@smoke" }, () => {
  test.use({ storageState: NEW_DEVICE });

  test("the sign-in page does not show the pick; Continue as guest lands on Home and it opens once by itself", async ({ page }) => {
    await page.goto("/");
    await answerConsent(page);
    await expect(page.getByPlaceholder("98765 43210")).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(pickHire(page)).toHaveCount(0);

    await page.getByRole("button", { name: /^(Look around first|Continue as guest)$/ }).first().click();
    await expect(pickHire(page)).toBeVisible({ timeout: 30_000 });
    await pickHire(page).click();
    await expectPlaying(page, /demo-hire-v\d+\.mp4/);
    await btn(page, "Skip").click();
    await expect(btn(page, "Post your first task")).toBeVisible({ timeout: 15_000 });
    // A guest is offered the account.
    await expect(btn(page, "Create my account")).toBeVisible();
    await btn(page, "Back to Home").click();
    await expect(pickHire(page)).toHaveCount(0);

    // A reload does not open it again.
    await page.reload();
    await page.waitForTimeout(3000);
    await expect(pickHire(page)).toHaveCount(0);
    await expect(btn(page, "Post your first task")).toHaveCount(0);
  });
});
