/**
 * Supabase Auth never holds the password a person types (migration 429).
 *
 *   node --experimental-strip-types supabase/functions/_shared/passwordDoor.test.ts
 */

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { passwordCode } from "./passwordDoor.ts";
import { PASSWORD_MAX_BYTES } from "./passwordRules.ts";

let passed = 0;
const test = async (name: string, fn: () => unknown) => {
  await fn();
  passed++;
  console.log("ok -", name);
};

const A = "a".repeat(64);
const B = "b".repeat(64);

await test("the code depends on the account and the password, and does not hold the password", async () => {
  const c = await passwordCode(A, "correct horse battery");
  assert.match(c, /^Td1-[A-Za-z0-9_-]{43}$/);
  assert.equal(c, "Td1-" + createHmac("sha256", A).update("correct horse battery").digest("base64url"));
  assert.equal(await passwordCode(A, "correct horse battery"), c);
  assert.notEqual(await passwordCode(B, "correct horse battery"), c);
  assert.notEqual(await passwordCode(A, "correct horse batterz"), c);
});

await test("it fits bcrypt for any password, and differs past 72 bytes too", async () => {
  const long = "x".repeat(200);
  assert.ok((await passwordCode(A, long)).length <= PASSWORD_MAX_BYTES);
  assert.notEqual(await passwordCode(A, long), await passwordCode(A, long + "y"));
  assert.match(await passwordCode(A, "पासवर्ड बहुत लंबा है"), /^Td1-/);
});

await test("no key, no code", async () => {
  for (const bad of ["", "short", A.toUpperCase(), A + "0"]) await assert.rejects(passwordCode(bad, "x"), /no account key/);
});

await test("password-auth gives Auth the code everywhere, and the typed password only to an account that has not moved", () => {
  const src = readFileSync(new URL("../password-auth/index.ts", import.meta.url), "utf8");
  const given = [...src.matchAll(/signInWithPassword\(\{([^}]*)\}\)/gs)].map((m) => m[1]);
  assert.equal(given.length, 2, "one shared check, and the sign-in after a change");
  assert.ok(given.some((g) => /password: door\.moved \? code : password\b/.test(g)));
  assert.ok(given.some((g) => /password: nextCode\b/.test(g)));
  assert.match(src, /password: nextCode,\s+app_metadata: \{ \.\.\.meta, \.\.\.MOVED,/);
  assert.doesNotMatch(src, /password: (next|current)\b/);
});

console.log(`passwordDoor: ${passed} passed`);
