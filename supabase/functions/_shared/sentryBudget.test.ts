import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  allowError,
  allowLog,
  allowSecurity,
  errorBucket,
  harmlessToken,
  HOUR,
  makeBudget,
  makeDb,
  MONTHLY_ALLOWANCE,
  potsFor,
  PRODUCTION_PER_DAY,
  PRODUCTION_SHARES,
  type Rpc,
  SAME_LINE_PER_HOUR,
  sentryTrouble,
  tellTeamOnce,
  TESTING_PER_DAY,
  TESTING_SHARES,
} from "./sentryBudget.ts";

/** The database's counter, shared by every server copy. */
function sharedCounter(): Rpc {
  const hits = new Map<string, number>();
  return (_name, args) => {
    const key = String(args.p_bucket);
    hits.set(key, (hits.get(key) ?? 0) + 1);
    return Promise.resolve(hits.get(key)! <= Number(args.p_limit));
  };
}

test("the cap holds over many server copies, not per copy", async () => {
  const rpc = sharedCounter();
  let sent = 0;
  // 100 fresh copies, 5 events each: the case that used up the month's allowance.
  for (let copy = 0; copy < 100; copy++) {
    const budget = makeBudget(rpc);
    for (let i = 0; i < 5; i++) if (await budget.allow("security:refused_login", 12)) sent++;
  }
  assert.equal(sent, 12);
});

test("two kinds have their own counts", async () => {
  const budget = makeBudget(sharedCounter());
  assert.equal(await budget.allow("a", 1), true);
  assert.equal(await budget.allow("a", 1), false);
  assert.equal(await budget.allow("b", 1), true);
});

test("a full bucket is not asked about again until the next hour", async () => {
  let asked = 0;
  let clock = 0;
  const budget = makeBudget(() => { asked++; return Promise.resolve(false); }, () => clock);
  for (let i = 0; i < 10; i++) assert.equal(await budget.allow("a", 12), false);
  assert.equal(asked, 1);
  clock += HOUR * 1000;
  await budget.allow("a", 12);
  assert.equal(asked, 2);
});

test("with the database down errors still go out, capped per copy", async () => {
  const budget = makeBudget(() => Promise.reject(new Error("down")));
  let sent = 0;
  for (let i = 0; i < 50; i++) if (await budget.allow("error:x", 5)) sent++;
  assert.equal(sent, 5);
});

test("an unreachable counter is left alone for a minute, so an outage slows nothing twice", async () => {
  let asked = 0;
  let clock = 0;
  const budget = makeBudget(() => { asked++; return Promise.reject(new Error("down")); }, () => clock);
  await budget.allow("a", 100);
  await budget.allow("b", 100);
  assert.equal(asked, 1);
  clock += 60_000;
  await budget.allow("a", 100);
  assert.equal(asked, 2);
});

test("the counter row is stamped with the end of its window, so housekeeping leaves it until then", async () => {
  const lengths: number[] = [];
  const budget = makeBudget((_n, args) => { lengths.push(Number(args.p_window_seconds)); return Promise.resolve(true); });
  await allowSecurity(budget, PRODUCTION_PER_DAY, "refused_login", "api");
  assert.deepEqual(lengths, [-3600, -86400]);
  // The same sum as api_rate_hit: floor(now / length) * length.
  const now = 1_797_391_670;
  for (const s of lengths) {
    const stamp = Math.floor(now / s) * s;
    assert.ok(stamp > now && stamp <= now - s);
  }
});

test("a whole month at the limit fits the allowance, staging and production together", () => {
  const day = (p: typeof PRODUCTION_PER_DAY | typeof TESTING_PER_DAY) => p.security + p.errors + p.money;
  assert.ok((day(PRODUCTION_PER_DAY) + day(TESTING_PER_DAY)) * 31 <= MONTHLY_ALLOWANCE);
  assert.equal(potsFor(true), PRODUCTION_PER_DAY);
  assert.equal(potsFor(false), TESTING_PER_DAY);
});

const pots = PRODUCTION_PER_DAY;
const late = { fn: "razorpay", kind: "Error", message: "a top-up was paid after top-ups closed: refund it", step: "late_topup" };

test("an attack uses up its own pot only: money errors and other errors still go out", async () => {
  const rpc = sharedCounter();
  let sent = 0;
  for (let i = 0; i < 500; i++) if (await allowSecurity(makeBudget(rpc), pots, "bad_signature", `fn${i % 20}`)) sent++;
  assert.equal(sent, PRODUCTION_SHARES.bad_signature);
  assert.equal(await allowError(makeBudget(rpc), pots, { fn: "money", kind: "Error", message: "x" }), true);
  assert.equal(await allowError(makeBudget(rpc), pots, { fn: "api", kind: "Error", message: "x" }), true);
  assert.equal(await allowSecurity(makeBudget(rpc), pots, "amount_mismatch", "money", "t1"), true);
});

test("one kind of security event never holds back another, and the shares add up to the pot", async () => {
  for (const [p, shares] of [[PRODUCTION_PER_DAY, PRODUCTION_SHARES], [TESTING_PER_DAY, TESTING_SHARES]] as const) {
    assert.equal(Object.values(shares).reduce((a, b) => a + b, 0), p.security);
    const rpc = sharedCounter();
    for (const kind of ["refused_login", "app_check_failed", "bad_signature"]) {
      for (let i = 0; i < 200; i++) await allowSecurity(makeBudget(rpc), p, kind, `fn${i % 20}`);
    }
    assert.equal(await allowSecurity(makeBudget(rpc), p, "sms_budget_hit", "phone-auth"), true);
    assert.equal(await allowSecurity(makeBudget(rpc), p, "sms_code_sent", "phone-auth"), true);
  }
});

test("a repeated log line is sent up to its limit over all copies; other lines are not affected", async () => {
  const rpc = sharedCounter();
  let sent = 0;
  for (let i = 0; i < SAME_LINE_PER_HOUR + 50; i++) if (await allowLog(makeBudget(rpc), "warn", "api", "guest rate limited")) sent++;
  assert.equal(sent, SAME_LINE_PER_HOUR);
  assert.equal(await allowLog(makeBudget(rpc), "warn", "api", "caller refused"), true);
  assert.equal(await allowLog(makeBudget(rpc), "error", "api", "guest rate limited"), true);
});

test("the same problem on many payments is reported for each of them", async () => {
  const rpc = sharedCounter();
  let sent = 0;
  for (let i = 0; i < 20; i++) if (await allowError(makeBudget(rpc), pots, { ...late, record: `payment-${"abcdefghijklmnopqrst"[i]}` })) sent++;
  assert.equal(sent, 20);
});

test("one repeating money fault cannot silence the other money errors", async () => {
  const rpc = sharedCounter();
  let checkout = 0;
  let resync = 0;
  for (let i = 0; i < 500; i++) {
    if (await allowError(makeBudget(rpc), pots, { fn: "money", kind: "Error", message: "checkout refused", step: "checkout" })) checkout++;
    if (await allowSecurity(makeBudget(rpc), pots, "amount_mismatch", "razorpay", "payment-a")) resync++;
  }
  assert.equal(checkout, 10);
  assert.equal(resync, 3);
  assert.equal(await allowError(makeBudget(rpc), pots, { ...late, record: "payment-b" }), true);
});

test("makeDb fails loudly on a refusal and passes the answer on", async () => {
  const ok = makeDb("https://x.test", "k", (() => Promise.resolve(new Response("false"))) as typeof fetch);
  assert.equal(await ok.rpc("api_rate_hit", {}), false);
  const bad = makeDb("https://x.test", "k", (() => Promise.resolve(new Response("no", { status: 500 }))) as typeof fetch);
  await assert.rejects(bad.rpc("api_rate_hit", {}));
});

test("the team is told once a day that Sentry throws errors away, whichever copy notices", async () => {
  const counter = sharedCounter();
  const written: string[] = [];
  const db = {
    read: () => Promise.resolve(written.map((id) => ({ id }))),
    rpc: ((name, args) => {
      if (name === "api_rate_hit") return counter(name, args);
      written.push(String(args.p_kind));
      return Promise.resolve("id");
    }) as Rpc,
  };
  for (let copy = 0; copy < 5; copy++) await tellTeamOnce(db, makeBudget(db.rpc), "over");
  assert.deepEqual(written, ["monitoring_down"]);
  // An hour later the counter is free again, but today's alert is already there.
  assert.equal(await tellTeamOnce(db, makeBudget(sharedCounter()), "over"), false);
  assert.equal(written.length, 1);
});

test("the same error with other ids counts as one, another message does not", () => {
  const a = errorBucket("api", "Error", "task 12 failed for 0e1f2a3b-1111-2222-3333-444455556666");
  assert.equal(a, errorBucket("api", "Error", "task 13 failed for 9e1f2a3b-1111-2222-3333-444455556666"));
  assert.notEqual(a, errorBucket("api", "Error", "could not read the task"));
  assert.notEqual(a, errorBucket("money", "Error", "task 12 failed for 0e1f2a3b-1111-2222-3333-444455556666"));
  assert.doesNotMatch(a, /task/);
});

test("Sentry's answer is read: over the allowance, refused, or fine", () => {
  assert.equal(sentryTrouble(200, null), null);
  assert.equal(sentryTrouble(429, null), "over");
  assert.equal(sentryTrouble(429, "60:error;transaction:organization:error_usage_exceeded"), "over");
  assert.equal(sentryTrouble(200, "60:error:organization:error_usage_exceeded"), "over");
  assert.equal(sentryTrouble(429, "60::organization"), "over");
  assert.equal(sentryTrouble(429, "60:error:organization"), "over");
  // A short slow-down is not the month's allowance.
  assert.equal(sentryTrouble(429, "60:error:key"), null);
  assert.equal(sentryTrouble(429, "60:error:organization:spike_protection"), null);
  // Only another kind of data is over: errors still arrive.
  assert.equal(sentryTrouble(429, "60:log_item;log_byte:organization:log_usage_exceeded"), null);
  assert.equal(sentryTrouble(403, null), "refused");
  assert.equal(sentryTrouble(500, null), null);
});

const token = (claims: unknown) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;

test("a guest's public key and a session that ran out are not counted as attacks", () => {
  const now = () => 1_000_000_000;
  assert.equal(harmlessToken(token({ role: "anon", exp: 9e9 }), now), true);
  assert.equal(harmlessToken(token({ role: "authenticated", sub: "u", exp: 999_999 }), now), true);
  // Claims to be a live login and was refused: counted.
  assert.equal(harmlessToken(token({ role: "authenticated", sub: "u", exp: 9e9 }), now), false);
  assert.equal(harmlessToken(token({ role: "anon", sub: "u", exp: 9e9 }), now), false);
  assert.equal(harmlessToken("not a token", now), false);
  assert.equal(harmlessToken("", now), false);
});

// monitoring.ts cannot be imported from Node (it pulls in a jsr: package), so its wiring is checked as text.
test("monitoring.ts uses the shared cap, and never holds back a fatal error", () => {
  const src = readFileSync(new URL("./monitoring.ts", import.meta.url), "utf8");
  assert.match(src, /if \(level !== "fatal" && !\(await allowError\(/);
  assert.match(src, /if \(!\(await allowSecurity\(/);
  assert.match(src, /if \(!\(await allowLog\(/);
  assert.match(src, /sentryTrouble\(res\.status/);
});
