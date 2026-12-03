/**
 * The server's payment-dodge rules must be the app's rules. Run from the repo root:
 *   node --experimental-strip-types --test supabase/functions/_shared/offPlatform.test.ts
 */
import assert from "node:assert/strict";
import test from "node:test";
import * as app from "../../../apps/mobile/src/lib/offPlatform.ts";
import * as server from "./offPlatform.ts";

const sig = (r: RegExp) => `${r.flags}/${r.source}`;

const CAUGHT = [
  "pay me directly",
  "cash only please",
  "send the balance to my gpay",
  "my upi id is ravi@okaxis",
  "ravi.k@ybl",
  "cancel the task on the app and I will come",
  "we can save the commission",
  "next time call me directly",
  "app ke bahar deal karte hain",
  "seedha paisa bhej do",
  "cash de dena",
  "direct ga pay cheyandi",
  "c a s h only",
];
const NOT_CAUGHT = ["I have paid in the app", "when does the app pay me", "ravi.k@example.com", "Fix a leaking tap, 2 hours", "::media::abc/1.jpg"];

test("the rules are identical in the app and on the server", () => {
  assert.deepEqual(server.RULES.map((r) => `${r.kind}:${sig(r.re)}`), app.RULES.map((r) => `${r.kind}:${sig(r.re)}`));
  assert.equal(sig(server.UPI_ID), sig(app.UPI_ID));
  assert.equal(server.SENDER_WARNING, app.SENDER_WARNING);
  assert.equal(server.RECEIVER_NOTE, app.RECEIVER_NOTE);
});

test("the same text gets the same answer from both", () => {
  for (const text of [...CAUGHT, ...NOT_CAUGHT, "I'll give 500 rs extra", "ok see you at 5"]) {
    assert.deepEqual(server.findOffPlatform(text), app.findOffPlatform(text), text);
    assert.equal(server.moneyHint(text), app.moneyHint(text), text);
  }
});

test("payment-dodge messages are caught", () => {
  for (const text of CAUGHT) assert.ok(server.findOffPlatform(text), text);
});

test("ordinary messages are not caught", () => {
  for (const text of NOT_CAUGHT) assert.equal(server.findOffPlatform(text), null, text);
});

test("moneyHint", () => {
  assert.equal(server.moneyHint("I'll give 500 rs extra"), true);
  assert.equal(server.moneyHint("ok see you at 5"), false);
});
