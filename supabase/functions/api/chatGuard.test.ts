/**
 * The chat payment-dodge check (F.19): rules first, the AI second, nothing ever thrown. Run from the repo root:
 *   node --experimental-strip-types --test supabase/functions/api/chatGuard.test.ts
 */
import assert from "node:assert/strict";
import test from "node:test";
import { guardChatMessage, type GuardDeps } from "./chatGuard.ts";
import { chatCheckText, parseBriefNote, parseChatVerdict } from "../_shared/aiCheck.ts";

type Call = { fn: string; args: Record<string, unknown> };

function deps(opts: { take?: string; reply?: string | null; status?: number; provider?: boolean } = {}): { d: GuardDeps; calls: Call[]; asked: string[] } {
  const calls: Call[] = [];
  const asked: string[] = [];
  const d: GuardDeps = {
    rpc: (fn, args) => {
      calls.push({ fn, args });
      return Promise.resolve(fn === "take_ai_check" ? { data: { result: opts.take ?? "ok" }, error: null } : { data: "r1", error: null });
    },
    provider: () => Promise.resolve(opts.provider === false ? null : { url: "https://ai.example/v1/chat/completions", key: "k", models: ["m"] }),
    log: () => {},
    fetcher: ((_url: string, init: { body: string }) => {
      asked.push(JSON.parse(init.body).messages[1].content);
      const status = opts.status ?? 200;
      const body = opts.reply === null ? { choices: [] } : { choices: [{ message: { content: opts.reply ?? '{"outside":true,"confidence":"high","why":"asks for cash"}' } }] };
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    }) as unknown as typeof fetch,
  };
  return { d, calls, asked };
}

test("a rules hit is filed, then the AI's agreement is written on it", async () => {
  const { d, calls } = deps();
  const out = await guardChatMessage(d, "m1", "Pay me directly in cash, it is cheaper");
  assert.equal(out, "rules");
  assert.deepEqual(calls.map((c) => [c.fn, c.args.p_source ?? c.args.p_kind]), [
    ["flag_chat_message", "rules"],
    ["take_ai_check", "chat"],
    ["flag_chat_message", "ai"],
  ]);
  assert.match(String(calls[2].args.p_reason), /^AI agrees \(high\)/);
});

test("the AI may doubt the rules; the doubt goes on the same report", async () => {
  const { d, calls } = deps({ reply: '{"outside":false,"confidence":"high","why":"warns not to pay cash"}' });
  assert.equal(await guardChatMessage(d, "m1", "Please don't pay cash, use the app"), "ai_doubts");
  assert.match(String(calls.at(-1)?.args.p_reason), /^AI doubts: warns not to pay cash/);
});

test("a money message the rules missed is filed only on a medium or high AI verdict", async () => {
  const hi = deps({ reply: '{"outside":true,"confidence":"medium","why":"offers lower price off app"}' });
  assert.equal(await guardChatMessage(hi.d, "m2", "I can do it for 300 rs less if we settle it ourselves"), "ai");
  assert.equal(hi.calls.filter((c) => c.fn === "flag_chat_message").length, 1);
  const low = deps({ reply: '{"outside":true,"confidence":"low","why":"unclear"}' });
  assert.equal(await guardChatMessage(low.d, "m2", "I can do it for 300 rs less if we settle it ourselves"), "none");
  assert.equal(low.calls.filter((c) => c.fn === "flag_chat_message").length, 0);
});

test("small talk never reaches the AI", async () => {
  const { d, calls } = deps();
  assert.equal(await guardChatMessage(d, "m3", "ok see you at 5"), "none");
  assert.equal(calls.length, 0);
});

test("the AI counter decides: off or over the cap means no call", async () => {
  const { d, calls, asked } = deps({ take: "kind_cap" });
  assert.equal(await guardChatMessage(d, "m1", "cash only please"), "rules");
  assert.equal(asked.length, 0);
  assert.deepEqual(calls.map((c) => c.fn), ["flag_chat_message", "take_ai_check"]);
});

test("no provider, a refusal or a broken answer leaves only the rules' word", async () => {
  assert.equal(await guardChatMessage(deps({ provider: false }).d, "m1", "cash only please"), "rules");
  const refused = deps({ status: 429 });
  assert.equal(await guardChatMessage(refused.d, "m1", "cash only please"), "rules");
  assert.ok(refused.calls.some((c) => c.fn === "note_ai_provider_refused"));
  assert.equal(await guardChatMessage(deps({ reply: "sure!" }).d, "m1", "cash only please"), "rules");
});

test("the AI gets the message with contacts hidden, never names or ids", async () => {
  const { d, asked } = deps();
  await guardChatMessage(d, "m1", "pay me directly on 98765 43210");
  assert.ok(!asked[0].includes("98765"));
  assert.ok(!asked[0].includes("m1"));
  assert.equal(chatCheckText("x".repeat(900)).length, 500);
  // UPI ids lose the name part.
  assert.equal(chatCheckText("send to ramesh.kumar@okicici today"), "send to •••@okicici today");
});

test("verdict and note parsers accept only what was asked for", () => {
  assert.deepEqual(parseChatVerdict('```json\n{"outside":true,"confidence":"high","why":"cash"}\n```'), { outside: true, confidence: "high", why: "cash" });
  assert.equal(parseChatVerdict('{"outside":"yes"}'), null);
  const nums = { overdue: 8, paid_not_started: 2, new_people: 23 };
  const look = ["2 paid tasks not started after 2 days"];
  assert.equal(parseBriefNote('{"note":"8 tasks are overdue. Look at the 2 paid tasks first."}', nums, look), "8 tasks are overdue. Look at the 2 paid tasks first.");
  // A number the brief does not hold is thrown away.
  assert.equal(parseBriefNote('{"note":"Signups fell 40% this week."}', nums, look), null);
  assert.equal(parseBriefNote("not json", nums, look), null);
});
