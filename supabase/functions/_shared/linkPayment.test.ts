// node --experimental-transform-types --no-warnings --test supabase/functions/_shared/linkPayment.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { linkRefundKey, refundLinkPayment, saveLinkStatus } from "./linkPayment.ts";

type Refund = { id: string; amount: number; status?: string; notes?: Record<string, string> };

/** Razorpay with a memory of its refunds. `onSend` decides what the caller sees after the refund was made. */
function razorpay(refunds: Refund[], onSend: (made: Refund) => Response | Promise<Response> = (m) => Response.json(m)) {
  const sent: Refund[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") {
      assert.match(String(url), /\/v1\/payments\/pay_1\/refunds\?count=100$/);
      return Response.json({ items: refunds });
    }
    const body = JSON.parse(String(init?.body));
    const made = { id: `rfnd_${refunds.length + 1}`, amount: body.amount, status: "processed", notes: body.notes };
    sent.push(made);
    refunds.push(made);
    return await onSend(made);
  }) as typeof fetch;
  return { f, sent };
}

const ask = (f: typeof fetch, refundedMinor = 0, amountMinor = 5000) =>
  refundLinkPayment(f, {}, { providerPaymentId: "pay_1", key: linkRefundKey("p1", refundedMinor), amountMinor, notes: { task_id: "t1" } });

test("a refund is sent once, with our key in its notes", async () => {
  const { f, sent } = razorpay([]);
  assert.deepEqual(await ask(f), { outcome: "sent", ref: "rfnd_1", amountMinor: 5000, earlier: false });
  assert.deepEqual(sent[0].notes, { task_id: "t1", key: "link-refund:p1:0" });
});

test("after a 5xx, a lost answer or an empty one, the retry finds the first refund and sends nothing", async () => {
  const answers: Array<() => Response> = [
    () => new Response("oops", { status: 502 }),
    () => { throw new TypeError("connection reset"); },
    () => new Response("", { status: 200 }),
    () => Response.json({ error: { description: "Another request is in progress" } }, { status: 409 }),
  ];
  for (const answer of answers) {
    const refunds: Refund[] = [];
    const first = razorpay(refunds, answer);
    assert.equal((await ask(first.f)).outcome, "unknown");
    const again = razorpay(refunds);
    // Asked with another figure this time: what was really sent is what gets recorded.
    assert.deepEqual(await ask(again.f, 0, 4000), { outcome: "sent", ref: "rfnd_1", amountMinor: 5000, earlier: true });
    assert.equal(again.sent.length, 0);
  }
});

test("a plain refusal sent nothing, so it can be tried again at once", async () => {
  const f = (async (_u: unknown, init?: RequestInit) =>
    init?.method === "POST"
      ? Response.json({ error: { description: "Your account does not have enough balance" } }, { status: 400 })
      : Response.json({ items: [] })) as typeof fetch;
  assert.deepEqual(await ask(f), { outcome: "refused", status: 400, note: "Your account does not have enough balance" });
});

test("nothing is sent when the earlier refunds cannot be read", async () => {
  for (const status of [500, 200]) {
    let posts = 0;
    const f = (async (_u: unknown, init?: RequestInit) => {
      if (init?.method === "POST") posts++;
      return new Response("not json", { status });
    }) as typeof fetch;
    assert.equal((await ask(f)).outcome, "unknown");
    assert.equal(posts, 0);
  }
});

test("a later refund of the same payment, a failed one and one made by hand do not count as this one", async () => {
  const { f, sent } = razorpay([
    { id: "rfnd_a", amount: 5000, status: "processed", notes: { key: linkRefundKey("p1", 0) } },
    { id: "rfnd_b", amount: 2000, status: "failed", notes: { key: linkRefundKey("p1", 5000) } },
    { id: "rfnd_c", amount: 2000, status: "processed", notes: {} },
  ]);
  const r = await ask(f, 5000, 2000);
  assert.equal(r.outcome === "sent" && r.earlier, false);
  assert.equal(sent.length, 1);
});

/** One payments row behind the few client calls saveLinkStatus makes. */
function payments(row: { status: string; provider_payment_id?: string | null; paid_at?: string | null }) {
  const db = {
    from: () => ({
      update: (values: Record<string, unknown>) => ({
        eq: () => ({
          neq: (column: string, value: string) => ({
            select: () => {
              const hit = (row as Record<string, unknown>)[column] !== value;
              if (hit) Object.assign(row, values);
              return Promise.resolve({ data: hit ? [{ id: "p1" }] : [], error: null });
            },
          }),
        }),
      }),
    }),
  };
  return { db, row };
}

test("a check that read the link too early does not undo a payment the webhook settled", async () => {
  for (const read of ["created", "cancelled"] as const) {
    const { db, row } = payments({ status: "paid", provider_payment_id: "pay_1", paid_at: "2026-12-17T10:00:00Z" });
    assert.deepEqual(await saveLinkStatus(db, "p1", read, null), { status: "paid", error: null });
    assert.deepEqual(row, { status: "paid", provider_payment_id: "pay_1", paid_at: "2026-12-17T10:00:00Z" });
  }
});

test("an open payment takes what the link says", async () => {
  const a = payments({ status: "created" });
  assert.equal((await saveLinkStatus(a.db, "p1", "paid", "pay_1")).status, "paid");
  assert.equal(a.row.status, "paid");
  assert.equal(a.row.provider_payment_id, "pay_1");
  assert.ok(a.row.paid_at);
  const b = payments({ status: "created" });
  assert.equal((await saveLinkStatus(b.db, "p1", "cancelled", null)).status, "cancelled");
  assert.equal(b.row.paid_at, null);
});
