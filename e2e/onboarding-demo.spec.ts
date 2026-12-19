import { expect, test, type Page } from "@playwright/test";
import { GUEST_WALK_SEEN, NEW_DEVICE } from "./freshBrowser";
import { answerConsent, sayAdult } from "./helpers";

/**
 * Owner, 6 Dec 2026 (recording): a brand-new phone opens on the sign-in page, as it always did. "Look around first"
 * goes to Home and "How TaskDrop works" (the three demo videos, one named bar each: Hire, Earn, Map) opens there by itself, once;
 * the "?" opens the same thing. No "I want to hire / I want to earn" page before it and no start card after it.
 * The videos stream from the staging storage, so these tests need internet; the offline test blocks them on purpose.
 */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: NEW_DEVICE });

const btn = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const title = (page: Page) => page.getByRole("heading", { name: "How TaskDrop works", exact: true });

const videoState = (page: Page) =>
  page.evaluate(() => {
    const v = document.querySelector("video");
    return v ? { src: v.currentSrc, t: v.currentTime } : null;
  });

async function expectPlaying(page: Page, file: RegExp) {
  await expect.poll(async () => (await videoState(page))?.src ?? "", { timeout: 20_000 }).toMatch(file);
  await expect.poll(async () => (await videoState(page))?.t ?? 0, { timeout: 20_000 }).toBeGreaterThan(0.5);
}

/** A new phone: the splash, the sign-in page (never the demo), then "Look around first" and "I am 18 or older". */
async function enterAsGuest(page: Page) {
  await page.goto("/");
  await expect(btn(page, "Look around first").first()).toBeVisible({ timeout: 20_000 });
  await expect(btn(page, "I want to hire")).toHaveCount(0);
  await expect(title(page)).toHaveCount(0);
  await answerConsent(page);
  await btn(page, "Look around first").first().click();
  await sayAdult(page);
  const perms = btn(page, "Not now");
  await perms.or(title(page)).first().waitFor({ timeout: 30_000 });
  if (await perms.isVisible().catch(() => false)) await perms.click();
  await expect(title(page)).toBeVisible({ timeout: 15_000 });
}

test.beforeEach(async ({ page }) => {
  // The app handles rejections globally, so pageerror alone misses an interrupted video start.
  await page.addInitScript(() => {
    window.addEventListener("unhandledrejection", ({ reason }) => {
      if (reason?.name === "AbortError" && /play\(\)/.test(reason.message)) {
        document.documentElement.dataset.interruptedPlay = "yes";
      }
    });
  });
});

test.afterEach(async ({ page }) => {
  await page.waitForTimeout(100); // A rejected play() dispatches unhandledrejection on the next turn.
  expect(await page.locator("html").getAttribute("data-interrupted-play")).toBeNull();
});

test("Skip while the first clip is loading leaves no pending playback", async ({ page }) => {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/functions/v1/app-media/**", async (route) => {
    await wait;
    await route.abort().catch(() => undefined);
  });
  try {
    const requested = page.waitForRequest(/demo-hire-v\d+\.mp4/);
    await enterAsGuest(page);
    await requested;
    await btn(page, "Skip").click();
    await expect(title(page)).toHaveCount(0);
  } finally {
    release();
  }
});

test("a new phone: sign-in first, then as a guest the demo opens once, Skip is back on Home, and the ? plays it again", async ({ page }) => {
  const downloads = new Set<string>();
  page.on("request", (request) => {
    const clip = request.url().match(/demo-(hire|earn|map)-v\d+\.mp4/)?.[1];
    if (clip) downloads.add(clip);
  });
  await enterAsGuest(page);
  // Always Hire first, even though a new device starts on Earn.
  await expect(page.getByRole("tab", { name: /^(Hire side|Earn side|Map)$/ })).toHaveText(["Hire", "Earn", "Map"]);
  await expectPlaying(page, /demo-hire-v\d+\.mp4/);
  expect([...downloads]).toEqual(["hire"]);
  await btn(page, "Continue").click();
  await expect.poll(async () => (await videoState(page))?.t ?? 0, { timeout: 15_000 }).toBeGreaterThanOrEqual(6);

  await btn(page, "Skip").click();
  await expect(title(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign in" }).first()).toBeVisible();
  await expect(btn(page, "Post your first task")).toHaveCount(0);
  expect(await page.evaluate((k) => localStorage.getItem(k), GUEST_WALK_SEEN)).toBe("1");

  await page.getByText("Hire", { exact: true }).first().click();
  await expect(page.getByText("What do you need done?").first()).toBeVisible();
  // The "?" on the card: the same demo, playing from the start.
  await btn(page, "How TaskDrop works").first().click();
  await expect(title(page)).toBeVisible();
  await expectPlaying(page, /demo-hire-v\d+\.mp4/);
  await btn(page, "Skip").click();

  // A second start does not open it again.
  await page.reload();
  await page.waitForTimeout(4000);
  await expect(title(page)).toHaveCount(0);
});

test("Earn plays with the film caption strip cropped and the live caption below", async ({ page }) => {
  await enterAsGuest(page);
  await page.getByRole("tab", { name: "Earn side", exact: true }).click();
  await expectPlaying(page, /demo-earn-v4\.mp4/);
  const picture = await page.locator("video").evaluate((video) => {
    const rect = video.getBoundingClientRect();
    let frame = video.parentElement;
    while (frame && getComputedStyle(frame).overflow !== "hidden") frame = frame.parentElement;
    return { width: video.videoWidth, height: video.videoHeight, visibleRatio: frame && frame.getBoundingClientRect().height / rect.height };
  });
  expect(picture.width).toBe(720);
  expect(picture.height).toBe(1160);
  expect(picture.visibleRatio).toBeCloseTo(900 / 1160, 2);
  await expect(page.getByText("Find a task that fits", { exact: true })).toBeInViewport();
  await btn(page, "Continue").click();
  await expect(page.getByText("Name your price", { exact: true })).toBeInViewport();
});

test("the map video: Continue goes part by part to the end and never back to the start (owner, 7 Dec 2026)", async ({ page }) => {
  await enterAsGuest(page);
  for (const name of ["Hire side", "Earn side", "Map"]) await expect(page.getByRole("tab", { name, exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Map", exact: true }).click();
  await expectPlaying(page, /demo-map-v\d+\.mp4/);
  for (const [head, start] of [["Find your way back", 6], ["Tap a price", 11], ["Narrow your search", 17], ["Find a worker", 23]] as const) {
    await btn(page, "Continue").click();
    await expect(page.getByText(head, { exact: true })).toBeVisible();
    await expect.poll(async () => (await videoState(page))?.t ?? 0, { timeout: 15_000 }).toBeGreaterThan(start + 0.3);
    await page.waitForTimeout(700);
    expect((await videoState(page))!.t).toBeGreaterThan(start);
  }
  await btn(page, "Continue").click();
  await expect(title(page)).toHaveCount(0);
});

test("with the videos blocked, the app draws the captions itself; Continue runs through to Home on the side picked", async ({ page }) => {
  await page.route("**/app-media/**", (r) => r.abort());
  await enterAsGuest(page);
  await page.getByRole("tab", { name: "Hire side" }).click();
  await expect(page.getByText("What do you need?", { exact: true })).toBeVisible({ timeout: 20_000 });
  await btn(page, "Continue").click();
  await expect(page.getByText("Add a few details", { exact: true })).toBeVisible({ timeout: 10_000 });
  // 6 more parts of Hire, then 6 of Earn and 5 of the map; the parts also step on by themselves, so stop when it is done.
  for (let i = 0; i < 24 &&(await title(page).count()) > 0; i++) await btn(page, "Continue").click({ timeout: 3000 }).catch(() => undefined);
  await expect(title(page)).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByText("What do you need done?").first()).toBeVisible();
});

test("reduced motion shows chapter stills with the whole caption and Continue on a small phone", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 568 });
  await enterAsGuest(page);
  await expect(page.locator("video")).toHaveCount(0);
  await expect(page.getByText("What do you need?", { exact: true })).toBeInViewport();
  await expect(btn(page, "Continue")).toBeInViewport({ ratio: 1 });
  await btn(page, "Continue").click();
  await expect(page.getByText("Add a few details", { exact: true })).toBeInViewport();
  await expect(btn(page, "Continue")).toBeInViewport({ ratio: 1 });
});

test("a video that comes late (weak mobile data) takes over from the still pictures", async ({ page }) => {
  await page.route("**/functions/v1/app-media/**", async (r) => {
    await new Promise((ok) => setTimeout(ok, 11_000));
    await r.continue().catch(() => undefined);
  });
  await enterAsGuest(page);
  // Jump twice before the first frame arrives. Playback must pick up at this chapter.
  await btn(page, "Continue").click();
  await btn(page, "Continue").click();
  await expect(page.getByText("Set your budget", { exact: true })).toBeVisible();
  await expect.poll(async () => (await videoState(page))?.t ?? 0, { timeout: 45_000 }).toBeGreaterThan(0.5);
  expect((await videoState(page))!.t).toBeGreaterThanOrEqual(11);
  const t = (await videoState(page))!.t;
  await page.waitForTimeout(1500);
  expect((await videoState(page))!.t).toBeGreaterThan(t);
});
