/**
 * Sign-in codes are stored as a keyed hash (H48).
 *
 *   node --experimental-strip-types supabase/functions/_shared/codeHash.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { codeMatches, hashCode } from "./codeHash.ts";
import { undoFailedSend } from "./smsUndo.ts";

let passed = 0;
const test = async (name: string, fn: () => unknown) => {
  await fn();
  passed++;
  console.log("ok -", name);
};

const KEY = "not-a-real-key";
const PHONE = "9000000001";

await test("the stored value does not hold the code, and depends on the phone and the key", async () => {
  const h = await hashCode(PHONE, "482913", KEY);
  assert.match(h, /^h1:[0-9a-f]{64}$/);
  assert.equal(await hashCode(PHONE, "482913", KEY), h);
  for (const other of [hashCode("9000000002", "482913", KEY), hashCode(PHONE, "482914", KEY), hashCode(PHONE, "482913", "other")]) {
    assert.notEqual(await other, h);
  }
  await assert.rejects(hashCode(PHONE, "482913", ""), /no server key/);
});

await test("only the right code for that phone matches", async () => {
  const h = await hashCode(PHONE, "482913", KEY);
  assert.equal(await codeMatches(h, PHONE, "482913", KEY), true);
  assert.equal(await codeMatches(h, PHONE, "482912", KEY), false);
  assert.equal(await codeMatches(h, "9000000002", "482913", KEY), false);
  // The stored text itself, read from a leaked row, signs nobody in.
  assert.equal(await codeMatches(h, PHONE, h, KEY), false);
  for (const bad of ["", "48291", "4829130", "undefined"]) assert.equal(await codeMatches(h, PHONE, bad, KEY), false);
});

await test("a code sent just before the deploy, stored as digits, still works", async () => {
  assert.equal(await codeMatches("482913", PHONE, "482913", KEY), true);
  assert.equal(await codeMatches("482913", PHONE, "482914", KEY), false);
  assert.equal(await codeMatches("", PHONE, "", KEY), false);
});

await test("a failed send gives the earlier code back, and it still matches", async () => {
  const now = Date.parse("2026-12-16T09:00:00Z");
  const prior = {
    code: await hashCode(PHONE, "111222", KEY), expires_at: new Date(now + 60_000).toISOString(), sends_in_window: 1,
    window_started_at: new Date(now - 120_000).toISOString(), last_sent_at: new Date(now - 120_000).toISOString(),
  };
  assert.equal(await codeMatches(undoFailedSend(prior, true, now, 60).code!, PHONE, "111222", KEY), true);
});

await test("phone-auth writes the hash, undoes by the hash and checks through codeMatches", () => {
  const src = readFileSync(new URL("../phone-auth/index.ts", import.meta.url), "utf8");
  assert.match(src, /code: codeHash,/);
  assert.match(src, /\.eq\("code", codeHash\)/);
  assert.match(src, /await codeMatches\(String\(row\.out_code\), phone, code, /);
  assert.doesNotMatch(src, /\n\s+code,\n/, "the digits are written to the table");
});

console.log(`codeHash: ${passed} passed`);
