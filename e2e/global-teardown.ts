import { spawnSync } from "node:child_process";

/**
 * Runs after every Playwright run, passed or failed (an npm "post" script is skipped when tests fail):
 * closes the "[e2e]" tasks the tests left OPEN (they would show in the public "Just posted" strip) and removes the
 * "[e2e]" alerts the tests left on the test accounts. Both do nothing without DATABASE_URL.
 */
export default function globalTeardown(): void {
  spawnSync(process.execPath, ["scripts/close-e2e-tasks.mjs"], { stdio: "inherit" });
  spawnSync(process.execPath, ["scripts/clear-e2e-notifications.mjs"], { stdio: "inherit" });
}
