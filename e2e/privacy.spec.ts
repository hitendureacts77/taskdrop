import { expect, test, type Page } from "@playwright/test";
import { ASHA, closeWonPopup } from "./helpers";

/**
 * The sign-up notice and Account & settings, Privacy & data (migration 442). The server's side is tested in
 * supabase/tests/privacy_choices_442.test.sql; here its answers are stood in for, so no seed account's real choices,
 * nominee or payout details change.
 */
type Answer = { version: string; choice: string; at: string };

async function standIn(page: Page, consents: Record<string, Answer>) {
  const sent: { op: string; args: Record<string, unknown> }[] = [];
  const headers = { "access-control-allow-origin": "*" };
  let nominee: unknown = null;
  const answer = (op: string, args: Record<string, unknown>): unknown => {
    if (op === "recordConsent") {
      for (const n of args.notices as string[]) consents[n] = { version: String(args.version), choice: String(args.choice), at: new Date().toISOString() };
    }
    if (op === "setMyNominee") nominee = args.name ? { name: args.name, contact: args.contact, relation: args.relation || null } : null;
    if (op === "myDataCopy") return { profile: { name: "Asha" } };
    return op === "myNominee" ? nominee : op === "setMyNominee" ? null : consents;
  };
  const MINE = /^(myConsents|recordConsent|myNominee|setMyNominee|myDataCopy)$/;
  await page.route(/\/functions\/v1\/(api|money)(\/|\?|$)/, async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.fallback();
    const body = req.postDataJSON() as { op?: string; action?: string; args?: Record<string, unknown> & { calls?: { op: string; args?: Record<string, unknown> }[] } };
    if (body.action === "payout-remove") {
      sent.push({ op: body.action, args: {} });
      return route.fulfill({ status: 409, headers, json: { ok: false, error: "To keep your money safe, sign out and sign in again.", code: "SIGN_IN_AGAIN" } });
    }
    const path = new URL(req.url()).pathname.split("/").pop() ?? "";
    const op = body.op ?? path;
    if (MINE.test(op)) {
      sent.push({ op, args: body.args ?? {} });
      return route.fulfill({ headers, json: { ok: true, data: answer(op, body.args ?? {}) } });
    }
    const calls = body.args?.calls;
    if (calls?.some((c) => MINE.test(c.op))) {
      const res = await route.fetch();
      const got = (await res.json()) as { data?: unknown[] };
      if (Array.isArray(got.data)) got.data = got.data.map((r, i) => (MINE.test(calls[i]!.op) ? { ok: true, data: answer(calls[i]!.op, calls[i]!.args ?? {}) } : r));
      return route.fulfill({ response: res, json: got });
    }
    return route.fallback();
  });
  return sent;
}

test.use({ storageState: ASHA.state });

/** This device has not said yes yet. Once only: the answer given in the test must survive a reload. */
const forget = (page: Page) =>
  page.addInitScript(() => {
    if (sessionStorage.getItem("e2e.forgot")) return;
    sessionStorage.setItem("e2e.forgot", "1");
    Object.keys(localStorage).filter((k) => k.startsWith("taskdrop.noticeOk.")).forEach((k) => localStorage.removeItem(k));
  });

test("an account that has not agreed sees the notice, with both boxes unticked, and gets in only after ticking both", async ({ page }) => {
  const sent = await standIn(page, {});
  await forget(page);
  await page.goto("/");
  const data = page.getByRole("checkbox", { name: /^I agree to TaskDrop using my data/ });
  const terms = page.getByRole("checkbox", { name: /^I have read and accept the Terms/ });
  const go = page.getByRole("button", { name: "Agree and continue" });
  await expect(data).not.toBeChecked();
  await expect(terms).not.toBeChecked();
  await expect(go).toBeDisabled();
  await data.click();
  await expect(go).toBeDisabled();
  await page.screenshot({ path: test.info().outputPath("notice.png") });

  // The Terms can be read before answering, and Back returns to the question.
  await page.getByRole("link", { name: "Read the Terms" }).click();
  await expect(page.getByText("Terms of Service").first()).toBeVisible();
  await page.goBack();
  await data.click();
  await terms.click();
  await go.click();
  await expect(page.getByText("Money", { exact: true }).first()).toBeVisible();
  await expect(data).toHaveCount(0);
  const saved = sent.find((s) => s.op === "recordConsent" && (s.args.notices as string[]).includes("signup"))!;
  expect(saved.args).toMatchObject({ notices: ["signup", "terms"], choice: "agreed", channel: "web" });

  // Remembered on this device: not asked again.
  await page.reload();
  await expect(page.getByText("Money", { exact: true }).first()).toBeVisible();
  await expect(data).toHaveCount(0);
});

test("a server that cannot answer never locks anyone out", async ({ page }) => {
  await forget(page);
  await page.route(/myConsents/, (r) => r.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: { ok: false, error: { code: "X", message: "x" } } }));
  await page.goto("/");
  await expect(page.getByText("Money", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
});

test("a server that never answers does not leave an empty screen", async ({ page }) => {
  await forget(page);
  await page.route(/myConsents/, () => {}); // left hanging on purpose
  await page.goto("/");
  await expect(page.getByText("Money", { exact: true }).first()).toBeVisible({ timeout: 12_000 });
});

test("Privacy & data: crash reports, a copy of my data and a nominee", async ({ page }) => {
  const at = "2026-12-23T05:00:00.000Z";
  const sent = await standIn(page, { signup: { version: "2026-12-23", choice: "agreed", at }, terms: { version: "2026-12-23", choice: "agreed", at } });
  await closeWonPopup(page);
  await page.goto("/account/privacy");
  await expect(page.getByText("Agreed on 23 Dec 2026", { exact: false })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("privacy.png"), fullPage: true });

  await page.getByRole("button", { name: "Allow crash reports" }).click();
  await expect.poll(() => sent.filter((s) => s.op === "recordConsent").at(-1)?.args.choice).toBe("agreed");
  await page.getByRole("button", { name: "Essential only, no crash reports" }).click();
  await expect.poll(() => sent.filter((s) => s.op === "recordConsent").at(-1)?.args.choice).toBe("withdrawn");

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download: Download my data" }).click();
  expect((await download).suggestedFilename()).toBe("my-taskdrop-data.json");

  await page.getByLabel("Their name").fill("Sita Rao");
  await page.getByLabel("Their phone or email").fill("sita@example.com");
  await page.getByRole("button", { name: "Save nominee" }).click();
  await expect(page.getByText("Nominee saved")).toBeVisible();
  await page.getByRole("button", { name: "Remove nominee" }).click();
  await expect(page.getByRole("button", { name: "Remove nominee" })).toHaveCount(0);
});
