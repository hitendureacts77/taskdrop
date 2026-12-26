import { test, expect, type Page } from "@playwright/test";
import { ASHA, expectSignedIn } from "./helpers";
import { FRESH_BROWSER } from "./freshBrowser";

// The screens, at desktop and phone sizes (see the two projects in playwright.config.ts).

type Call = { op?: string; args?: { calls?: Call[] } };

/** Answers one read with made-up data, whether it travels alone or in a batch (whose other reads still go to the server). */
async function answerOp(page: Page, op: string, data: unknown) {
  await page.route("**/functions/v1/api**", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = JSON.parse(route.request().postData() || "{}") as Call;
    if (body.op === op) {
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: true, data }) });
    }
    const calls = body.op === "batch" ? (body.args?.calls ?? []) : [];
    if (!calls.some((c) => c.op === op)) return route.fallback();
    const response = await route.fetch();
    const json = (await response.json()) as { data: unknown[] };
    calls.forEach((c, i) => {
      if (c.op === op) json.data[i] = { ok: true, data };
    });
    return route.fulfill({ response, json });
  });
}

test.describe("signed out", { tag: "@smoke" }, () => {
  test.use({ storageState: FRESH_BROWSER });

  test("the front door asks for a mobile number and offers Google and username", async ({ page }) => {
    await page.goto("/");
    // The front door is the number box itself: sign-in comes first, "How TaskDrop works" after it (task 1.19 row N).
    await expect(page.getByText("Text me a code")).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue with Google", exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Username", exact: true })).toBeVisible();
    await expect(page.getByText("Terms").first()).toBeVisible();
  });

  test("a number that is too short does not get a code", async ({ page }) => {
    await page.goto("/");
    await page.getByPlaceholder("98765 43210").fill("12345");
    const send = page.getByRole("button", { name: "Text me a code" });
    // A phone keeps the button off; desktop keeps it on, and a press only says what is missing.
    if (await send.isDisabled()) return;
    await send.click();
    await expect(page.getByText("Enter a 10-digit mobile number").first()).toBeVisible();
    await expect(page.getByText("Enter the code we just texted")).toHaveCount(0);
  });

  test("there is no staging ribbon on the front door, and the staging site asks search engines to stay out", async ({ page, request }) => {
    await page.goto("/");
    await expect(page.getByText("Staging: fake money and fake data")).toHaveCount(0);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    const robots = await request.get("/robots.txt");
    expect(await robots.text()).toMatch(/User-agent: \*\s+Disallow: \//);
  });

  test("the policy pages carry no staging box", async ({ page }) => {
    for (const name of ["terms", "privacy"]) {
      await page.goto(`/?page=${name}`);
      await expect(page.locator("body")).not.toContainText("Text me a code");
      await expect(page.getByText("staging copy of TaskDrop")).toHaveCount(0);
    }
  });

  test("the legal pages are public", async ({ page }) => {
    for (const name of ["terms", "privacy", "support", "refunds", "shipping", "contact-us"]) {
      await page.goto(`/?page=${name}`);
      await expect(page.locator("body")).not.toContainText("Text me a code");
    }
  });
});

test.describe("signed in as the seed poster", () => {
  test.use({ storageState: ASHA.state });

  test("home loads with the signed-in navigation and no crash", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");
    await expectSignedIn(page);
    expect(errors).toEqual([]);
  });

  test("reloading Settings keeps the signed-in account form open", async ({ page }) => {
    await page.goto("/");
    await expectSignedIn(page);
    if (page.viewportSize()!.width < 600) {
      await page.getByRole("tab", { name: "Profile" }).click();
      await page.getByText("Account & settings", { exact: true }).first().click();
    } else {
      await page.getByText("Settings", { exact: true }).first().click();
    }
    // On a phone the account form covers the tab bar, so Home is not a sign-in check here.
    const expectAccount = async () => {
      await expect(page).toHaveURL(/\/account$/);
      await expect(page.getByRole("textbox", { name: "Display name", exact: true })).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Username", exact: true })).toBeVisible();
    };
    await expectAccount();
    await page.reload();
    await expectAccount();
  });

  test("the Money tab shows money in rupees", async ({ page }) => {
    // The seed account can use both sides; this checks the Hire side.
    await page.addInitScript(() => localStorage.setItem("taskdrop.mode", "poster"));
    await page.goto("/");
    await expectSignedIn(page);
    await page.getByText("Money", { exact: true }).first().click();
    await expect(page.locator("body")).toContainText("₹", { timeout: 20_000 });
    // Plan B money flow (task 2.21): each task is paid for on its own and held by TaskDrop; there is no balance to
    // withdraw any more. The old Wallet look, now Money (28 Nov 2026, screens/MoneyScreen.tsx): what is held, then Transactions.
    // The computer says it under the page title; the phone says it under the two buttons.
    const phone = page.viewportSize()!.width < 600;
    const heldLine = phone ? /held by TaskDrop until you approve/ : /held by TaskDrop until the work is approved/;
    await expect(page.getByText(heldLine).first()).toBeVisible();
    // PR 761 (2 Dec): the poster's card leads with "Held safely by TaskDrop", never a spend total.
    await expect(page.getByText("Held safely by TaskDrop", { exact: true }).first()).toBeVisible();
    // PR 724 (rows H-J, 1 Dec): on the Hire side the transactions are folded under "Past payments".
    await page.getByRole("button", { name: "Past payments" }).first().click();
    await expect(page.getByText("Transactions", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Withdraw", { exact: true })).toHaveCount(0);
  });

  test("large amounts stay whole, on one line, on the Hire Money tab", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("taskdrop.mode", "poster"));
    // The seed account's amounts are small, so the money record is answered here with large ones. The Hire card
    // shows only what is held now (PR 761: never the poster's spend total), so the large figure is the held one.
    await answerOp(page, "getMoneyLedger", {
      rows: [],
      totals: { paid_minor: 98765400, released_minor: 0, refunded_minor: 0 },
      on_hold_for_me_minor: 0,
      my_money_held_minor: 1234567850,
    });
    await page.goto("/");
    await expectSignedIn(page);
    await page.getByText("Money", { exact: true }).first().click();
    for (const amount of ["₹1,23,45,678.50"]) {
      const figure = page.getByText(amount, { exact: true }).first();
      await expect(figure).toBeVisible({ timeout: 20_000 });
      const box = await figure.evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        size: parseFloat(getComputedStyle(el).fontSize),
        hidden: el.scrollWidth - el.clientWidth,
        right: el.getBoundingClientRect().right,
      }));
      expect(box.height, `${amount} is on one line`).toBeLessThan(box.size * 2);
      expect(box.hidden, `${amount} is not cut off`).toBeLessThanOrEqual(0);
      expect(box.right, `${amount} stays on the screen`).toBeLessThanOrEqual(page.viewportSize()!.width - 20);
    }
  });

  test("a task can be opened from the feed", async ({ page }) => {
    await page.goto("/");
    await expectSignedIn(page);
    // The feed tab: "Explore" in Hire and on the desktop side menu, "Find work" on the phone's Earn tabs (task 1.19).
    const feedTab = /^(Explore|Find work)$/;
    await page.getByRole("tab", { name: feedTab }).or(page.getByRole("link", { name: feedTab })).filter({ visible: true }).first().click();
    // The feed opens on the full-screen map; the list is one tap away (the "List" switch).
    await page.getByRole("button", { name: "Show the list" }).filter({ visible: true }).first().click();
    await expect(page.locator("body")).toContainText("₹", { timeout: 20_000 });
  });
});
