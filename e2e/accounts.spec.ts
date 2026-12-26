import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { agreeToNotice, ANON_KEY, RAVI, SUPABASE_URL, accessToken, apiAs, closeStagingCard, continueAsGuest, expectSignedIn, must, openPhoneBox, tidyE2eTasks, typeTestCode } from "./helpers";

/**
 * Phase 4: sign-up and sign-in methods, on the web, against the cloud test project.
 *
 * Covers the owner-manual checks that need no Google account: a new phone sign-up that passes the age
 * gate, the under-18 refusal, a username + password set after sign-up and used to sign back in, and an old
 * account (Ravi) still signing in. Google needs a real Google login, so it stays a hand test (task 4.3/4.4).
 *
 * The new account is made with a random fake number and deleted at the end through the app's own
 * "delete my account" call, so a run leaves nothing behind.
 */

const randomPhone = () => `9991${String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0")}`;

/** Another device of the same account: a username sign-in made outside the page. */
async function passwordSession(request: APIRequestContext, username: string, password: string) {
  const res = await request.post(`${SUPABASE_URL}/functions/v1/password-auth`, { headers: { apikey: ANON_KEY }, data: { username, password } });
  const body = (await res.json()) as { access_token?: string; refresh_token?: string };
  expect(res.status(), "username sign-in").toBe(200);
  return { access_token: body.access_token!, refresh_token: body.refresh_token! };
}

/** Whether a device can still renew its sign-in, which an ended session cannot. A renewal replaces the refresh token. */
async function refresh(request: APIRequestContext, refreshToken: string) {
  const res = await request.post(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, { headers: { apikey: ANON_KEY }, data: { refresh_token: refreshToken } });
  const body = (await res.json().catch(() => ({}))) as { refresh_token?: string };
  return { ok: res.status() === 200, refresh_token: body.refresh_token ?? "" };
}

async function storedRefreshToken(page: Page): Promise<string> {
  const token = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("sb-") && k.endsWith("-auth-token"));
    return key ? (JSON.parse(localStorage.getItem(key) ?? "{}") as { refresh_token?: string }).refresh_token : undefined;
  });
  if (!token) throw new Error("No stored session: sign in first");
  return token;
}

async function askForCode(page: Page, phone: string) {
  await openPhoneBox(page);
  await page.getByPlaceholder("98765 43210").fill(phone);
  await page.getByText("Text me a code").click();
}

// The web build asks with three dropdowns (BirthDateField.web.tsx); their values are plain numbers ("6", not "06").
async function fillBirthDate(page: Page, day: string, month: string, year: string) {
  await page.getByLabel("Birth day").selectOption(day);
  await page.getByLabel("Birth month").selectOption(month);
  await page.getByLabel("Birth year").selectOption(year);
  await page.getByText("Text me a code").click();
}

test("a new phone number is asked its birth date, signs up, sets a username and password, and signs back in with them (Phase 4)", async ({ page, request }) => {
  const phone = randomPhone();
  const username = `e2e${phone.slice(4)}`;
  const password = `Pw-${phone}-ok`;

  const codeAt = Date.now();
  // Sign up: the number is new, so the birth date comes before any code; the app shows the test code and it is typed in.
  await askForCode(page, phone);
  await expect(page.getByText("New account").first()).toBeVisible();
  await fillBirthDate(page, "15", "6", "1995");
  await typeTestCode(page);
  // Everyone says yes to the sign-up notice once, before anything else (migration 442).
  await agreeToNotice(page, 20_000);

  // First-run setup in two steps (review fix I15/A3). 1 of 2, About you: name, a username made from the name (free), and a
  // referral code only behind the "Add it" link. The birth date was taken at sign-up, so it shows as saved.
  await expect(page.getByText("About you").first()).toBeVisible();
  await page.getByPlaceholder("Your name").fill("E2E Newcomer");
  await expect(page.getByPlaceholder("yourname")).toHaveValue("e2e_newcomer");
  await expect(page.getByPlaceholder("E.g. 7F3A9C21")).toHaveCount(0);
  await page.getByPlaceholder("yourname").fill(username);
  await expect(page.getByText("Free", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add a referral code" }).click();
  await expect(page.getByPlaceholder("E.g. 7F3A9C21")).toBeVisible();
  await page.getByText("Continue", { exact: true }).click();
  // 2 of 2, What brings you to TaskDrop?: Both is picked; skills are optional chips inside this step.
  await expect(page.getByText("What brings you to TaskDrop?").first()).toBeVisible();
  await page.getByText("Start using TaskDrop", { exact: true }).click();
  // A new customer gets "How staging works" (staging only), then the demo by itself (owner, 6 Dec 2026).
  await page.getByRole("button", { name: "Got it", exact: true }).click();
  await expect(page.getByRole("heading", { name: "How TaskDrop works", exact: true })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Skip", exact: true }).click();
  await expectSignedIn(page);
  // A small card under the hero offers it again (A4), and its X closes it for good.
  await expect(page.getByText("New here? How TaskDrop works")).toBeVisible();
  await page.getByRole("button", { name: "Close the How TaskDrop works card" }).click();
  await expect(page.getByText("New here? How TaskDrop works")).toHaveCount(0);

  // Set a password: Settings → Sign-in.
  await page.getByText("Settings", { exact: true }).first().click();
  await page.getByText("Sign-in", { exact: true }).first().click();
  await expect(page.getByText("Password sign-in")).toBeVisible();
  // A username alone is not a way to sign in: not ticked until there is a password.
  await expect(page.getByText("– Username and password")).toBeVisible();
  const boxes = page.locator('input[type="password"]');
  await boxes.nth(0).fill(password);
  await boxes.nth(1).fill(password);
  await page.getByText("Set password", { exact: true }).click();
  // The server's yes, and only then the tick.
  await expect(page.getByText(/^Password set(\. Other devices were signed out)?$/).first()).toBeVisible();
  await expect(page.getByText("✓ Username and password")).toBeVisible();

  // A second device, signed in to the same account.
  const other = await passwordSession(request, username, password);
  const here = await storedRefreshToken(page);

  // "Sign out on this device" ends this device's session and leaves the other one signed in.
  await page.getByText("Sign out on this device").click();
  await page.getByText("Sign out", { exact: true }).last().click();
  await expect(page.getByPlaceholder("98765 43210")).toBeVisible();
  await expect.poll(async () => (await refresh(request, here)).ok, { message: "this device's session has ended" }).toBe(false);
  const kept = await refresh(request, other.refresh_token);
  expect(kept.ok, "the other device is still signed in").toBe(true);

  // Sign back in with the username and password.
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(username);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).last().click();
  await expect(page.getByText("Money", { exact: true }).first()).toBeVisible();

  // "Sign out of all devices" still ends the other device's session too.
  await page.getByText("Settings", { exact: true }).first().click();
  await page.getByText("Sign-in", { exact: true }).first().click();
  await page.getByText("Sign out of all devices", { exact: true }).click();
  await page.getByText("Sign out everywhere", { exact: true }).click();
  await expect(page.getByPlaceholder("98765 43210")).toBeVisible();
  expect((await refresh(request, kept.refresh_token)).ok, "the other device is signed out").toBe(false);

  // Forgot password: a sign-in that is not a password (here the test code, the same kind of proof as WhatsApp) is asked
  // for a new password straight away, without the old one. The mark is what the "Use WhatsApp" button leaves.
  await page.getByRole("button", { name: "Forgot password?", exact: true }).click();
  await expect(page.getByText("Get back into your account")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Get back into your account")).toHaveCount(0);
  await page.waitForTimeout(Math.max(0, codeAt + 65_000 - Date.now())); // one code a minute for a number
  await askForCode(page, phone);
  await page.evaluate(() => sessionStorage.setItem("td:forgot-password", String(Date.now())));
  await typeTestCode(page);
  await expect(page.getByText("Choose a new password")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(`For @${username}`)).toBeVisible();
  const renewed = `${password}-renewed`;
  await page.locator('input[type="password"]').fill(renewed);
  await page.getByRole("button", { name: "Save and continue", exact: true }).click();
  await expect(page.getByText("Choose a new password")).toHaveCount(0);
  await expectSignedIn(page);

  // Clean up: the same call the Delete account button makes. Signing in with the new password proves it was saved.
  const call = apiAs(request, (await passwordSession(request, username, renewed)).access_token);
  must(await call("deleteMyAccount", { confirm: "DELETE MY ACCOUNT" }), "delete the e2e account");
});

/** A guest writes a remote request and presses "Post my task", which opens the sign-in sheet over Review (review A2). */
async function postAsGuest(page: Page, title: string) {
  await page.goto("/");
  await continueAsGuest(page);
  await page.goto("/post");
  await page.locator("textarea").first().fill("Translate a one page letter into Hindi, online");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  // The questions step is only there when the request has questions.
  const write = page.getByRole("button", { name: "Write my post", exact: true });
  const titleBox = page.getByLabel("Title", { exact: true });
  await write.or(titleBox).first().waitFor();
  if (await write.isVisible()) await write.click();
  await titleBox.fill(title);
  await page.getByRole("button", { name: "Continue", exact: true }).click(); // post
  await page.getByRole("button", { name: "Continue", exact: true }).click(); // when
  await page.locator('input[inputmode="numeric"], input[inputmode="decimal"]').first().fill("500");
  await page.getByRole("button", { name: /^Continue with/ }).click();
  // Remote needs no place; then straight to Review.
  await page.getByText("Remote / online", { exact: true }).first().click();
  await page.getByRole("button", { name: "Review and post", exact: true }).click();
  await page.getByRole("button", { name: "Post my task", exact: true }).click();
  await expect(page.getByText("Your task is ready. One step left.")).toBeVisible();
  // The task stays on the page behind the sheet.
  await expect(page.getByText(title, { exact: true }).first()).toBeAttached();
}

type Mine = { title: string; status: string }[];
type Me = { display_name: string; username: string | null; onboarded_at: string | null };

test("a guest who posts signs in on a sheet over Review, gets a username picked for them, and the post finishes; an account that has one finishes by itself", async ({ page, browser, request }) => {
  test.setTimeout(300_000);
  const phone = randomPhone();
  let username = "";
  // A made-up name with no real one behind it becomes plain "Neighbour" (no phone digits).
  const neighbour = "Neighbour";
  const first = `[e2e] quick new ${phone.slice(6)}`; // four digits: six read as a PIN code
  const second = `[e2e] quick again ${phone.slice(6)}`;
  let token = "";
  let codeAskedAt = 0;

  const titles = async () => must(await apiAs(request, token)<Mine>("listMyTasks"), "my tasks").map((t) => t.title);
  const me = async () => {
    const userId = (JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as { sub: string }).sub;
    return must(await apiAs(request, token)<Me>("getProfile", { userId }), "my profile");
  };

  try {
    // A new number: number, birth date and code on the sheet. No username page, no "About you": the post goes out by itself.
    await postAsGuest(page, first);
    await page.getByPlaceholder("98765 43210").fill(phone);
    await page.getByText("Text me a code").click();
    codeAskedAt = Date.now();
    await expect(page.getByText("No account uses this number yet", { exact: false })).toBeVisible();
    await fillBirthDate(page, "15", "6", "1995");
    await typeTestCode(page);
    await expect.poll(() => accessToken(page).then((x) => (token = x), () => ""), { timeout: 15_000 }).not.toBe("");
    await expect.poll(titles, { message: "the guest's post finished", timeout: 30_000 }).toContain(first);
    await expect(page.getByPlaceholder("yourname")).toHaveCount(0);
    await expect(page.getByPlaceholder("Your name")).toHaveCount(0);
    await closeStagingCard(page);
    const made = await me();
    expect(made.username, "a username picked for them, never from the phone").toMatch(/^neighbour_[0-9]{4}$/);
    username = made.username ?? "";
    expect(made.display_name, "no phone digits in the made-up name").toBe(neighbour);
    expect(made.onboarded_at, "the full setup is still offered later").toBeNull();

    // The same account, which now has a username and is not set up, comes back as a guest on a fresh browser.
    must(await apiAs(request, token)("updateProfile", { displayName: "New user" }), "put the placeholder name back");
    const context = await browser.newContext();
    try {
      const again = await context.newPage();
      // The first save of the name fails, so "Try again" is what finishes it.
      let refused = 0;
      await again.route(/\/functions\/v1\/api\/[a-z-]+\/updateProfile(\?|$)/, async (route) => {
        if (route.request().method() !== "POST" || refused > 0) return route.continue();
        refused += 1;
        await route.fulfill({
          status: 400,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ ok: false, error: { code: "E2E", message: "e2e: not saved" } }),
        });
      });
      await postAsGuest(again, second);
      // A code can be asked for once a minute per number.
      await again.waitForTimeout(Math.max(0, codeAskedAt + 65_000 - Date.now()));
      await again.getByPlaceholder("98765 43210").fill(phone);
      await again.getByText("Text me a code").click();
      await typeTestCode(again);
      await expect(again.getByText("Could not finish setup")).toBeVisible();
      await expect(again.getByPlaceholder("yourname")).toHaveCount(0);
      expect(await titles()).not.toContain(second);
      await again.getByRole("button", { name: "Try again", exact: true }).click();
      await expect.poll(titles, { message: "the second post finished", timeout: 30_000 }).toContain(second);
      await expect(again.getByText("Could not finish setup")).toHaveCount(0);
      await expect(again.getByPlaceholder("Your name")).toHaveCount(0);
      expect(refused).toBe(1);
      expect((await titles()).filter((t) => t === second), "posted once").toHaveLength(1);
      expect((await me()).display_name).toBe(neighbour);
    } finally {
      await context.close();
    }
  } finally {
    // Clean up: cancel the test's posts (an open task blocks deletion), then the Delete account button's call.
    if (token) {
      const call = apiAs(request, token);
      await tidyE2eTasks(call);
      const gone = await call("deleteMyAccount", { confirm: "DELETE MY ACCOUNT" });
      if (!gone.ok) console.log(`Not cleaned up: e2e account ${username} (${gone.error.message})`);
      expect(gone.ok, `delete the e2e account ${username}`).toBe(true);
    }
  }
});

test("a number whose birth date makes the person 17 is turned away, with no code and no account (Phase 4)", async ({ page }) => {
  // The web's year list starts at the latest year that can still be 18 (28 Nov 2026), so the youngest person it
  // can describe was born on 31 December of that year. The page's clock is held at 15 June, when that person is
  // 17 (on a real 31 December they would be 18, and the form could describe nobody younger).
  const year = new Date().getUTCFullYear();
  await page.clock.setFixedTime(new Date(Date.UTC(year, 5, 15, 12)));
  const youngestYear = String(year - 18);
  await askForCode(page, randomPhone());
  await expect(page.getByText("New account").first()).toBeVisible();
  // The first option is the word "Year"; the next is the newest year offered.
  await expect(page.getByLabel("Birth year").locator("option").nth(1)).toHaveText(youngestYear);
  await fillBirthDate(page, "31", "12", youngestYear);
  // The menu item only: the panel beside the desktop form also talks about money.
  await expect(page.getByText("Money", { exact: true })).toHaveCount(0);
  // Since the under-18 lock (PR 5a47bcec, 3 Dec) the refusal is AgeLocked: "TaskDrop is for adults only." + the age line.
  await expect(page.getByText(/You need to be 18 or older/)).toBeVisible();
  await expect(page.getByText(/adults only/)).toBeVisible();
});

test("an existing account signs in with its phone and lands on its own Money tab (Phase 4)", async ({ page }) => {
  await askForCode(page, RAVI.phone);
  await typeTestCode(page);
  await expect(page.getByText("Money", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
});

test("Supabase allows manual linking, so Account → Sign-in methods → Link Google can work (Phase 4, task 4.2)", async ({ browser, request }) => {
  const context = await browser.newContext({ storageState: "e2e/.auth/asha.json" });
  try {
    const page = await context.newPage();
    await page.goto("/");
    const token = await accessToken(page);
    // The same request the app's "Link Google" makes first. It only asks for the address of Google's sign-in
    // page; nothing is linked. With "Allow manual linking" off, Supabase refuses it.
    const res = await request.get(
      `${SUPABASE_URL}/auth/v1/user/identities/authorize?provider=google&skip_http_redirect=true&redirect_to=${encodeURIComponent("https://taskdrop.in")}`,
      { headers: { Authorization: `Bearer ${token}`, apikey: ANON_KEY } },
    );
    const body = (await res.json().catch(() => ({}))) as { url?: string; msg?: string; error_code?: string };
    // Not a failure of the code: the switch is the owner's (task 4.2). Say so instead of going red.
    test.skip(body.error_code === "manual_linking_disabled", "Supabase has 'Allow manual linking' off: Authentication → Sign In / Providers → Allow manual linking (owner manual 4.2)");
    expect(res.status()).toBe(200);
    expect(body.url ?? "").toContain("accounts.google.com");
  } finally {
    await context.close();
  }
});
