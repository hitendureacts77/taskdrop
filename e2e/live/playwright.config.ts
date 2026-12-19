import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "@playwright/test";

/**
 * Live money checks on STAGING (plan H11), run by hand, never in CI:
 *
 *   SECRETS_FILE="<path to .env.all-secrets>" npx playwright test -c e2e/live
 *
 * Unlike the main suite these pay a real Razorpay TEST-mode checkout (the demo bank, no card, no real money), so the
 * money-webhook function is reached by Razorpay itself, and the staging admin (admin.taskdrop.in) decides a dispute
 * signed in as test_admin. They read the staging test logins and the service key from the git-ignored secrets file
 * (scripts/test-logins.mjs keeps them there); nothing is printed. They refuse any project but the staging one.
 * No web server: the customer side goes through the api, the admin side is the deployed staging admin.
 */
const file = process.env.SECRETS_FILE || resolve(".env.all-secrets"); // run from the repo root
let raw = "";
try {
  raw = readFileSync(file, "utf8");
} catch {
  // No secrets file: every test skips with a reason (h11Money.live.ts).
}
const read = (k: string) => raw.match(new RegExp(`^${k}=(.*)$`, "m"))?.[1]?.trim().replace(/^"(.*)"$/, "$1") ?? "";
// Only the staging names (never the PROD_ ones). The two public values also feed e2e/helpers.ts.
for (const k of [
  "EXPO_PUBLIC_SUPABASE_URL",
  "EXPO_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "TEST_LOGIN_STAGING_POSTER_PASSWORD",
  "TEST_LOGIN_STAGING_WORKER_PASSWORD",
  "TEST_LOGIN_STAGING_ADMIN_PASSWORD",
]) {
  if (!process.env[k] && read(k)) process.env[k] = read(k);
}

export default defineConfig({
  testDir: ".",
  testMatch: /.*\.live\.ts/,
  timeout: 420_000,
  expect: { timeout: 20_000 },
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  outputDir: "../../test-results/live",
  use: { headless: true, screenshot: "only-on-failure", viewport: { width: 1280, height: 900 } },
});
