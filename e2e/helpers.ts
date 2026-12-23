import { existsSync, readFileSync } from "node:fs";
import { GUEST_WALK_SEEN, WALK_SEEN_PREFIX } from "./freshBrowser";
import { resolve } from "node:path";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

/** The seed accounts (supabase/seed/test_data.sql). Fake people, fake money. */
export const ASHA = { phone: "9990000001", label: "Asha (poster)", state: "e2e/.auth/asha.json" };
export const RAVI = { phone: "9990000002", label: "Ravi (worker)", state: "e2e/.auth/ravi.json" };
export const MEERA = { phone: "9990000003", label: "Meera (stranger)", state: "e2e/.auth/meera.json" };

function fromEnvFile(name: string): string {
  for (const f of ["apps/mobile/.env", "apps/mobile/.env.local"]) {
    const path = resolve(f);
    if (!existsSync(path)) continue;
    const line = readFileSync(path, "utf8").split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
    if (line) return line.slice(name.length + 1).trim().replace(/^["']|["']$/g, "");
  }
  return "";
}

const setting = (name: string) => process.env[name] || fromEnvFile(name);

/** The test project's URL and public (anon) key: the same two values the web build has. */
export const SUPABASE_URL = setting("EXPO_PUBLIC_SUPABASE_URL") || "https://wjxvingpfbfvkfqhrguj.supabase.co";
export const ANON_KEY = setting("EXPO_PUBLIC_SUPABASE_ANON_KEY");

if (!SUPABASE_URL.includes("wjxvingpfbfvkfqhrguj")) {
  // The tests create tasks and move fake money. Never let them run against anything else.
  throw new Error("The end-to-end tests only run against the cloud test project (wjxvingpfbfvkfqhrguj).");
}

/**
 * On the code screen of the test project: read the code the app shows in its "Test mode" box and type it
 * into the code field, the way a person would. The app no longer fills it in.
 */
export async function typeTestCode(page: Page, timeout = 15_000): Promise<void> {
  const code = (await page.getByTestId("dev-code").textContent({ timeout }))?.trim() ?? "";
  await page.getByLabel("Six-digit code").fill(code);
}

/**
 * Answers the consent bar (components/ConsentBanner.tsx) with "Essential only" when it shows. The answer is kept
 * in localStorage, so a saved sign-in made after this never shows the bar again.
 */
export async function answerConsent(page: Page): Promise<void> {
  const essential = page.getByRole("button", { name: /^Essential only/ });
  await essential.waitFor({ timeout: 5_000 }).then(
    () => essential.click(),
    () => undefined,
  );
  await expect(essential).toHaveCount(0);
}

/**
 * Says yes on the "Your data on TaskDrop" page (components/ConsentGate.tsx) when it shows, the way a person does. An
 * account answers it once per version of the notice, so for a seed account it usually does not show.
 */
export async function agreeToNotice(page: Page, timeout = 8_000): Promise<void> {
  const box = page.getByRole("checkbox", { name: /^I agree to TaskDrop using my data/ });
  if (!(await box.waitFor({ timeout }).then(() => true, () => false))) return;
  // On a fresh browser "How staging works" opens over the notice, sometimes a moment later: close it first.
  const staging = page.getByRole("button", { name: "Got it", exact: true });
  await staging.waitFor({ timeout: 4_000 }).then(() => staging.click(), () => undefined);
  await expect(staging).toHaveCount(0);
  await box.click();
  await page.getByRole("checkbox", { name: /^I have read and accept the Terms/ }).click();
  await page.getByRole("button", { name: "Agree and continue" }).click();
  await expect(box).toHaveCount(0);
}

/**
 * Opens the front door at the number box. Since 26 Nov the front door is the number box itself (sign-in first);
 * "Create my account" is still handled for a build that opens on the walkthrough. The number decides the door.
 */
export async function openPhoneBox(page: Page): Promise<void> {
  await page.goto("/");
  const phoneField = page.getByPlaceholder("98765 43210");
  const create = page.getByRole("button", { name: "Create my account" });
  await create.or(phoneField).first().waitFor();
  if (!(await phoneField.isVisible().catch(() => false))) await create.click();
  await phoneField.waitFor();
  // Answered here, on the front door: later a welcome sheet can cover the bar, and on a long form (About you) the
  // bar covers Continue. The answer is kept, so a saved sign-in made after this never shows it again.
  await answerConsent(page);
}

/**
 * Sign in through the real sign-in screen with a seed phone. The test project hands the code back
 * and the app shows it in a box to be typed (see typeTestCode). A code can be asked for once a minute
 * per number, so a refusal waits and tries again.
 */
export async function signInWithPhone(page: Page, phone: string): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    let cooldown = false;
    const watch = (r: { status(): number; url(): string }) => {
      if (r.url().includes("/functions/v1/phone-auth") && r.status() === 429) cooldown = true;
    };
    page.on("response", watch);
    await openPhoneBox(page);
    await page.getByPlaceholder("98765 43210").fill(phone);
    await page.getByText("Text me a code").click();
    // A refusal (the one-a-minute cooldown) shows no code box; the wait below then ends and it tries again.
    const typed = await typeTestCode(page, 10_000).then(() => true, () => false);
    if (typed) await agreeToNotice(page);
    // The menu item, exactly: the sign-in page itself says "money held until you approve".
    // On a fresh browser "How TaskDrop works" may already be open over the menu; closeStagingCard skips it.
    const signedIn = page.getByText("Money", { exact: true }).or(page.getByRole("heading", { name: "How TaskDrop works", exact: true })).first();
    await Promise.race([signedIn.waitFor({ timeout: 30_000 }).catch(() => null), page.waitForTimeout(30_000)]);
    page.off("response", watch);
    if (await signedIn.isVisible().catch(() => false)) {
      await closeStagingCard(page);
      return;
    }
    if (!cooldown || attempt === 3) break;
    await page.waitForTimeout(65_000);
  }
  throw new Error(`Could not sign in as ${phone}`);
}

/** The signed-in person's access token, from the app's own stored session. */
export async function accessToken(page: Page): Promise<string> {
  const raw = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("sb-") && k.endsWith("-auth-token"));
    return key ? localStorage.getItem(key) : null;
  });
  const token = raw ? (JSON.parse(raw) as { access_token?: string }).access_token : undefined;
  if (!token) throw new Error("No stored session: sign in first");
  return token;
}

export type ApiResult<T = unknown> = { ok: true; data: T } | { ok: false; error: { message: string; code: string } };

/** The ops that only read: asking again after a gateway timeout cannot do anything twice. */
const READS = /^(get|list|count|platform|search|can|my|is|age)/;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * One call to the app's single door, the `api` function, as a signed-in person, the way the web app makes it.
 *
 * A deploy takes the functions away for a few seconds and the gateway answers 502/503 (not our JSON). Such a
 * call never reached the function, so it is asked again, up to 4 times; a 504 is repeated for reads only.
 * If it still fails, the result is an ordinary `{ ok: false }` with the status, never a crash.
 */
export function apiAs(request: APIRequestContext, token: string) {
  return async function call<T = unknown>(op: string, args: Record<string, unknown> = {}): Promise<ApiResult<T>> {
    let last: ApiResult<T> = { ok: false, error: { code: "NO_REPLY", message: "no reply" } };
    for (let attempt = 0; attempt < 5; attempt++) {
      if (attempt > 0) await wait(attempt * 2000);
      const res = await request.post(`${SUPABASE_URL}/functions/v1/api`, {
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: ANON_KEY,
          "x-taskdrop-platform": "web",
          "x-taskdrop-app-version": "1.0.0",
        },
        data: { op, args },
      });
      const body = (await res.json().catch(() => null)) as ApiResult<T> | null;
      if (body && typeof body === "object" && "ok" in body) return body;
      const status = res.status();
      last = { ok: false, error: { code: `HTTP_${status}`, message: `the gateway answered ${status}, not the app's JSON` } };
      const blip = status === 502 || status === 503 || (status === 504 && READS.test(op));
      if (!blip) break;
    }
    return last;
  };
}

/**
 * Finish what a test run left half-way, so the admin's queues do not fill up with fake jobs: an open, locked
 * or started "[e2e" job is cancelled (the poster is refunded, less the fine once work started) and finished
 * work is approved. A dispute stays: only an admin can decide it.
 */
export async function tidyE2eTasks(call: ReturnType<typeof apiAs>): Promise<number> {
  const mine = await call<{ id: string; title: string; status: string }[]>("listMyTasks");
  if (!mine.ok || !Array.isArray(mine.data)) return 0;
  let n = 0;
  for (const t of mine.data) {
    if (!t.title.startsWith("[e2e")) continue;
    if (["OPEN", "LOCKED", "TASK_STARTED"].includes(t.status)) {
      const r = await call("cancelTask", { taskId: t.id, reason: "End-to-end test cleanup." });
      if (!r.ok) console.warn(`tidyE2eTasks: cancel of "${t.title}" was refused`);
      n++;
    } else if (t.status === "WORK_DONE") {
      await call("confirmRelease", { taskId: t.id });
      n++;
    }
  }
  await readE2eNotifications(call);
  return n;
}

/**
 * Test tasks send real notifications (and phone pushes) to the test accounts. Mark the ones about "[e2e"
 * tasks as read so a test run does not leave the bell lit for whoever signs in as that account next.
 */
async function readE2eNotifications(call: ReturnType<typeof apiAs>): Promise<void> {
  const list = await call<{ id: string; title: string; body: string | null; read_at: string | null }[]>("listNotifications", { limit: 200 });
  if (!list.ok || !Array.isArray(list.data)) return;
  const ids = list.data.filter((x) => !x.read_at && `${x.title} ${x.body ?? ""}`.includes("[e2e")).map((x) => x.id);
  if (ids.length) await call("markNotificationsRead", { ids });
}

/** Wait until the backend answers its uptime check (a deploy may be under way), so a run does not start into the gap. */
export async function waitForBackend(request: APIRequestContext, seconds = 90): Promise<void> {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const res = await request
      .post(`${SUPABASE_URL}/functions/v1/api`, {
        headers: { Authorization: `Bearer ${ANON_KEY}`, apikey: ANON_KEY },
        data: { op: "health" },
      })
      .catch(() => null);
    if (res?.status() === 200) return;
    if (Date.now() > until) throw new Error(`The backend did not answer its uptime check within ${seconds} s (status ${res?.status() ?? "none"}).`);
    await wait(3000);
  }
}

/** Unwrap a result that must have worked, with the server's own message if it did not. */
export function must<T>(r: ApiResult<T>, what: string): T {
  if (!r.ok) throw new Error(`${what}: ${r.error?.code ?? "?"} ${r.error?.message ?? "no message"}`);
  return r.data;
}

/** The feed's tab or side-menu item: "Explore" in Hire, "Find work" in Earn (a seed account's mode can be either). */
export const FEED_TAB = /^(Explore|Find work)$/;

/** Opens the feed (it opens on the map) from the bottom tabs (phone) or the side menu (desktop). */
export async function openFeedTab(page: Page): Promise<void> {
  await page.getByRole("tab", { name: FEED_TAB }).or(page.getByRole("link", { name: FEED_TAB })).filter({ visible: true }).first().click();
}

export async function expectSignedIn(page: Page) {
  await expect(page.getByText("Money", { exact: true }).first()).toBeVisible();
  await closeStagingCard(page);
}

/**
 * The seed accounts hire each other, so "You won the offer!" (plan 1.40 B) can open over any main page: close it, as a
 * person would, whenever it is in the way. Call it once on a page before using it.
 */
export async function closeWonPopup(page: Page): Promise<void> {
  const won = page.getByRole("dialog", { name: /^(You won the offer!|Your find was chosen!)$/ });
  await page.addLocatorHandler(won, () => won.getByText("Later", { exact: true }).click());
}

/**
 * A fresh browser, once signed in, is shown "How staging works" (components/StagingWelcome.tsx), which covers the
 * screen until it is closed. It may open a moment after the page, so wait a little for it. Closing it is kept in
 * the browser's storage: a saved sign-in made after this never shows it again. After it, "How TaskDrop works"
 * (the demo videos) opens once for each account on Home; it is skipped here too, and remembered. A browser that
 * already remembers an account's first time does not wait for it.
 */
export async function closeStagingCard(page: Page): Promise<void> {
  await closeWonPopup(page);
  const staging = page.getByRole("button", { name: "Got it", exact: true });
  await staging.waitFor({ timeout: 4_000 }).then(
    () => staging.click(),
    () => undefined,
  );
  await expect(staging).toHaveCount(0);
  const seen = await page.evaluate(
    ([prefix, guest]) => Object.keys(localStorage).some((k) => k.startsWith(prefix) && k !== guest),
    [WALK_SEEN_PREFIX, GUEST_WALK_SEEN],
  );
  const walk = page.getByRole("heading", { name: "How TaskDrop works", exact: true });
  const opened = await walk.waitFor({ timeout: seen ? 500 : 6_000 }).then(() => true, () => false);
  if (opened) {
    await page.getByRole("button", { name: "Skip", exact: true }).click();
    await expect(walk).toHaveCount(0);
  }
}

/** The one tap before guest mode, the first time on a device (H68). */
export async function sayAdult(page: Page): Promise<void> {
  await page.getByRole("button", { name: "I am 18 or older", exact: true }).click();
}

/**
 * A guest's way in since the sign-in-first front door (AccessScreen): the consent bar, then "Look around first" on the
 * picture (phone, review A5) or "Continue as guest" (desktop), then "I am 18 or older" (H68).
 * Leaves the page on the guest's Home.
 */
export async function continueAsGuest(page: Page): Promise<void> {
  await answerConsent(page);
  await page.getByRole("button", { name: /^(Look around first|Continue as guest)$/ }).first().click();
  await sayAdult(page);
  // A browser that already played the demo (e2e/freshBrowser.ts) goes straight to the guest's Home: the sign-in page is gone.
  await expect(page.getByPlaceholder("98765 43210")).toHaveCount(0);
}

/** The `money` Edge Function (checkout, sync, settle), as a signed-in person. */
export async function moneyCall(request: APIRequestContext, token: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await request.post(`${SUPABASE_URL}/functions/v1/money`, {
    headers: { Authorization: `Bearer ${token}`, apikey: ANON_KEY, "x-taskdrop-platform": "web", "x-taskdrop-app-version": "1.0.0" },
    data: body,
  });
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

/** Pay the hold on a locked task with the simulated test payment (the way planB.spec.ts does): pay per task is the only money flow. */
export async function payTaskHold(request: APIRequestContext, posterToken: string, taskId: string): Promise<void> {
  const out = await moneyCall(request, posterToken, { action: "checkout", taskId, returnUrl: `${SUPABASE_URL}/` });
  expect(out.error, `checkout: ${String(out.error)}`).toBeUndefined();
  const synced = await moneyCall(request, posterToken, { action: "sync", taskId, simulate: true });
  expect(synced.status, `sync: ${JSON.stringify(synced)}`).toBe("held");
}
