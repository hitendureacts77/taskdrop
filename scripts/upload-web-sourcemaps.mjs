/**
 * After `expo export -p web --source-maps`: send the web bundle's source maps to
 * Sentry so errors from taskdrop.in show readable stacks, then delete every .map
 * file so nobody can read the app's source from the site.
 *
 * The bundles carry Debug IDs (added by the Sentry Metro config), so Sentry
 * matches a crash to its map without a release name.
 *
 * The organisation follows the report address the build carries (scripts/lib/sentry-target.mjs): staging's EU
 * address needs SENTRY_AUTH_TOKEN_TASKDROP_EU, anything else SENTRY_AUTH_TOKEN_TASKDROP_USERAPP (or
 * SENTRY_AUTH_TOKEN), as a secret in the build environment, never an EXPO_PUBLIC_ name. Without it, or if the upload fails,
 * the maps are still deleted and this exits 1, which the build reports as a
 * warning: the site works either way.
 *
 *   node scripts/upload-web-sourcemaps.mjs [dist-dir]
 */
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { sentryUploadTarget } from "./lib/sentry-target.mjs";

const dist = resolve(process.argv[2] || "apps/mobile/dist");

function maps(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...maps(p));
    else if (e.name.endsWith(".map")) out.push(p);
  }
  return out;
}

const { org, project, tokenName, token } = sentryUploadTarget(process.env);

const found = existsSync(dist) ? maps(dist) : [];
let ok = false;
try {
  if (!found.length) {
    console.error("[sourcemaps] No source maps found in the export.");
  } else if (!token) {
    console.log(`[sourcemaps] ${tokenName} is not set; nothing uploaded to ${org}.`);
  } else {
    // npm can keep the SDK's CLI under apps/mobile or hoist it to the root.
    // Execute its JS entry directly so paths with spaces work without a shell.
    const mobile = createRequire(new URL("../apps/mobile/package.json", import.meta.url));
    const cli = mobile.resolve("@sentry/cli/bin/sentry-cli");
    const result = spawnSync(process.execPath, [
      cli, "sourcemaps", "upload", "--org", org, "--project", project,
      // The root service worker is emitted as plain JS outside Metro.
      "--ignore", "sw.js", "--strict", "--wait-for", "120", dist,
    ], { stdio: "inherit", env: { ...process.env, SENTRY_AUTH_TOKEN: token } });
    if (result.error) throw result.error;
    ok = result.status === 0;
    if (!ok) console.error(`[sourcemaps] CLI failed (${result.signal ?? result.status}).`);
  }
} catch (error) {
  console.error("[sourcemaps] Could not start the mobile workspace CLI:", error.code ?? error.name);
} finally {
  for (const f of found) rmSync(f);
  console.log(`[sourcemaps] removed ${found.length} .map file(s) from ${dist}`);
}
process.exitCode = ok ? 0 : 1;
