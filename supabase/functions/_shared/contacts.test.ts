/**
 * The server's contact rules must be the app's rules. Run from the repo root:
 *   node --experimental-strip-types --test supabase/functions/_shared/contacts.test.ts
 */
import assert from "node:assert/strict";
import test from "node:test";
import * as app from "../../../apps/mobile/src/lib/mask.ts";
import * as server from "./contacts.ts";

const regexes = (list: RegExp[]) => list.map((r) => `${r.flags}/${r.source}`);

test("the patterns are identical in the app and on the server", () => {
  assert.deepEqual(regexes(server.PATTERNS), regexes(app.PATTERNS));
  assert.deepEqual(regexes(server.ADDRESS), regexes(app.ADDRESS));
});

const SAMPLES = [
  "Call me on 98765 43210",
  "mail ravi.k@example.com please",
  "see www.example.com/portfolio",
  "wa.me/919876543210",
  "my insta is ravi_fixes",
  "ping me on telegram",
  "@ravi_fixes will do it",
  "Flat 12B, Green Park, near the temple",
  "#45, 2nd main road",
  "PIN 560001 area",
  "I can do it for ₹250000 by Friday",
  "Fix a leaking tap, 2 hours, tools needed",
  "Order 3 boxes of 12 on 2nd floor",
  "nine eight seven six five four three two one zero",
  "९८७६५४३२१०",
  "9️⃣8️⃣7️⃣6️⃣5️⃣4️⃣3️⃣2️⃣1️⃣0️⃣",
  "I need one or two people, three hours, four pm",
];

test("the same text gets the same answer from both", () => {
  for (const text of SAMPLES) {
    assert.equal(server.findContactIssue(text), app.findContactIssue(text), text);
    assert.deepEqual(server.maskContacts(text), app.maskContacts(text), text);
    assert.equal(server.nameCarriesContact(text), app.nameCarriesContact(text), text);
  }
});

test("a phone number, an email and a handle are caught; plain work is not", () => {
  assert.equal(server.findContactIssue("Call me on 98765 43210"), "phone");
  assert.equal(server.findContactIssue("mail ravi.k@example.com"), "email");
  assert.equal(server.findContactIssue("Fix a leaking tap, 2 hours"), null);
  assert.equal(server.maskContacts("98765 43210 here").masked, true);
  assert.equal(server.maskContacts("98765 43210 here").text, "••• here");
});

test("an email spelled out to dodge the rule is caught; ordinary 'at' and 'dot' talk is not", () => {
  for (const text of ["mail me at a (at) b (dot) com", "reach me: ravi [at] example [dot] in", "ravi at example dot com", "ravi(at)example.com"]) {
    assert.equal(server.findContactIssue(text), "email", text);
    assert.equal(server.maskContacts(text).masked, true, text);
    assert.equal(app.maskContacts(text).masked, true, text);
  }
  for (const text of ["I am at the gate, 5 minutes", "meet at the shop, dot the i's", "arrive at 5 pm"]) {
    assert.equal(server.findContactIssue(text), null, text);
  }
});

test("a phone number written in other digits, emoji or words is caught; counting in words is not", () => {
  for (const text of ["nine eight seven six five four three two one zero", "९८७६५४३२१०", "9️⃣8️⃣7️⃣6️⃣5️⃣4️⃣3️⃣2️⃣1️⃣0️⃣", "call ٩٨٧٦٥٤٣٢١٠", "９８７６５４３２１０"]) {
    assert.equal(server.findContactIssue(text), "phone", text);
    assert.equal(server.maskContacts(text).masked, true, text);
  }
  for (const text of ["I need one or two people, three hours, four pm", "2️⃣ people for 3️⃣ hours", "one two three"]) {
    assert.equal(server.findContactIssue(text), null, text);
  }
  assert.equal(server.nameCarriesContact("९८७६५४३२१०"), true);
});

test("the rules answer quickly on the longest text a field takes, whatever it is made of", () => {
  const size = 20_000;
  const starts = ["", "flat", "1", "my", "a (at) b", "x at y"];
  const pieces = [" ", "a", "1", ".", "a.", "a ", "1 ", "@", "a@", "a@b.", "+", "(", "flat ", "#1 ", "1-1 ", "at ", "nine ", "www."];
  for (const start of starts) {
    for (const piece of pieces) {
      const text = (start + piece.repeat(size / piece.length)).slice(0, size - 1) + "!";
      // The best of a few runs, so a busy machine does not fail the test.
      let best = Infinity;
      for (let i = 0; i < 4 && best > 200; i++) {
        const t = performance.now();
        server.findContactIssue(text);
        server.maskContacts(text);
        server.nameCarriesContact(text);
        best = Math.min(best, performance.now() - t);
      }
      assert.ok(best < 200, `${JSON.stringify(start + piece)} took ${Math.round(best)} ms`);
    }
  }
});

test("addresses are still caught however the number is written", () => {
  for (const text of ["flat 12", "Flat no. 12B", "house number: 4", "flat  #  12", "plot - 7", "door no 3", "shop12", "12 th cross", "12th  main", "4 street"]) {
    assert.equal(server.findContactIssue(text), "address", text);
  }
  for (const text of ["flat screen TV, 2 people", "house cleaning for 3 hours", "3 people at the main gate"]) {
    assert.equal(server.findContactIssue(text), null, text);
  }
});

// T38: a number split by "_", "/" or characters that show nothing is still a phone number; dates, times, prices,
// PIN codes and measurements are not. Both lists are run against the server copy and the app copy.
const SPLIT_NUMBERS = [
  "98765_43210",
  "98/76/54/32/10",
  "98765\u200b43210",
  "9876\u200d5\u200b43210",
  "call 98\u00ad765\u200e43210 now",
  "+91_98765_43210",
  "98765/43210",
  "9 8 7 6 5 / 4 3 2 1 0",
  "reach me 98_76_54_32_10 anytime",
];
const NOT_NUMBERS = [
  "12/10/2026",
  "10/12/2026 - 14/12/2026",
  "from 1/12/2026 to 31/12/2026 and 2026/12/10",
  "at 10:30 - 12:30, 14:00",
  "Budget 1,50,000/- or ₹ 2,00,000",
  "PIN 560001 and 500084",
  "a 10x12 room, 8x10 ft balcony",
  "Flat 12/3 560034",
  "12/3 5th cross, 560034",
  "Scored 7/10 and 9/10, 3/4 done",
  "order_id_12345",
  "ref 2026_12_10",
];

for (const [name, lib] of [["server", server], ["app", app]] as const) {
  test(`${name}: a number split by _ / or hidden characters is a phone number`, () => {
    for (const text of SPLIT_NUMBERS) assert.equal(lib.findContactIssue(text), "phone", text);
    for (const text of SPLIT_NUMBERS) assert.equal(lib.maskContacts(text).masked, true, text);
  });
  test(`${name}: dates, times, prices, PIN codes and measurements are not phone numbers`, () => {
    for (const text of NOT_NUMBERS) assert.notEqual(lib.findContactIssue(text), "phone", text);
    for (const text of ["12/10/2026", "10/12/2026 - 14/12/2026", "Flat 12/3 560034"]) {
      assert.deepEqual(lib.maskContacts(text), { text, masked: false }, text);
    }
  });
}

test("the split-number rule answers quickly on the longest text, and both copies agree", () => {
  const pieces = ["1/", "1_", "1\u200b", "12/10/", "1 ", "/", "_"];
  for (const piece of pieces) {
    const text = piece.repeat(10_000 / piece.length);
    let best = Infinity;
    for (let i = 0; i < 4 && best > 200; i++) {
      const t = performance.now();
      server.findContactIssue(text);
      server.maskContacts(text);
      best = Math.min(best, performance.now() - t);
    }
    assert.ok(best < 200, `${JSON.stringify(piece)} took ${Math.round(best)} ms`);
    assert.equal(server.findContactIssue(text), app.findContactIssue(text));
  }
  for (const text of [...SPLIT_NUMBERS, ...NOT_NUMBERS]) {
    assert.deepEqual(server.maskContacts(text), app.maskContacts(text), text);
  }
});
