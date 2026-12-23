import test from "node:test";
import assert from "node:assert/strict";
import {
  captureFrom, fundSyncStatus, holdSyncStatus, makeProvider, moveFrom, mustSignInAgain, payeeChangeRefusal, readPayee, recordPaidBeforeExpiry, runCapture, runMove, runMoves, type Rpc,
  AmountTooBig, AMOUNT_TOO_BIG_MESSAGE, isAmountTooBigAnswer, UnknownOutcome, MONEY_PAUSED_CODE, MONEY_PAUSED_MESSAGE, refusedWhilePaused,
} from "./index.ts";
import { razorpayRouteProvider } from "./razorpayRoute.ts";
import { hmacHex, payeeHint } from "./util.ts";

const STAGING = { environment: "staging" as const, supabaseUrl: "http://localhost:54321" };
const USER = "11111111-2222-3333-4444-555555555555";

test("makeProvider: the simulated provider never runs outside staging", () => {
  assert.equal(makeProvider("simulated", STAGING).name, "simulated");
  assert.throws(() => makeProvider("simulated", { environment: "production", supabaseUrl: "http://localhost:54321" }), /only runs on staging/);
  assert.throws(() => makeProvider("simulated", { environment: "staging", supabaseUrl: "https://someprod.supabase.co" }), /only runs on staging/, "a production project address refuses it even if the setting says staging");
  assert.throws(() => makeProvider("simulated", { environment: "staging" }), /only runs on staging/);
  assert.throws(() => makeProvider("razorpay_route", STAGING), /not configured/);
  assert.throws(() => makeProvider("cashfree_split", STAGING), /Unknown payment provider/);
});

test("mustSignInAgain: details that are there change only after a fresh sign-in", () => {
  for (const status of ["active", "pending", "suspended"]) {
    assert.equal(mustSignInAgain(status, false), true, status);
    assert.equal(mustSignInAgain(status, true), false, status);
  }
  for (const status of [null, "rejected"]) assert.equal(mustSignInAgain(status, false), false, String(status));
});

test("payeeChangeRefusal: only working details wait, and only while a payment is open on them", () => {
  assert.equal(payeeChangeRefusal({ status: "active", openPayments: 0, collecting: 0 }), null);
  assert.match(payeeChangeRefusal({ status: "active", openPayments: 1, collecting: 0 }) ?? "", /to your current details/);
  assert.match(payeeChangeRefusal({ status: "active", openPayments: 0, collecting: 1 }) ?? "", /once it is paid/);
  for (const status of [null, "pending", "rejected"]) assert.equal(payeeChangeRefusal({ status, openPayments: 1, collecting: 1 }), null);
});

test("readPayee: checks every field and keeps only what was asked for", () => {
  const upi = readPayee(USER, { name: " Asha  Rao ", pan: "abcpe1234f", method: "upi", upi: "Asha@okhdfc" }, { needsPan: true });
  assert.deepEqual(upi, { userId: USER, name: "Asha Rao", pan: "ABCPE1234F", method: "upi", upi: "asha@okhdfc" });
  const bank = readPayee(USER, { name: "Ravi Kumar", pan: "ABCPK1234F", method: "bank", accountNumber: "1234 5678 9012", ifsc: "hdfc0001234" }, { needsPan: true });
  // TaskDrop's own account: no PAN is asked, and one an older app sends is dropped.
  assert.deepEqual(readPayee(USER, { name: "Asha Rao", pan: "ABCPE1234F", method: "upi", upi: "asha@okhdfc" }), { userId: USER, name: "Asha Rao", method: "upi", upi: "asha@okhdfc" });
  assert.ok(!("error" in readPayee(USER, { name: "Asha Rao", method: "upi", upi: "asha@okhdfc" })));
  assert.deepEqual(bank, { userId: USER, name: "Ravi Kumar", pan: "ABCPK1234F", method: "bank", accountNumber: "123456789012", ifsc: "HDFC0001234" });
  assert.ok("error" in readPayee(USER, { name: "Asha Rao", pan: "ABCCE1234F", method: "upi", upi: "a@okhdfc" }, { needsPan: true }), "a company PAN (4th letter not P) is refused");
  assert.ok("error" in readPayee(USER, { name: "Asha Rao", pan: "ABCPE1234F", method: "upi", upi: "not-an-id" }));
  assert.ok("error" in readPayee(USER, { name: "Asha Rao", pan: "ABCPE1234F", method: "bank", accountNumber: "12", ifsc: "HDFC0001234" }));
  assert.ok("error" in readPayee(USER, { name: "Asha Rao", pan: "ABCPE1234F", method: "bank", accountNumber: "123456789", ifsc: "HDFC1001234" }));
  assert.ok("error" in readPayee(USER, { name: "Al", pan: "ABCPE1234F", method: "upi", upi: "a@okhdfc" }));
});

test("payeeHint: never the whole number", () => {
  assert.equal(payeeHint("upi", "asha@okhdfc"), "UPI ••••@okhdfc");
  assert.equal(payeeHint("bank", undefined, "123456789012"), "Bank ••9012");
});

test("razorpay webhook: a good signature is read, a bad or missing one is refused", async () => {
  const p = razorpayRouteProvider({ keyId: "rzp_test_x", keySecret: "s", webhookSecret: "whsec" }, (() => { throw new Error("no calls"); }) as typeof fetch);
  const raw = JSON.stringify({
    event: "payment.captured",
    payload: { payment: { entity: { id: "pay_1", order_id: "order_1", amount: 103000, status: "captured" } } },
  });
  const good = new Headers({ "x-razorpay-signature": await hmacHex("whsec", raw), "x-razorpay-event-id": "evt_1" });
  const e = await p.verifyWebhook(raw, good);
  assert.deepEqual(
    { id: e?.id, kind: e?.kind, orderId: e?.orderId, paymentId: e?.paymentId, amountMinor: e?.amountMinor },
    { id: "evt_1", kind: "payment.paid", orderId: "order_1", paymentId: "pay_1", amountMinor: 103000 },
  );
  assert.equal(await p.verifyWebhook(raw, new Headers({ "x-razorpay-signature": "00" })), null);
  assert.equal(await p.verifyWebhook(raw + " ", good), null, "the signature covers the exact bytes");
  assert.equal(await p.verifyWebhook(raw, new Headers()), null);

  const acc = JSON.stringify({ event: "account.activated", payload: { account: { entity: { id: "acc_9" } } } });
  const a = await p.verifyWebhook(acc, new Headers({ "x-razorpay-signature": await hmacHex("whsec", acc) }));
  assert.equal(a?.kind, "payee.status");
  assert.equal(a?.accountId, "acc_9");
  assert.equal(a?.payeeStatus, "active");
});

test("razorpay checkout page: the public key id and order only, escaped", () => {
  const p = razorpayRouteProvider({ keyId: "rzp_test_pub", keySecret: "never-in-a-page", webhookSecret: "w" });
  const page = p.checkoutPage("rzp_hosted", { orderId: "order_9", chargedMinor: 103000, title: "Fix <tap>", returnUrl: "https://taskdrop.in/pay" });
  assert.ok(page.html?.includes("rzp_test_pub") && page.html.includes("order_9"));
  assert.ok(!page.html?.includes("never-in-a-page"), "the secret key never reaches a page");
  assert.ok(page.html?.includes("Fix &lt;tap&gt;") && !page.html.includes("<tap>"));
});

/** A fake database for the move runner: answers claim and record like migration 195. */
function fakeDb(claims: unknown[]) {
  const recorded: Record<string, unknown>[] = [];
  const db: Rpc = {
    rpc(name, args) {
      if (name === "plan_b_claim_move") return Promise.resolve({ data: claims.shift() ?? null, error: null });
      if (name === "plan_b_record_move") {
        recorded.push(args ?? {});
        return Promise.resolve({ data: args?.p_ok ? "released" : "failed", error: null });
      }
      return Promise.resolve({ data: null, error: { message: "unexpected " + name } });
    },
  };
  return { db, recorded };
}

const claim = (part: string, status = "release_asked") => ({
  hold_id: "h1", part, status, amount_minor: 90000, charged_minor: 103000, worker_share_minor: 90000,
  key: `${part}:h1`, provider_order_id: "o", provider_payment_id: "p", provider_transfer_id: "t", payee_account_id: "acc",
});

test("runMove: nothing claimed, nothing sent", async () => {
  const { db, recorded } = fakeDb([]);
  const o = await runMove(db, makeProvider("simulated", STAGING), "h1");
  assert.equal(o.done, "nothing");
  assert.equal(recorded.length, 0);
});

test("runMove: a sent move is recorded with the provider reference and its own key", async () => {
  const { db, recorded } = fakeDb([claim("release")]);
  const o = await runMove(db, makeProvider("simulated", STAGING), "h1");
  assert.equal(o.done, "sent");
  assert.deepEqual(recorded[0], { p_hold_id: "h1", p_part: "release", p_ok: true, p_ref: "sim_release:h1", p_note: null });
});

test("runMove: an unknown outcome records nothing, so the same key is retried later", async () => {
  const { db, recorded } = fakeDb([claim("refund", "refund_asked")]);
  const flaky = { ...makeProvider("simulated", STAGING), refund: () => Promise.reject(new UnknownOutcome("timeout")) };
  const o = await runMove(db, flaky, "h1");
  assert.equal(o.done, "unknown");
  assert.equal(recorded.length, 0);
});

test("runMove: a refusal is recorded as failed for staff", async () => {
  const { db, recorded } = fakeDb([claim("release")]);
  const no = { ...makeProvider("simulated", STAGING), release: () => Promise.resolve({ ok: false as const, note: "account suspended" }) };
  const o = await runMove(db, no, "h1");
  assert.equal(o.done, "refused");
  assert.equal(recorded[0].p_ok, false);
  assert.equal(recorded[0].p_note, "account suspended");
});

test("runMoves: a split sends both halves, then stops", async () => {
  const { db, recorded } = fakeDb([claim("refund", "split_asked"), claim("release", "split_asked")]);
  const out = await runMoves(db, makeProvider("simulated", STAGING), "h1");
  assert.deepEqual(out.map((o) => o.done), ["sent", "sent", "nothing"]);
  assert.deepEqual(recorded.map((r) => r.p_part), ["refund", "release"]);
});

/** Razorpay split refund against a fake API: returns the transfer reversal amount it asked for. */
async function splitReversal(releaseMinor: number | null): Promise<{ reverse: number | null; refund: number | null }> {
  let reverse: number | null = null;
  let refund: number | null = null;
  const fakeFetch = ((url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (init?.method === "POST" && u.includes("/reversals")) reverse = body.amount;
    if (init?.method === "POST" && u.endsWith("/refund")) refund = body.amount;
    return Promise.resolve(new Response(JSON.stringify(init?.method === "POST" ? { id: "x_1" } : { items: [] }), { status: 200 }));
  }) as typeof fetch;
  const p = razorpayRouteProvider({ keyId: "rzp_test_x", keySecret: "s", webhookSecret: "w" }, fakeFetch);
  const c = { ...claim("refund", "split_asked"), amount_minor: 63000, release_minor: releaseMinor };
  const move = moveFrom(c)!;
  const r = await p.refund(move);
  assert.equal(r.ok, true);
  return { reverse, refund };
}

test("razorpay split: a fine keeps charged - refund on the transfer (older claim without release_minor)", async () => {
  // charged 103000, refund 63000 -> the worker keeps 40000 of their 90000 share: reverse 50000.
  assert.deepEqual(await splitReversal(null), { reverse: 50000, refund: 63000 });
});

test("razorpay split: a dispute split keeps only release_minor on the transfer (migration 255)", async () => {
  // Work worth 40000 of the price: the worker keeps 36000 (after commission), the rest of the share comes back.
  assert.deepEqual(await splitReversal(36000), { reverse: 54000, refund: 63000 });
});

test("moveFrom: a malformed claim is nothing to do", () => {
  assert.equal(moveFrom(null), null);
  assert.equal(moveFrom({ hold_id: "h", part: "steal", key: "k" }), null);
  assert.equal(moveFrom({ part: "release", key: "k" }), null);
});

// ------------------------------------------------------------------------- invite rounds (292) --

type Call = { method: string; path: string; body: Record<string, unknown> };

/** A fake Razorpay for the invite calls. `state` says what already exists, as after an earlier try. */
function fakeRazorpay(state: { payment: string; transfers?: Record<string, unknown>[]; refunds?: Record<string, unknown>[] }) {
  const calls: Call[] = [];
  const f = ((url: string | URL, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ method, path, body });
    let out: unknown = { id: "x_1" };
    if (method === "GET" && /\/payments\/[^/]+$/.test(path)) out = { id: "pay_1", status: state.payment };
    else if (method === "GET" && path.endsWith("/transfers")) out = { items: state.transfers ?? [] };
    else if (method === "GET" && path.endsWith("/refunds")) out = { items: state.refunds ?? [] };
    else if (method === "POST" && path.endsWith("/capture")) out = { id: "pay_1", status: "captured" };
    else if (method === "POST" && path.endsWith("/transfers")) out = { items: [{ id: "trf_1" }] };
    else if (method === "POST" && path === "/v1/orders") out = { id: "order_f1" };
    return Promise.resolve(new Response(JSON.stringify(out), { status: 200 }));
  }) as typeof fetch;
  return { p: razorpayRouteProvider({ keyId: "rzp_test_x", keySecret: "s", webhookSecret: "w" }, f), calls };
}

const capture = {
  fundId: "f1", holdId: "h1", key: "capture:f1", paymentId: "pay_1",
  amountMinor: 103000, chargedMinor: 82400, workerShareMinor: 64000, payeeAccountId: "acc_b",
};

test("razorpay invite round: the order is authorise-only with Razorpay's own give-back clock", async () => {
  const { p, calls } = fakeRazorpay({ payment: "created" });
  const r = await p.startFunding({ fundId: "f1", taskId: "t1", title: "x", amountMinor: 103000, acceptMinutes: 1560, posterId: "u" });
  assert.equal(r.orderId, "order_f1");
  const order = calls.find((c) => c.path === "/v1/orders")!;
  assert.deepEqual(order.body.payment, { capture: "manual", capture_options: { manual_expiry_period: 1560, refund_speed: "normal" } });
  assert.equal(order.body.transfers, undefined, "no worker is named until someone accepts");
});

test("razorpay capture: collects, holds the winner's share, refunds what a cheaper winner leaves over", async () => {
  const { p, calls } = fakeRazorpay({ payment: "authorized" });
  const r = await p.captureToHold(capture);
  assert.deepEqual(r, { ok: true, ref: "trf_1", note: null, extraRefunded: true });
  const posts = calls.filter((c) => c.method === "POST");
  assert.deepEqual(posts.map((c) => c.path), ["/v1/payments/pay_1/capture", "/v1/payments/pay_1/transfers", "/v1/payments/pay_1/refund"]);
  assert.equal(posts[0].body.amount, 103000, "the whole authorised amount is collected");
  const t = (posts[1].body.transfers as Record<string, unknown>[])[0];
  assert.deepEqual({ account: t.account, amount: t.amount, on_hold: t.on_hold }, { account: "acc_b", amount: 64000, on_hold: true });
  assert.equal(posts[2].body.amount, 103000 - 82400, "only the difference is refunded");
  assert.equal(posts[2].body.reverse_all, undefined, "the held transfer is not touched");
});

test("razorpay capture: a retry after an unknown outcome repeats nothing already done", async () => {
  const { p, calls } = fakeRazorpay({
    payment: "captured",
    transfers: [{ id: "trf_old", notes: { key: "capture:f1" } }],
    refunds: [{ id: "rfnd_old", notes: { key: "capture:f1:extra" } }],
  });
  const r = await p.captureToHold(capture);
  assert.deepEqual(r, { ok: true, ref: "trf_old", note: null, extraRefunded: true });
  assert.equal(calls.filter((c) => c.method === "POST").length, 0);
});

test("razorpay capture: a refused refund of the difference is not reported as refunded", async () => {
  const f = ((url: string | URL, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const method = init?.method ?? "GET";
    if (method === "GET" && /\/payments\/[^/]+$/.test(path)) return Promise.resolve(new Response(JSON.stringify({ status: "captured" }), { status: 200 }));
    if (method === "POST" && path.endsWith("/transfers")) return Promise.resolve(new Response(JSON.stringify({ items: [{ id: "trf_1" }] }), { status: 200 }));
    if (method === "POST" && path.endsWith("/refund")) return Promise.resolve(new Response(JSON.stringify({ error: { description: "low balance" } }), { status: 400 }));
    return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
  }) as typeof fetch;
  const r = await razorpayRouteProvider({ keyId: "rzp_test_x", keySecret: "s", webhookSecret: "w" }, f).captureToHold(capture);
  assert.equal(r.ok, true, "the worker's share is held all the same");
  assert.equal(r.ok && r.extraRefunded, false);
});

test("runCapture: a refused refund of the difference is recorded as not refunded", async () => {
  const leftOver = { ...makeProvider("simulated", STAGING), captureToHold: () => Promise.resolve({ ok: true as const, ref: "trf_1", note: "refund refused", extraRefunded: false }) };
  const { db, calls } = fakeCaptureDb(captureClaim);
  await runCapture(db, leftOver, "f1");
  const rec = calls.find((c) => c.name === "plan_b_record_capture")!;
  assert.equal(rec.args.p_extra_refunded, false);
});

test("razorpay capture: a payment Razorpay already gave back is refused, not collected", async () => {
  const { p, calls } = fakeRazorpay({ payment: "refunded" });
  const r = await p.captureToHold(capture);
  assert.equal(r.ok, false);
  assert.equal(calls.filter((c) => c.method === "POST").length, 0);
});

test("razorpay webhook: payment.authorized is read for invite rounds", async () => {
  const p = razorpayRouteProvider({ keyId: "rzp_test_x", keySecret: "s", webhookSecret: "whsec" }, (() => { throw new Error("no calls"); }) as typeof fetch);
  const raw = JSON.stringify({ event: "payment.authorized", payload: { payment: { entity: { id: "pay_2", order_id: "order_f1", amount: 103000 } } } });
  const e = await p.verifyWebhook(raw, new Headers({ "x-razorpay-signature": await hmacHex("whsec", raw) }));
  assert.deepEqual({ kind: e?.kind, orderId: e?.orderId, amountMinor: e?.amountMinor }, { kind: "payment.authorized", orderId: "order_f1", amountMinor: 103000 });
});

test("razorpay checkout page: an invite round is tagged fund_order for the nightly match", () => {
  const p = razorpayRouteProvider({ keyId: "rzp_test_pub", keySecret: "k", webhookSecret: "w" });
  const page = p.checkoutPage("rzp_hosted", { orderId: "order_f1", chargedMinor: 103000, title: "x", tag: "fund_order" });
  assert.ok(page.html?.includes('name="notes[fund_order]"') && !page.html.includes("hold_order"));
});

const captureClaim = {
  fund_id: "f1", hold_id: "h1", key: "capture:f1", provider_payment_id: "pay_1",
  amount_minor: 103000, charged_minor: 82400, worker_share_minor: 64000, payee_account_id: "acc_b",
};

function fakeCaptureDb(claimed: unknown, recordAnswer = "held") {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const db: Rpc = {
    rpc(name, args) {
      calls.push({ name, args: args ?? {} });
      if (name === "plan_b_claim_capture") return Promise.resolve({ data: claimed, error: null });
      if (name === "plan_b_record_capture") return Promise.resolve({ data: args?.p_ok ? recordAnswer : "failed", error: null });
      if (name === "plan_b_claim_move") return Promise.resolve({ data: null, error: null });
      return Promise.resolve({ data: null, error: { message: "unexpected " + name } });
    },
  };
  return { db, calls };
}

test("runCapture: nothing claimed, nothing sent", async () => {
  const { db, calls } = fakeCaptureDb(null);
  assert.equal((await runCapture(db, makeProvider("simulated", STAGING), "f1")).done, "nothing");
  assert.deepEqual(calls.map((c) => c.name), ["plan_b_claim_capture"]);
});

test("runCapture: a capture is recorded with the transfer", async () => {
  const { db, calls } = fakeCaptureDb(captureClaim);
  const o = await runCapture(db, makeProvider("simulated", STAGING), "f1");
  assert.equal(o.done, "held");
  assert.deepEqual(calls[1].args, { p_fund_id: "f1", p_ok: true, p_transfer_id: "simtr_capture:f1", p_note: null, p_collected: false, p_extra_refunded: true });
});

test("runCapture: an unknown outcome records nothing; a refusal is recorded", async () => {
  const flaky = { ...makeProvider("simulated", STAGING), captureToHold: () => Promise.reject(new UnknownOutcome("timeout")) };
  const a = fakeCaptureDb(captureClaim);
  assert.equal((await runCapture(a.db, flaky, "f1")).done, "unknown");
  assert.equal(a.calls.length, 1);
  const no = { ...makeProvider("simulated", STAGING), captureToHold: () => Promise.resolve({ ok: false as const, note: "expired" }) };
  const b = fakeCaptureDb(captureClaim);
  assert.equal((await runCapture(b.db, no, "f1")).done, "refused");
  assert.equal(b.calls[1].args.p_ok, false);
  assert.equal(b.calls[1].args.p_note, "expired");
});

test("runCapture: collected but not held is recorded as collected and refunded at once", async () => {
  const half = { ...makeProvider("simulated", STAGING), captureToHold: () => Promise.resolve({ ok: false as const, note: "transfer refused", collected: true }) };
  const { db, calls } = fakeCaptureDb(captureClaim, "refund");
  const db2: Rpc = { rpc: (n, a) => (n === "plan_b_record_capture" ? (calls.push({ name: n, args: a ?? {} }), Promise.resolve({ data: "refund", error: null })) : db.rpc(n, a)) };
  assert.equal((await runCapture(db2, half, "f1")).done, "refused");
  const rec = calls.find((c) => c.name === "plan_b_record_capture")!;
  assert.equal(rec.args.p_collected, true);
  assert.ok(calls.some((c) => c.name === "plan_b_claim_move" && c.args.p_hold_id === "h1"), "the refund is sent at once");
});

test("razorpay capture: a refused transfer after collecting says so", async () => {
  const calls: string[] = [];
  const f = ((url: string | URL, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const method = init?.method ?? "GET";
    calls.push(method + " " + path);
    if (method === "GET" && /\/payments\/[^/]+$/.test(path)) return Promise.resolve(new Response(JSON.stringify({ status: "authorized" }), { status: 200 }));
    if (method === "POST" && path.endsWith("/capture")) return Promise.resolve(new Response(JSON.stringify({ status: "captured" }), { status: 200 }));
    if (method === "POST" && path.endsWith("/transfers")) return Promise.resolve(new Response(JSON.stringify({ error: { description: "account not active" } }), { status: 400 }));
    return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
  }) as typeof fetch;
  const r = await razorpayRouteProvider({ keyId: "rzp_test_x", keySecret: "s", webhookSecret: "w" }, f).captureToHold(capture);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.collected, true);
  assert.ok(!calls.some((c) => c.endsWith("/refund")), "the refund goes through the hold's own refund move, not here");
});

test("runCapture: a task cancelled meanwhile sends the hold's refund at once", async () => {
  const { db, calls } = fakeCaptureDb(captureClaim, "refund");
  await runCapture(db, makeProvider("simulated", STAGING), "f1");
  assert.ok(calls.some((c) => c.name === "plan_b_claim_move" && c.args.p_hold_id === "h1"));
});

test("recordPaidBeforeExpiry: a paid order is recorded, an unpaid one is left, a failed read stops", async () => {
  const calls: Record<string, unknown>[] = [];
  const db: Rpc = { rpc: (fn, args) => { calls.push({ fn, ...args }); return Promise.resolve({ data: "held", error: null }); } };
  const read = (id: string) => id === "o_down" ? Promise.reject(new UnknownOutcome("no answer"))
    : Promise.resolve(id === "o_paid" ? { paid: true, paymentId: "pay_1", transferId: null, amountMinor: 10300 } : { paid: false });
  const provider = { ...makeProvider("simulated", STAGING), readPayment: read };
  const hold = (id: string, order: string | null) => ({ id, provider: "simulated", provider_order_id: order });
  const out = await recordPaidBeforeExpiry(db, [hold("h0", null), hold("h1", "o_open"), hold("h2", "o_paid")], () => Promise.resolve(provider));
  assert.deepEqual(out, { recorded: { h2: "held" } });
  assert.deepEqual(calls, [{ fn: "plan_b_mark_paid", p_order_id: "o_paid", p_payment_id: "pay_1", p_transfer_id: null, p_amount_minor: 10300 }]);
  const down = await recordPaidBeforeExpiry(db, [hold("h3", "o_down"), hold("h4", "o_paid")], () => Promise.resolve(provider));
  assert.deepEqual(down.recorded, {});
  assert.match(down.failed ?? "", /no answer/);
  assert.equal(calls.length, 1);
  assert.deepEqual(await recordPaidBeforeExpiry(db, [hold("h5", "o_paid")], () => Promise.resolve(null)), { recorded: {} });
});

test("captureFrom: a malformed claim is nothing to do", () => {
  assert.equal(captureFrom(null), null);
  assert.equal(captureFrom({ fund_id: "f1", key: "k" }), null);
});

test("holdSyncStatus: 'already' is answered with the hold's own state, never 'held' blindly", () => {
  assert.equal(holdSyncStatus("held", null), "held");
  assert.equal(holdSyncStatus("refund", null), "refund");
  assert.equal(holdSyncStatus("amount_mismatch", null), "amount_mismatch");
  // The webhook got there first and held it.
  assert.equal(holdSyncStatus("already", { status: "held" }), "held");
  // The webhook got there first and found the hire had ended: the money is going back, it is not held.
  assert.equal(holdSyncStatus("already", { status: "refund_asked" }), "refund_asked");
  assert.equal(holdSyncStatus("already", { status: "refunded" }), "refunded");
  // A refused move shows the move it was, as my_task_hold does.
  assert.equal(holdSyncStatus("already", { status: "failed", failed_from: "refund_asked" }), "refund_asked");
  // No fresh read: keep checking, never claim it worked.
  assert.equal(holdSyncStatus("already", null), "awaiting_payment");
});

test("fundSyncStatus: a round with a wrong-amount payment is not 'invites sent'", () => {
  assert.equal(fundSyncStatus("authorized", null), "authorized");
  assert.equal(fundSyncStatus("ended", null), "ended");
  assert.equal(fundSyncStatus("already", { status: "authorized" }), "authorized");
  assert.equal(fundSyncStatus("already", { status: "capture_asked" }), "capture_asked");
  // plan_b_fund_authorized keeps a wrong amount on the round (still awaiting_payment) and answers 'already' after.
  assert.equal(fundSyncStatus("already", { status: "awaiting_payment", note: "amount_mismatch: paid 100" }), "amount_mismatch");
  // Paid after the round ended: nothing went out.
  assert.equal(fundSyncStatus("already", { status: "cancelled", note: "paid after the round ended" }), "cancelled");
  assert.equal(fundSyncStatus("already", { status: "lapsed" }), "lapsed");
  assert.equal(fundSyncStatus("already", undefined), "awaiting_payment");
});

test("razorpay payee setup: the idempotency key follows the details, not just the person", async () => {
  const keys: string[] = [];
  const f = ((_url: string | URL, init?: RequestInit) => {
    keys.push(String((init?.headers as Record<string, string>)["Idempotency-Key"]));
    return Promise.resolve(new Response(JSON.stringify({ id: "acc_1", status: "created" }), { status: 200 }));
  }) as typeof fetch;
  const p = razorpayRouteProvider({ keyId: "rzp_test_x", keySecret: "s", webhookSecret: "w" }, f);
  const upi = { userId: USER, name: "Asha Rao", pan: "ABCPE1234F", method: "upi" as const, upi: "asha@okhdfc", email: null, phone: null };
  await p.setupPayee(upi);
  await p.setupPayee({ ...upi }); // a retry after a timeout, or a second tap
  await p.setupPayee({ ...upi, upi: "asha@oksbi" }); // a new UPI ID
  await p.setupPayee({ userId: USER, name: "Asha Rao", pan: "ABCPE1234F", method: "bank", accountNumber: "123456789012", ifsc: "HDFC0001234", email: null, phone: null });
  await p.setupPayee({ ...upi, userId: "99999999-2222-3333-4444-555555555555" });
  assert.equal(keys[0], keys[1], "the same details re-use the key, so Razorpay answers with the account it made");
  assert.notEqual(keys[0], keys[2], "a changed UPI ID is a new account, not a replay of the old one");
  assert.notEqual(keys[2], keys[3], "a bank account instead of UPI is new too");
  assert.notEqual(keys[0], keys[4], "another person never shares a key");
  for (const k of keys) {
    assert.match(k, /^payee-[0-9a-f]{32}-[0-9a-f]{24}$/);
    assert.ok(!/ABCPE1234F|asha|123456789012/i.test(k), "the key carries no PAN, UPI ID or account number");
  }
});

// ---- F12: how long a person waits on Razorpay ---------------------------------------------------

/** Runs `fn` while recording the milliseconds every AbortSignal.timeout is asked for. */
async function timeoutsDuring(fn: () => Promise<unknown>): Promise<number[]> {
  const real = AbortSignal.timeout;
  const asked: number[] = [];
  AbortSignal.timeout = (ms: number) => {
    asked.push(ms);
    return real.call(AbortSignal, ms);
  };
  try {
    await fn();
  } finally {
    AbortSignal.timeout = real;
  }
  return asked;
}

test("razorpay timeouts: calls a person waits on give up after 7 s, money moves keep 15 s", async () => {
  const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  const f = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith("/v1/orders")) return answer({ id: "order_1" });
    if (u.endsWith("/v2/accounts")) return answer({ id: "acc_1", status: "activated" });
    if (u.includes("/v2/accounts/")) return answer({ id: "acc_1", status: "activated" });
    if (u.includes("/orders/") && u.endsWith("/payments")) return answer({ items: [{ id: "pay_1", status: "captured", amount: 100 }] });
    if (u.endsWith("/transfers")) return answer({ items: [{ id: "trf_1" }] });
    if (u.includes("/transfers/") || u.includes("/refund")) return answer({ id: "x_1", status: "processed" });
    return answer({});
  }) as typeof fetch;
  const p = razorpayRouteProvider({ keyId: "rzp_test_x", keySecret: "s", webhookSecret: "w" }, f);

  const person = await timeoutsDuring(async () => {
    await p.startPayment({ holdId: "h1", taskId: "t1", title: "T", chargedMinor: 103, workerShareMinor: 90, payeeAccountId: "acc_1", posterId: USER, posterPhone: null, posterEmail: null, returnUrl: null });
    await p.startFunding({ fundId: "f1", taskId: "t1", title: "T", amountMinor: 103, acceptMinutes: 30, posterId: USER, returnUrl: null });
    await p.setupPayee({ userId: USER, name: "Asha Rao", pan: "ABCPE1234F", method: "upi", upi: "asha@okhdfc" });
    await p.payeeStatus("acc_1");
    await p.readAuthorization("order_1");
    await p.readPayment("order_1");
  });
  assert.ok(person.length >= 7, `every person-facing call carries a limit (${person.length})`);
  assert.ok(person.every((ms) => ms <= 7_000 && ms >= 1_000), `person-facing calls wait at most 7 s, asked ${person.join(",")}`);

  const moves = await timeoutsDuring(() => p.refund({ holdId: "h1", part: "refund", status: "refund_asked", amountMinor: 100, chargedMinor: 100, workerShareMinor: 90, key: "k1", orderId: "order_1", paymentId: "pay_1", transferId: "trf_1", payeeAccountId: "acc_1" }).catch(() => null));
  assert.ok(moves.length >= 1 && moves.every((ms) => ms === 15_000), `money moves keep 15 s, asked ${moves.join(",")}`);
});

test("callJson: a provider that does not answer in time is an unknown outcome, not a refusal", async () => {
  const { callJson } = await import("./util.ts");
  const hang = ((_u: string, init?: RequestInit) => new Promise<Response>((_r, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("timed out", "TimeoutError")));
  })) as typeof fetch;
  // AbortSignal.timeout does not keep Node running on its own: hold the process open while it fires.
  const keepAlive = setTimeout(() => {}, 5_000);
  try {
    await assert.rejects(callJson(hang, "https://api.razorpay.com/v1/orders", { method: "GET", headers: {}, timeoutMs: 1_000 }), (e) => e instanceof UnknownOutcome);
  } finally {
    clearTimeout(keepAlive);
  }
});

test("1.31 E: an order above the account's most for one payment is a plain refusal, not a retry", async () => {
  const tooBig = { error: { code: "BAD_REQUEST_ERROR", description: "Amount exceeds maximum amount allowed." } };
  assert.equal(isAmountTooBigAnswer(400, tooBig), true);
  assert.equal(isAmountTooBigAnswer(400, { error: { description: "The amount must be atleast INR 1.00" } }), false);
  assert.equal(isAmountTooBigAnswer(500, tooBig), false);
  assert.equal(isAmountTooBigAnswer(400, null), false);
  const f = (async () => new Response(JSON.stringify(tooBig), { status: 400, headers: { "Content-Type": "application/json" } })) as typeof fetch;
  const p = razorpayRouteProvider({ keyId: "rzp_test_x", keySecret: "s", webhookSecret: "w" }, f);
  await assert.rejects(
    p.startPayment({ holdId: "h1", taskId: "t1", title: "T", chargedMinor: 1_030_000_000, workerShareMinor: 900_000_000, payeeAccountId: "acc_1", posterId: USER, posterPhone: null, posterEmail: null, returnUrl: null }),
    (e) => e instanceof AmountTooBig,
  );
  await assert.rejects(
    p.startFunding({ fundId: "f1", taskId: "t1", title: "T", amountMinor: 1_030_000_000, acceptMinutes: 30, posterId: USER, returnUrl: null }),
    (e) => e instanceof AmountTooBig,
  );
  assert.match(AMOUNT_TOO_BIG_MESSAGE, /Nothing was charged/);
});

test("M1: while money is paused, payout-setup, checkout and fund-checkout are refused before any provider call", () => {
  for (const action of ["payout-setup", "checkout", "fund-checkout"]) {
    assert.equal(refusedWhilePaused(action, true), true, action);
    // Paused false (staging today): nothing changes.
    assert.equal(refusedWhilePaused(action, false), false, action);
    assert.equal(refusedWhilePaused(action, null), false, action);
    assert.equal(refusedWhilePaused(action, undefined), false, action);
    assert.equal(refusedWhilePaused(action, "true"), false, "only a real true pauses");
  }
  // Reads and money already held keep working while paused: sync, capture, settle, payout-status.
  for (const action of ["sync", "fund-sync", "capture", "settle", "payout-status", undefined, 42]) {
    assert.equal(refusedWhilePaused(action, true), false, String(action));
  }
  assert.equal(MONEY_PAUSED_CODE, "MONEY_PAUSED");
  assert.equal(MONEY_PAUSED_MESSAGE, "Payments are switched off on TaskDrop right now. Nothing was charged or saved.");
});
