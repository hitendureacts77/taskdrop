import { test, expect, type Page } from "@playwright/test";
import { ASHA, FEED_TAB, continueAsGuest, expectSignedIn, openFeedTab } from "./helpers";
import { FRESH_BROWSER } from "./freshBrowser";

// The Explore tab opens on the full-screen map (plan D20, docs/design/map-tab/PLAN.md). This file runs in the
// desktop project only (see playwright.config.ts: the phone project runs ui.spec.ts alone).
// Assertions stay on the controls, never on the map tiles, which come from the network.

const showList = (page: Page) => page.getByRole("button", { name: "Show the list" });
const showMap = (page: Page) => page.getByRole("button", { name: "Show the map" });
const layerChip = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
// A person with no area yet sees this prompt in place of the chips.
const chooseArea = (page: Page) => page.getByRole("button", { name: "Choose your area" });
// Plan D23: the distance, pay, type of work and order are set in one Filters sheet.
const pickDistance = async (page: Page, km: number) => {
  await page.getByRole("button", { name: /^Filters/ }).first().click();
  await page.getByRole("button", { name: `${km} km`, exact: true }).last().click();
  await page.getByRole("button", { name: /^Show [0-9]+ |^No .* yet · Show anyway/ }).click();
};
// A guest (no area, location not allowed yet) is asked for location over the map when Explore opens
// (components/LocationPrompt.tsx); "Not now" puts it away, and the map takes the mouse again.
const notNow = async (page: Page) => {
  const button = page.getByRole("button", { name: "Not now", exact: true });
  await button.click();
  await expect(button).toHaveCount(0);
};

test.describe("signed in as the seed poster", () => {
  test.use({ storageState: ASHA.state });

  test("Explore opens on the map with the List control and the layer chips", async ({ page }) => {
    await page.goto("/");
    await expectSignedIn(page);
    await openFeedTab(page);
    await expect(showList(page)).toBeVisible();
    // The chips are drawn once the map has an area to centre on; until then the area prompt takes their place.
    await expect(layerChip(page, "Tasks").first().or(chooseArea(page))).toBeVisible();
    if (await chooseArea(page).isHidden()) {
      await expect(layerChip(page, "Workers")).toBeVisible();
      // The People layer was removed (task 1.21 row A, owner 27 Nov): the map is for work and helpers only.
      await expect(layerChip(page, "People")).toHaveCount(0);
    }
  });

  // Task 1.21 row A: a job pin says what the work is and what it pays, never who posted it. The poster shows on the
  // card a tap opens.
  test("job pins name the service and price, never the poster", async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto("/");
    await expectSignedIn(page);
    await page.getByLabel("Earn mode").first().click();
    await openFeedTab(page);
    await expect(showList(page)).toBeVisible();
    test.skip(await chooseArea(page).isVisible(), "this account has no area yet");
    const pins = page.getByRole("button", { name: /Tap to see the task$/ });
    await expect(pins.first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: /posted by/ })).toHaveCount(0);
  });

  test("the List and Map pills switch between the two views, both ways", async ({ page }) => {
    await page.goto("/");
    await expectSignedIn(page);
    await openFeedTab(page);
    await showList(page).click();
    await expect(showMap(page)).toBeVisible();
    await expect(showList(page)).toHaveCount(0);
    await showMap(page).click();
    await expect(showList(page)).toBeVisible();
    await expect(showMap(page)).toHaveCount(0);
  });

  test("the side menu stays next to the map on a wide screen", async ({ page }) => {
    await page.goto("/");
    await expectSignedIn(page);
    await openFeedTab(page);
    await expect(showList(page)).toBeVisible();
    // SideNav items are links (the phone's tab bar has none); "Help & support" is only in the side menu.
    await expect(page.getByRole("link", { name: FEED_TAB })).toBeVisible();
    await expect(page.getByRole("link", { name: "Help & support" })).toBeVisible();
  });

  test("the side panel hides and comes back on a wide screen", async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto("/");
    await expectSignedIn(page);
    await openFeedTab(page);
    await expect(showList(page)).toBeVisible();
    // Without an area there is no panel to hide.
    test.skip(await chooseArea(page).isVisible(), "this account has no area yet");
    const heading = page.getByRole("heading", { name: /near you/ });
    await expect(heading).toBeVisible();
    await page.getByRole("button", { name: "Hide the panel" }).click();
    await expect(page.getByRole("button", { name: "Show the panel" })).toBeVisible();
    await expect(heading).toBeHidden();
    await page.getByRole("button", { name: "Show the panel" }).click();
    await expect(heading).toBeVisible();
  });

  test("picking a distance in Filters updates the panel words", async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto("/");
    await expectSignedIn(page);
    await openFeedTab(page);
    await expect(showList(page)).toBeVisible();
    test.skip(await chooseArea(page).isVisible(), "this account has no area yet");
    await pickDistance(page, 25);
    await expect(page.getByText(/within 25 km/).filter({ visible: true }).first()).toBeVisible();
    // Picking a reach is not the person moving the map.
    await expect(page.getByRole("button", { name: "Search this area" })).toHaveCount(0);
  });

  // Plan 1.17 renamed the switch: All / Nearby / Remote ("From home" was its old name), titled "Remote work".
  test("the Remote switch shows only jobs with no pin, and All brings the rest back", async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto("/");
    await expectSignedIn(page);
    await page.getByLabel("Earn mode").first().click();
    await openFeedTab(page);
    await expect(showList(page)).toBeVisible();
    test.skip(await chooseArea(page).isVisible(), "this account has no area yet");
    await page.getByRole("button", { name: "Remote", exact: true }).first().click();
    await expect(page.getByRole("heading", { name: "Remote work" })).toBeVisible();
    // The panel's one shared count line (B170) says "N tasks you can do remotely"; the old "from anywhere" tail is gone.
    await expect(page.getByText(/you can do remotely/).first()).toBeVisible();
    await page.getByRole("button", { name: "All", exact: true }).first().click();
    await expect(page.getByRole("heading", { name: "Work near you" })).toBeVisible();
  });

  test("the Home search bar opens Explore as the list, not the map", async ({ page }) => {
    await page.goto("/");
    await expectSignedIn(page);
    // The search bar is on the Earn home (workers find jobs there), so flip the mode switch first.
    await page.getByLabel("Earn mode").first().click();
    // On a wide screen (this project is 1280 wide) the search is a box in the page header (D31): Enter with no
    // words opens Find work as the list with the cursor in its search box. The phone's pill opens it on a tap.
    await page.getByLabel("Search tasks").first().click();
    await page.keyboard.press("Enter");
    // Home passes focusSearch (no text yet): the list shows with its search box, and the map pill to go back.
    await expect(showMap(page)).toBeVisible();
    await expect(page.getByPlaceholder("E.g. data entry, logo design, home tutoring…")).toBeVisible();
    await expect(showList(page)).toHaveCount(0);
  });
});

test.describe("as a guest", { tag: "@smoke" }, () => {
  test.use({ storageState: FRESH_BROWSER });

  test("a guest sees the map and no People chip", async ({ page }) => {
    await page.goto("/");
    await continueAsGuest(page);
    await openFeedTab(page);
    await notNow(page);
    await expect(showList(page)).toBeVisible();
    await expect(layerChip(page, "People")).toHaveCount(0);
  });

  test.describe("who allowed location", () => {
    // A guest has no saved area: the map waits on "Turn on location to see what's around you". This one has said
    // yes to the browser, standing in Madhapur, so the map has a place to measure the reach from.
    test.use({ geolocation: { latitude: 17.4486, longitude: 78.3908 }, permissions: ["geolocation"] });

    test("a guest can change the reach and still sees the layer chips", async ({ page }) => {
      await page.setViewportSize({ width: 1400, height: 900 });
      await page.goto("/");
      await continueAsGuest(page);
      await openFeedTab(page);
      await expect(showList(page)).toBeVisible();
      await pickDistance(page, 50);
      await expect(page.getByText(/within 50 km/).filter({ visible: true }).first()).toBeVisible();
      // With a place, both the panel's "Show" switch and the chips row on the map carry the layer buttons (CI saw both).
      await expect(layerChip(page, "Tasks").first()).toBeVisible();
      await expect(layerChip(page, "Workers").first()).toBeVisible();
    });
  });
});

// D21 (docs/design/map-feel-d21/PLAN.md): the web map zooms like Google Maps. The wheel, a trackpad pinch
// (Ctrl + wheel) and a double-click zoom the MAP and never the page. Since D23 the map moves over the whole world.
// The map element carries data-zoom and data-centre for these checks; tiles are never asserted.
test.describe("D21: the map zooms like Google Maps (guest)", { tag: "@smoke" }, () => {
  test.use({ storageState: FRESH_BROWSER });

  // The visible map: Home keeps its own map hero mounted (hidden) behind the Explore tab.
  const glMap = (page: Page) => page.locator("[data-zoom]").filter({ visible: true }).first();
  const zoomOf = async (page: Page) => Number(await glMap(page).getAttribute("data-zoom"));
  const openMap = async (page: Page) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto("/");
    await continueAsGuest(page);
    await openFeedTab(page);
    await notNow(page);
    await expect(glMap(page)).toHaveAttribute("data-zoom", /\d/);
    // Remember whether the page let the browser handle the last wheel (it must not, over the map).
    await page.evaluate(() => {
      window.addEventListener("wheel", (e) => ((window as unknown as { lastWheelPrevented: boolean }).lastWheelPrevented = e.defaultPrevented));
    });
    const box = (await glMap(page).boundingBox())!;
    return { x: box.x + box.width * 0.7, y: box.y + box.height / 2 };
  };
  const settle = (page: Page) => page.waitForTimeout(900);
  const prevented = (page: Page) => page.evaluate(() => (window as unknown as { lastWheelPrevented?: boolean }).lastWheelPrevented);

  test("the mouse wheel zooms the map in and out, and the page does not get the wheel", async ({ page }) => {
    const at = await openMap(page);
    const before = await zoomOf(page);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, -400);
    await settle(page);
    const zoomedIn = await zoomOf(page);
    expect(zoomedIn).toBeGreaterThan(before);
    expect(await prevented(page)).toBe(true);
    await page.mouse.wheel(0, 400);
    await settle(page);
    expect(await zoomOf(page)).toBeLessThan(zoomedIn);
  });

  test("a trackpad pinch (Ctrl + wheel) zooms the map, not the browser page", async ({ page }) => {
    const at = await openMap(page);
    const before = await zoomOf(page);
    await page.mouse.move(at.x, at.y);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -200);
    await page.keyboard.up("Control");
    await settle(page);
    expect(await zoomOf(page)).toBeGreaterThan(before);
    // The browser's own zoom only happens when the page leaves Ctrl + wheel alone.
    expect(await prevented(page)).toBe(true);
  });

  test("a double-click zooms in one step", async ({ page }) => {
    const at = await openMap(page);
    const before = await zoomOf(page);
    await page.mouse.dblclick(at.x, at.y);
    await settle(page);
    expect(await zoomOf(page)).toBeGreaterThan(before + 0.5);
  });

  test("dragging far west goes past India (owner video, 9 Nov: move over the whole globe)", async ({ page }) => {
    const at = await openMap(page);
    for (let i = 0; i < 6; i++) {
      await page.mouse.move(at.x - 300, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x + 300, at.y, { steps: 8 });
      await page.mouse.up();
    }
    await settle(page);
    const [, lng] = (await glMap(page).getAttribute("data-centre"))!.split(",").map(Number);
    // The map used to stop at 58°E (INDIA_BOUNDS); now it carries on west.
    expect(lng).toBeLessThan(58);
  });

  test("the List view never shows an empty box at the top", async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto("/");
    await continueAsGuest(page);
    await openFeedTab(page);
    await notNow(page);
    await showList(page).click();
    // A guest with no area sees the one-line card; with an area, the map strip and its button.
    await expect(page.getByText("Set your area", { exact: true }).or(page.getByText("Open the map", { exact: true })).filter({ visible: true }).first()).toBeVisible({ timeout: 8000 });
  });
});
