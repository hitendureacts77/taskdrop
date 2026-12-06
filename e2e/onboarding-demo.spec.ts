import { expect, test, type Page } from "@playwright/test";
import { DEMO_SEEN_KEY, NEW_DEVICE } from "./freshBrowser";

/**
 * Plan 1.33: a brand-new phone-width device opens, after the splash, the Hire/Earn pick, then that side's demo video,
 * the map video and the start card. No sign-in is needed (fresh context, no saved state). The videos stream from the
 * staging storage, so these tests need internet; the offline test blocks them on purpose.
 */
test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  storageState: NEW_DEVICE,
});

const btn = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** Answers the consent bar when it shows (it can sit over the bottom of the screen). */
async function consent(page: Page) {
  const essential = page.getByRole("button", { name: /^Essential only/ });
  if (await essential.isVisible().catch(() => false)) await essential.click();
}

async function openPick(page: Page) {
  await page.goto("/");
  await expect(btn(page, "I want to earn")).toBeVisible({ timeout: 20_000 });
  await consent(page);
}

const videoState = (page: Page) =>
  page.evaluate(() => {
    const v = document.querySelector("video");
    return v ? { src: v.currentSrc, t: v.currentTime, paused: v.paused } : null;
  });

test("a new phone picks Earn, the video plays, Continue jumps ahead, Skip lands on the start card", async ({ page }) => {
  await openPick(page);
  await expect(page.getByText("Ask for anything. Someone gets it done for you.").first()).toBeVisible();
  await btn(page, "I want to earn").click();

  await expect.poll(async () => (await videoState(page))?.src ?? "", { timeout: 20_000 }).toMatch(/demo-earn-v2\.mp4/);
  // currentTime advances (muted autoplay is allowed in headless Chromium; nudge it if the browser held it back).
  await page.evaluate(() => document.querySelector("video")?.play().catch(() => undefined));
  await expect.poll(async () => (await videoState(page))?.t ?? 0, { timeout: 20_000 }).toBeGreaterThan(0.5);

  await btn(page, "Continue").click();
  await expect.poll(async () => (await videoState(page))?.t ?? 0, { timeout: 15_000 }).toBeGreaterThanOrEqual(14);

  await btn(page, "Skip").click();
  await expect(btn(page, "Find your first task")).toBeVisible({ timeout: 15_000 });
  await expect(btn(page, "Create my account")).toBeVisible();
  await expect(btn(page, "Look around first")).toBeVisible();

  // Look around first: into the app as a guest, on the Earn side.
  await btn(page, "Look around first").click();
  await expect(btn(page, "Find your first task")).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByText(/Earn|Find work|Explore/).first()).toBeVisible({ timeout: 20_000 });
});

test("with the videos blocked, the app draws the captions itself and Continue steps through them", async ({ page }) => {
  await page.route("**/app-media/**", (r) => r.abort());
  await openPick(page);
  await btn(page, "I want to hire").click();
  // No first frame within 8 s: the poster stage shows the caption of the first part.
  await expect(page.getByText("Ask for anything", { exact: true })).toBeVisible({ timeout: 20_000 });
  await btn(page, "Continue").click();
  await expect(page.getByText("A few quick taps", { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Ask for anything", { exact: true })).toHaveCount(0);
});

test("a second start on the same device goes to sign-in, not the pick", async ({ page }) => {
  await openPick(page);
  expect(await page.evaluate((k) => localStorage.getItem(k), DEMO_SEEN_KEY)).toBeTruthy();
  await page.goto("/");
  await expect(page.getByPlaceholder("98765 43210").or(btn(page, "Create my account")).first()).toBeVisible({ timeout: 20_000 });
  await expect(btn(page, "I want to earn")).toHaveCount(0);
});

test("\"I already have an account\" on the pick goes to sign-in", async ({ page }) => {
  await openPick(page);
  await btn(page, "I already have an account").click();
  await expect(page.getByPlaceholder("98765 43210").or(btn(page, "Create my account")).first()).toBeVisible({ timeout: 20_000 });
  await expect(btn(page, "I want to earn")).toHaveCount(0);
});
