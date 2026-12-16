/**
 * A caller that hangs up mid-request ends quietly; every other failure stays loud (16 Dec 2026).
 *
 *   node --experimental-strip-types supabase/functions/_shared/callerGone.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readBody } from "../api/http.ts";
import { callerGone, unlessGone } from "./callerGone.ts";

let passed = 0;
const test = async (name: string, fn: () => unknown) => {
  await fn();
  passed++;
  console.log("ok -", name);
};

/** An error as Deno throws it: its class name is in `name`. */
const named = (name: string, message: string) => Object.assign(new Error(message), { name });
const HANGUP = "error reading a body from connection: end of file before message length reached";

/** A request whose body gives `first` and then fails with `e`. */
const broken = (e: Error) => {
  let sent = false;
  return new Request("http://x/api", {
    method: "POST",
    body: new ReadableStream({
      pull(c) {
        if (sent) return c.error(e);
        sent = true;
        c.enqueue(new TextEncoder().encode('{"op":"getTa'));
      },
    }),
    duplex: "half",
  } as RequestInit);
};

await test("the error from the log is a hang-up, and so is a dropped connection", () => {
  assert.equal(callerGone(named("Http", HANGUP)), true);
  assert.equal(callerGone(named("Http", "error reading a body from connection: connection reset")), true);
  assert.equal(callerGone(named("ConnectionReset", "Connection reset by peer (os error 104)")), true);
});

await test("a real error is never taken for one", () => {
  assert.equal(callerGone(new TypeError("Body already consumed")), false);
  // A service we called dropped us: same words, but from fetch.
  assert.equal(callerGone(new TypeError(HANGUP)), false);
  assert.equal(callerGone(named("Http", "invalid header")), false);
  assert.equal(callerGone(new Error("out of memory")), false);
  assert.equal(callerGone("gone"), false);
  assert.equal(callerGone(undefined), false);
});

await test("readBody says the caller is gone, and still throws anything else", async () => {
  assert.deepEqual(await readBody(broken(named("Http", HANGUP))), { ok: false, reason: "gone" });
  await assert.rejects(readBody(broken(new Error("a bug of ours"))), /a bug of ours/);
  assert.deepEqual(await readBody(new Request("http://x/api", { method: "POST", body: '{"op":"x"}' })), { ok: true, text: '{"op":"x"}' });
});

await test("unlessGone passes the value, gives null for a hang-up and throws the rest", async () => {
  assert.equal(await unlessGone(() => Promise.resolve("raw")), "raw");
  assert.equal(await unlessGone(() => Promise.resolve("")), "", "an empty body is still a body");
  assert.equal(await unlessGone(() => Promise.reject(named("Http", HANGUP))), null);
  await assert.rejects(unlessGone(() => Promise.reject(new Error("a bug of ours"))), /a bug of ours/);
});

await test("every function that reads its request body without a catch goes through it", () => {
  for (const fn of ["money-webhook", "razorpay-webhook", "whatsapp-webhook"]) {
    const src = readFileSync(new URL(`../${fn}/index.ts`, import.meta.url), "utf8");
    assert.match(src, /unlessGone\(\(\) => req\.(text|arrayBuffer)\(\)\)/, fn);
    assert.doesNotMatch(src, /await req\.(text|json|arrayBuffer)\(\)/, `${fn} reads the body outside unlessGone`);
  }
  assert.match(readFileSync(new URL("../api/index.ts", import.meta.url), "utf8"), /raw\.reason === "gone"/);
});

console.log(`callerGone: ${passed} passed`);
