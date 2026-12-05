import { test, expect, type Page } from "@playwright/test";
import { ASHA, expectSignedIn } from "./helpers";

// Task 1.21 row D: one Promotions screen. Tasks that can be promoted show as small cards (10 at a time, then "Show more"),
// and a tap on one opens the budget step. The list of promotable tasks is answered by the test, so paging is exact.

test.use({ storageState: ASHA.state });

const TOTAL = 25;
const shot = (page: Page, name: string) => (process.env.PROMO_SHOTS ? page.screenshot({ path: `${process.env.PROMO_SHOTS}/${name}.png` }) : Promise.resolve());

function fakePage(offset: number, limit: number) {
  const items = Array.from({ length: Math.min(limit, TOTAL - offset) }, (_, i) => {
    const n = offset + i + 1;
    const crew = n === 1;
    return {
      id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
      title: `Promote me ${n}`,
      category: "cleaning",
      kind: "request",
      benchmark_minor: 50000 + n * 100,
      status: "OPEN",
      quotes: 0,
      crew_id: crew ? "11111111-1111-4111-8111-111111111111" : null,
      filled: crew ? 1 : 0,
      wanted: crew ? 5 : 1,
    };
  });
  return { items, hasMore: offset + limit < TOTAL };
}

type Call = { op?: string; args?: { offset?: number; limit?: number; taskId?: string; calls?: Call[] } };

/** The made-up card a read of one task is asking about, if it is one of ours. */
const askedCard = (c: Call) => (c.op === "getTask" ? fakePage(0, TOTAL).items.find((i) => i.id === c.args?.taskId) : undefined);

async function mockPromotable(page: Page, calls: { offset: number; limit: number }[], empty = false) {
  await page.route("**/functions/v1/api**", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = JSON.parse(route.request().postData() || "{}") as Call;
    const reply = (data: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: true, data }) });
    // The budget step reads the picked task back. The cards exist only here, so that read is answered too,
    // whether it travels alone or in a batch with others (which still go to the server).
    if (askedCard(body)) return reply(askedCard(body));
    const batch = body.op === "batch" ? (body.args?.calls ?? []) : [];
    if (batch.some(askedCard)) {
      const response = await route.fetch();
      const json = (await response.json()) as { data: unknown[] };
      batch.forEach((c, i) => {
        if (askedCard(c)) json.data[i] = { ok: true, data: askedCard(c) };
      });
      return route.fulfill({ response, json });
    }
    if (body.op !== "promotableTasksPage") return route.fallback();
    const offset = body.args?.offset ?? 0;
    const limit = body.args?.limit ?? 10;
    calls.push({ offset, limit });
    await reply(empty ? { items: [], hasMore: false } : fakePage(offset, limit));
  });
}

async function openPromotions(page: Page) {
  // Promoting a task is the Hire side. Asha's account can also earn, and the app opens on Earn then.
  await page.addInitScript(() => localStorage.setItem("taskdrop.mode", "poster"));
  await page.goto("/");
  await expectSignedIn(page);
  // The side menu's items are links on a computer (desktop tidy, 28 Nov 2026).
  await page.getByRole("link", { name: "Profile", exact: true }).first().click();
  await expect(page.getByRole("button", { name: "Promote a request" })).toHaveCount(0);
  await page.getByRole("link", { name: "Promotions", exact: true }).first().click();
  await expect(page.getByText("PROMOTE A TASK")).toBeVisible();
}

/** The task cards live in the "Which task?" sheet, opened by the "Promote an existing task" button. */
async function openPicker(page: Page) {
  await page.getByRole("button", { name: "Promote an existing task" }).click();
  await expect(page.getByText("Which task?")).toBeVisible();
}

test("one Promotions screen: pick a task from small cards, 10 at a time", async ({ page }) => {
  const calls: { offset: number; limit: number }[] = [];
  await mockPromotable(page, calls);
  await openPromotions(page);
  await expect(page.getByText("YOUR PROMOTIONS")).toBeVisible();
  await openPicker(page);
  const cards = page.getByRole("button", { name: /^Promote Promote me/ });
  await expect(cards).toHaveCount(10);
  await expect(page.getByRole("button", { name: "Promote Promote me 1, 1 of 5 workers" })).toBeVisible();
  await expect(page.getByText("No worker yet").first()).toBeVisible();
  await shot(page, "after-picker");
  await page.getByRole("button", { name: "Show more" }).click();
  await expect(cards).toHaveCount(20);
  await page.getByRole("button", { name: "Show more" }).click();
  await expect(cards).toHaveCount(25);
  await expect(page.getByRole("button", { name: "Show more" })).toHaveCount(0);
  expect(calls.map((c) => c.offset)).toEqual([0, 10, 20]);
  // Choosing one closes the sheet and opens that task's page at "Promote my task" (no typing).
  await cards.nth(1).click();
  await expect(cards).toHaveCount(0);
  await expect(page.getByText("Which task?")).toHaveCount(0);
  await shot(page, "after-step");
});

test("nothing to promote says so and offers to post a task", async ({ page }) => {
  await mockPromotable(page, [], true);
  await openPromotions(page);
  await openPicker(page);
  await expect(page.getByText("Nothing to promote right now")).toBeVisible();
  // The sheet's own button comes last: on a computer the header has a "Post a task" button too.
  await expect(page.getByRole("button", { name: "Post a task" }).last()).toBeVisible();
  await shot(page, "after-empty");
});
