// node --experimental-strip-types --test supabase/functions/_shared/spentCode.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { spentCodePatch } from "./spentCode.ts";

test("a spent code is expired and keeps the send limits", () => {
  const patch = spentCodePatch();
  assert.ok(new Date(patch.expires_at).getTime() < Date.now());
  // Housekeeping deletes rows a day past their time; this one must outlive the hourly count.
  assert.ok(new Date(patch.expires_at).getTime() > Date.now() - 60_000);
  assert.equal(patch.attempts, 0);
  // Only these two fields: the send count, the window and the last send time stay as they were.
  assert.deepEqual(Object.keys(patch).sort(), ["attempts", "expires_at"]);
});

test("phone-auth no longer deletes the code row on a wrong-guess cap or an expired code", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../phone-auth/index.ts", import.meta.url), "utf8");
  const verify = src.slice(src.indexOf('body.action === "verify"'));
  const before = verify.slice(0, verify.indexOf("codeMatches("));
  assert.doesNotMatch(before, /auth_codes"\)\.delete\(\)/);
  assert.match(before, /spentCodePatch\(\)/);
});
