import assert from "node:assert/strict";
import test from "node:test";
import { EVERYONE_KEY, LIMITS, SAY_AREA, SAY_INTEREST, SAY_NO_CONTACT, allowed, readRequest } from "./request.ts";

test("a place name in any language, or a PIN code, is taken with its spaces tidied", () => {
  const cases = [
    ["  Kondapur,   Hyderabad ", "Kondapur, Hyderabad"],
    ["हैदराबाद", "हैदराबाद"],
    ["St. Mary's Rd (East)", "St. Mary's Rd (East)"],
    ["500084", "500084"],
    ["Pune 411001", "Pune 411001"],
    ["St.Mary's Road", "St.Mary's Road"],
    ["\u0d15\u0d4d\u200d\u0d15", "\u0d15\u0d4d\u200d\u0d15"],
  ];
  for (const [sent, kept] of cases) {
    assert.deepEqual(readRequest({ area: sent, interest: "both" }), { kind: "ok", request: { area: kept, interest: "both" } });
  }
});

test("contact details, links, markup and nonsense are refused with words that help", () => {
  for (const area of ["Pune 98765 43210", "me@example.com", "www.example.com", "example.com", "t.me/abc", "bit.ly/x", "https://x.y", "<b>Pune</b>"]) {
    assert.deepEqual(readRequest({ area, interest: "hire" }), { kind: "bad", error: SAY_NO_CONTACT }, area);
  }
  for (const area of ["", " ", "a", "x".repeat(81), "12", null, 7, ["Pune"]]) {
    assert.deepEqual(readRequest({ area, interest: "hire" }), { kind: "bad", error: SAY_AREA }, String(area));
  }
  for (const interest of [undefined, "", "all", 1]) {
    assert.deepEqual(readRequest({ area: "Pune", interest }), { kind: "bad", error: SAY_INTEREST });
  }
  for (const body of [null, [], "Pune", 1]) assert.equal(readRequest(body).kind, "bad");
});

test("a filled hidden field is a robot", () => {
  assert.deepEqual(readRequest({ area: "Pune", interest: "hire", website: "x" }), { kind: "robot" });
});

function counter(answers: (boolean | Error)[]) {
  const calls: Record<string, unknown>[] = [];
  return {
    calls,
    rpc: (_name: string, args: Record<string, unknown>) => {
      const a = answers[calls.length];
      calls.push(args);
      return Promise.resolve(a instanceof Error ? { data: null, error: { message: a.message } } : { data: a, error: null });
    },
  };
}

test("limits: address, then network, then everyone; the first refusal stops the count", async () => {
  const all = counter([true, true, true, true, true]);
  assert.equal(await allowed(all, "a", "n"), "ok");
  assert.deepEqual(all.calls.map((c) => [c.p_user, c.p_limit, c.p_window_seconds]), [
    ["a", LIMITS.address, 60],
    ["n", LIMITS.network, 60],
    ["a", LIMITS.addressHour, 3600],
    ["n", LIMITS.networkHour, 3600],
    [EVERYONE_KEY, LIMITS.everyone, 60],
  ]);
  assert.ok(LIMITS.networkHour * 24 < 1000, "one network cannot fill the day (migration 440)");
  const one = counter([false]);
  assert.equal(await allowed(one, "a", "n"), "limited");
  assert.equal(one.calls.length, 1);
  assert.equal(await allowed(counter([true, false]), "a", "n"), "limited");
  assert.equal(await allowed(counter([true, true, true, true, false]), "a", "n"), "busy");
});

test("a counter that fails refuses", async () => {
  assert.equal(await allowed(counter([new Error("down")]), "a", "n"), "busy");
});
