import test from "node:test";
import assert from "node:assert/strict";
import { MESSAGE_MAX, dbMessage, inRefusalShape, refuse, refuseDb, refusalCode, refusalMessage } from "./refusal.ts";
import { isDuplicateReference, linkReference } from "./linkReference.ts";
import { subOf } from "./tokenSub.ts";

test("refusalCode: a stable word, never the SQLSTATE", () => {
  assert.equal(refusalCode({ code: "P0001", message: "Quote not found" }), "REFUSED");
  assert.equal(refusalCode({ code: "P0001", message: "x", details: "NEW_PROOF_NEEDED" }), "NEW_PROOF_NEEDED", "a word in DETAIL names it");
  assert.equal(refusalCode({ code: "P0001", message: "x", details: "2500" }), "REFUSED", "a number in DETAIL is not a word");
  assert.equal(refusalCode({ code: "P0001", message: "x", hint: "PAY_FIRST" }), "PAY_FIRST", "a word in HINT wins");
  assert.equal(refusalCode({ code: "42501", message: "permission denied for table x" }), "FORBIDDEN");
  assert.equal(refusalCode({ code: "23505", message: "duplicate key value" }), "DUPLICATE");
  assert.equal(refusalCode({ code: "23503", message: "fk" }), "GONE");
  assert.equal(refusalCode({ code: "22P02", message: "bad uuid" }), "INVALID");
  assert.equal(refusalCode({ code: "XX000", message: "boom" }), "DB_ERROR");
  assert.equal(refusalCode({ code: "XX000", message: "x", hint: "Check the table definition" }), "DB_ERROR", "a sentence in HINT is not a word");
});

test("refusalMessage: a purposeful refusal as written, anything else in fixed plain words", () => {
  assert.equal(refusalMessage({ code: "P0001", message: "ERROR:  Pay for this task first" }), "Pay for this task first");
  assert.equal(refusalMessage({ code: "42501", message: 'new row violates row-level security policy for table "bids"' }), "You do not have permission to do that.");
  assert.equal(refusalMessage({ code: "23505", message: 'duplicate key value violates unique constraint "payments_provider_ref_uidx"' }), "That already exists.");
  assert.equal(refusalMessage({ code: "XX000", message: 'relation "task_holds" does not exist' }), "Something went wrong. Please try again.");
  assert.doesNotMatch(refusalMessage({ code: "XX000", message: 'column "secret" of relation "x"' }), /relation|column/);
});

test("refuse: one shape for the money functions, extras never override it", () => {
  assert.deepEqual(refuse("Nope", "PLAN_B"), { ok: false, error: "Nope", code: "PLAN_B" });
  assert.deepEqual(refuse("Slow", "PROVIDER_SLOW", { retryable: true, extra: { configured: false, ok: true, code: "X" } }),
    { configured: false, ok: false, error: "Slow", code: "PROVIDER_SLOW", retryable: true });
  assert.deepEqual(refuseDb({ code: "P0001", message: "Hire first" }), { ok: false, error: "Hire first", code: "REFUSED" });
});

test("inRefusalShape: older answers get ok:false, a code and retryable; success bodies are untouched", () => {
  assert.deepEqual(inRefusalShape({ error: "Sign in first" }, 401), { error: "Sign in first", ok: false, code: "UNAUTHENTICATED" });
  assert.deepEqual(inRefusalShape({ error: "Busy", code: "MONEY_PAUSED" }, 409), { error: "Busy", code: "MONEY_PAUSED", ok: false });
  assert.deepEqual(inRefusalShape({ error: "Slow" }, 503), { error: "Slow", ok: false, code: "UNAVAILABLE", retryable: true });
  assert.deepEqual(inRefusalShape({ ok: true, url: "u" }, 200), { ok: true, url: "u" });
  assert.deepEqual(inRefusalShape({ ok: true, ignored: "x" }, 400), { ok: true, ignored: "x" }, "no error text: left alone");
});

test("linkReference: the same request in the same minute repeats; anything else is new", async () => {
  const base = { userId: "11111111-2222-3333-4444-555555555555", purpose: "promotion" as const, taskId: "t", promotionId: "p", amountMinor: 9900 };
  const at = new Date("2026-12-03T10:15:05Z");
  const a = await linkReference({ ...base, at });
  assert.equal(a, await linkReference({ ...base, at: new Date("2026-12-03T10:15:59Z") }), "a second tap in the same minute");
  assert.notEqual(a, await linkReference({ ...base, at: new Date("2026-12-03T10:16:00Z") }), "the next minute");
  assert.notEqual(a, await linkReference({ ...base, amountMinor: 9901, at }), "another amount");
  assert.notEqual(a, await linkReference({ ...base, purpose: "topup", at }), "another purpose");
  assert.ok(a.length <= 40 && /^promotion-[0-9a-f]{24}$/.test(a), a);
  assert.ok(!a.includes("1111"), "nothing of the person's id is readable");
});

test("isDuplicateReference: only Razorpay's own 'reference id already exists' refusal", () => {
  assert.ok(isDuplicateReference(400, { error: { code: "BAD_REQUEST_ERROR", description: "Payment Link with reference_id escrow-ab already exists", field: "reference_id" } }));
  assert.ok(isDuplicateReference(400, { error: { description: "reference_id already exists" } }));
  assert.ok(!isDuplicateReference(400, { error: { description: "amount must be at least 100" } }));
  assert.ok(!isDuplicateReference(500, { error: { field: "reference_id" } }));
});

test("subOf: the person id from a token, or null", () => {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  assert.equal(subOf(`${enc({ alg: "HS256" })}.${enc({ sub: id, role: "authenticated" })}.sig`), id);
  assert.equal(subOf(`${enc({ alg: "HS256" })}.${enc({ role: "anon" })}.sig`), null, "the public key has nobody in it");
  assert.equal(subOf(`${enc({})}.${enc({ sub: "not-a-uuid" })}.sig`), null);
  assert.equal(subOf("garbage"), null);
  assert.equal(subOf(""), null);
});

test("only the start of a database message is read", () => {
  const message = "violates ".repeat(30_000);
  assert.equal(dbMessage({ message }).length, MESSAGE_MAX);
  let best = Infinity;
  for (let i = 0; i < 4 && best > 100; i++) {
    const t = performance.now();
    assert.equal(refusalCode({ code: "22007", message }), "DB_ERROR");
    refusalMessage({ code: "22007", message });
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < 100, `took ${Math.round(best)} ms`);
  assert.equal(refusalCode({ message: 'new row violates row-level security policy for table "bids"' }), "FORBIDDEN");
  assert.equal(refusalCode({ message: "new row violates the insert policy" }), "FORBIDDEN");
});
