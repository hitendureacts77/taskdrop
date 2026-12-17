/**
 * A caller that hangs up mid-request ends quietly; every other failure stays loud (16 Dec 2026).
 *
 *   node --experimental-strip-types supabase/functions/_shared/callerGone.test.ts
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { readBody } from "./body.ts";
import { callerGone } from "./callerGone.ts";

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

await test("every function reads its request body through body.ts, which has a size limit", () => {
  const root = new URL("../", import.meta.url);
  for (const d of readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name.startsWith("_")) continue;
    for (const f of readdirSync(new URL(`${d.name}/`, root)).filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts"))) {
      assert.doesNotMatch(readFileSync(new URL(`${d.name}/${f}`, root), "utf8"), /\breq\.(text|json|arrayBuffer|blob|formData)\(/, `${d.name}/${f}`);
    }
  }
  for (const fn of ["money-webhook", "razorpay-webhook", "whatsapp-webhook"]) {
    const src = readFileSync(new URL(`../${fn}/index.ts`, import.meta.url), "utf8");
    assert.match(src, /read\.reason === "too_large"/, fn);
    assert.match(src, /CALLER_GONE_STATUS\)/, fn);
  }
  assert.match(readFileSync(new URL("../api/index.ts", import.meta.url), "utf8"), /raw\.reason === "gone"/);
});

await test("a body over the limit is refused, declared or not, and a smaller one comes out exactly as sent", async () => {
  const post = (body: BodyInit, headers: Record<string, string> = {}) =>
    new Request("http://x/", { method: "POST", body, headers, duplex: "half" } as RequestInit);
  let asked = 0;
  const endless = () => new ReadableStream<Uint8Array>({ pull: (c) => (asked += 1000, c.enqueue(new Uint8Array(1000))) });
  assert.deepEqual(await readBody(post(endless()), 10_000), { ok: false, reason: "too_large" });
  assert.ok(asked <= 13_000, String(asked));
  asked = 0;
  assert.deepEqual(await readBody(post(endless(), { "content-length": "99999999" }), 10_000), { ok: false, reason: "too_large" });
  assert.ok(asked <= 1000, String(asked));
  // A webhook's signature is over the bytes: read as text and turned back, they are the same ones.
  const sent = new TextEncoder().encode('{"a": 1,  "b":"\u20b9 \u0928\u092e \ud83d\ude00"}\n');
  const read = await readBody(post(sent));
  assert.ok(read.ok);
  assert.deepEqual(new TextEncoder().encode(read.text), sent);
});

console.log(`callerGone: ${passed} passed`);
