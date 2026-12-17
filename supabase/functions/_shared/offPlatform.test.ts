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

// T39: the whole message is read, in overlapping pieces, within a fixed ceiling.
test("a payment-dodge phrase far into a long message is caught, in both copies", () => {
  const filler = "the tap is leaking near the sink. ".repeat(40);
  for (const lib of [server, app]) {
    assert.ok(lib.findOffPlatform(filler.repeat(5) + "pay me directly"), "after 6,700 characters");
    assert.ok(lib.findOffPlatform(" ".repeat(9000) + "cash only please"), "after padding");
    assert.ok(lib.findOffPlatform("pay" + " ".repeat(5000) + "me directly"), "words pushed apart by padding");
    // A phrase that straddles the point where one piece ends and the next begins (the pieces share 200 characters).
    for (const shift of [0, 5, 100, 190]) {
      const at = 800 + 1000 - 60 - shift;
      const text = ("a".repeat(at) + " ").slice(0, at) + " pay me directly " + "b".repeat(300);
      assert.ok(lib.findOffPlatform(text), `straddling ${shift}`);
    }
    assert.equal(lib.findOffPlatform(filler.repeat(5)), null);
    // Past the ceiling nothing is read.
    assert.equal(lib.findOffPlatform("x ".repeat(server.SCAN_MAX / 2 + 100) + "pay me directly"), null);
  }
  assert.deepEqual(server.findOffPlatform(filler.repeat(5) + "cash only"), app.findOffPlatform(filler.repeat(5) + "cash only"));
});

test("the longest message is read in bounded time", () => {
  for (const piece of ["a ", "c a s h ", "pay ", "x@", "1 "]) {
    const text = piece.repeat(40_000 / piece.length);
    let best = Infinity;
    for (let i = 0; i < 4 && best > 300; i++) {
      const t = performance.now();
      server.findOffPlatform(text);
      best = Math.min(best, performance.now() - t);
    }
    assert.ok(best < 300, `${JSON.stringify(piece)} took ${Math.round(best)} ms`);
  }
});
