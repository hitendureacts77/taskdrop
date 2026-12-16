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

let ok = false;
if (!token) {
  console.log(`[sourcemaps] ${tokenName} is not set; nothing uploaded to ${org}.`);
} else {
  const cli = join("node_modules", ".bin", process.platform === "win32" ? "sentry-cli.cmd" : "sentry-cli");
  const r = spawnSync(cli, ["sourcemaps", "upload", "--org", org, "--project", project, dist], {
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, SENTRY_AUTH_TOKEN: token },
  });
  ok = r.status === 0;
}

const found = existsSync(dist) ? maps(dist) : [];
for (const f of found) rmSync(f);
console.log(`[sourcemaps] removed ${found.length} .map file(s) from ${dist}`);
process.exit(ok ? 0 : 1);
