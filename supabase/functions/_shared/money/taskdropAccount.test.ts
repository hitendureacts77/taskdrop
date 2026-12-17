import test from "node:test";
import assert from "node:assert/strict";
import { isProviderName, checkPayout, makeProvider, runPayout, type MoveInput, type Rpc, UnknownOutcome } from "./index.ts";
import { razorpayRouteProvider } from "./razorpayRoute.ts";
import { payoutClaimFrom, payoutReference, sendPayout, type PayoutClaim } from "./razorpayxPayouts.ts";
import { taskdropAccountId, taskdropAccountProvider } from "./taskdropAccount.ts";
import { hmacHex } from "./util.ts";

const USER = "11111111-2222-3333-4444-555555555555";
const KEYS = { keyId: "rzp_test_x", keySecret: "s", webhookSecret: "whsec" };

type Call = { method: string; path: string; body: Record<string, unknown>; headers: Record<string, string> };

/** A pretend Razorpay: answers by path, remembers every call. `answers` overrides by "METHOD path". */
function fakeFetch(answers: Record<string, unknown> = {}, opts: { throwOn?: string } = {}) {
  const calls: Call[] = [];
  const f = ((url: string | URL, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ method, path, body, headers: (init?.headers ?? {}) as Record<string, string> });
    if (opts.throwOn === `${method} ${path}`) return Promise.reject(new Error("socket hang up"));
    const out = answers[`${method} ${path}`] ?? { id: "x_1" };
    return Promise.resolve(new Response(JSON.stringify(out), { status: 200 }));
  }) as typeof fetch;
  return { f, calls };
}

const noCalls = (() => { throw new Error("no outside call expected"); }) as typeof fetch;

const move = (over: Partial<MoveInput> = {}): MoveInput => ({
  holdId: "h1", part: "refund", status: "refund_asked", amountMinor: 82400, chargedMinor: 82400, workerShareMinor: 64000,
  releaseMinor: null, key: "refund:h1", orderId: "order_1", paymentId: "pay_1", transferId: null, payeeAccountId: "td_x", ...over,
});

test("taskdrop_account: makeProvider needs the Razorpay keys, and the name is known", () => {
  assert.throws(() => makeProvider("taskdrop_account", { environment: "staging" }), /not configured/);
  assert.equal(makeProvider("taskdrop_account", { environment: "production", razorpay: KEYS }).name, "taskdrop_account");
  assert.equal(makeProvider("razorpay_route", { environment: "production", razorpay: KEYS }).name, "razorpay_route");
  assert.ok(isProviderName("taskdrop_account"));
  assert.ok(!isProviderName("cashfree_split"));
});

test("taskdrop_account payee: no outside call, details handed back as destination", async () => {
  const p = taskdropAccountProvider(KEYS, noCalls);
  const upi = await p.setupPayee({ userId: USER, name: "Asha Rao", pan: "ABCPE1234F", method: "upi", upi: "asha@okhdfc" });
  assert.equal(upi.accountId, taskdropAccountId(USER));
  assert.equal(upi.accountId, "td_1111111122223333");
  assert.equal(upi.status, "active");
  assert.equal(upi.hint, "UPI ••••@okhdfc");
  assert.deepEqual(upi.destination, { method: "upi", upi: "asha@okhdfc", name: "Asha Rao" });
  const bank = await p.setupPayee({ userId: USER, name: "Ravi Kumar", pan: "ABCPK1234F", method: "bank", accountNumber: "123456789012", ifsc: "HDFC0001234" });
  assert.deepEqual(bank.destination, { method: "bank", accountNumber: "123456789012", ifsc: "HDFC0001234", name: "Ravi Kumar" });
  assert.equal((await p.payeeStatus("td_x")).status, "active");
});

test("razorpay route payee: never returns a destination", async () => {
  const { f } = fakeFetch({ "POST /v2/accounts": { id: "acc_1", status: "created" } });
  const r = await razorpayRouteProvider(KEYS, f).setupPayee({ userId: USER, name: "Asha Rao", pan: "ABCPE1234F", method: "upi", upi: "asha@okhdfc" });
  assert.equal(r.destination, undefined);
});

test("taskdrop_account order: a normal Razorpay order with no transfers", async () => {
  const { f, calls } = fakeFetch({ "POST /v1/orders": { id: "order_9" } });
  const r = await taskdropAccountProvider(KEYS, f).startPayment({
    holdId: "h1", taskId: "t1", title: "Fix a tap", chargedMinor: 103000, workerShareMinor: 90000, payeeAccountId: "td_x", posterId: USER,
  });
  assert.deepEqual(r, { orderId: "order_9", ref: "rzp_hosted" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.amount, 103000);
  assert.equal(calls[0].body.transfers, undefined, "no Route transfer: the money settles in TaskDrop's account");
  assert.deepEqual(calls[0].body.notes, { hold_id: "h1", task_id: "t1" });
});

test("taskdrop_account checkout page: the same hosted checkout as Route, tagged hold_order", () => {
  const ctx = { orderId: "order_9", chargedMinor: 103000, title: "Fix a tap" };
  const html = taskdropAccountProvider(KEYS, noCalls).checkoutPage("rzp_hosted", ctx).html ?? "";
  assert.equal(html, razorpayRouteProvider(KEYS, noCalls).checkoutPage("rzp_hosted", ctx).html);
  assert.match(html, /notes\[hold_order\]/);
});

test("taskdrop_account release: nothing leaves the account, no outside call", async () => {
  const r = await taskdropAccountProvider(KEYS, noCalls).release(move({ part: "release", status: "release_asked", key: "release:h1" }));
  assert.deepEqual(r, { ok: true, ref: "payout:release:h1" });
});

test("taskdrop_account refund: keyed, with no transfer reversal", async () => {
  const { f, calls } = fakeFetch({ "POST /v1/payments/pay_1/refund": { id: "rfnd_1" } });
  const r = await taskdropAccountProvider(KEYS, f).refund(move({ status: "split_asked", amountMinor: 20000 }));
  assert.deepEqual(r, { ok: true, ref: "rfnd_1" });
  const post = calls.find((c) => c.method === "POST")!;
  assert.equal(post.path, "/v1/payments/pay_1/refund");
  assert.deepEqual(post.body, { amount: 20000, speed: "normal", receipt: "refund:h1", notes: { key: "refund:h1" } });
  assert.ok(!calls.some((c) => c.path.includes("/transfers")), "no transfers to look at or reverse");
});

test("taskdrop_account refund: an earlier refund with our key is the same one, not sent again", async () => {
  const { f, calls } = fakeFetch({ "GET /v1/payments/pay_1/refunds": { items: [{ id: "rfnd_0", notes: { key: "refund:h1" } }] } });
  const r = await taskdropAccountProvider(KEYS, f).refund(move());
  assert.deepEqual(r, { ok: true, ref: "rfnd_0" });
  assert.ok(!calls.some((c) => c.method === "POST"));
});

test("taskdrop_account invite capture: collects, refunds the difference, no transfer", async () => {
  const { f, calls } = fakeFetch({ "GET /v1/payments/pay_1": { id: "pay_1", status: "authorized" } });
  const r = await taskdropAccountProvider(KEYS, f).captureToHold({
    fundId: "f1", holdId: "h1", key: "capture:f1", paymentId: "pay_1", amountMinor: 103000, chargedMinor: 82400, workerShareMinor: 64000, payeeAccountId: null,
  });
  assert.deepEqual(r, { ok: true, ref: "pay:pay_1", note: null, extraRefunded: true });
  assert.ok(calls.some((c) => c.method === "POST" && c.path === "/v1/payments/pay_1/capture"));
  const refund = calls.find((c) => c.method === "POST" && c.path.endsWith("/refund"))!;
  assert.equal(refund.body.amount, 103000 - 82400);
  assert.ok(!calls.some((c) => c.path.includes("/transfers")));
});

// ------------------------------------------------------------------------------- webhooks --

async function signed(event: unknown, secret = "whsec") {
  const raw = JSON.stringify(event);
  return { raw, headers: new Headers({ "x-razorpay-signature": await hmacHex(secret, raw), "x-razorpay-event-id": "evt_9" }) };
}

test("taskdrop_account webhook: payout.processed is a finished payout with its UTR", async () => {
  const { raw, headers } = await signed({
    event: "payout.processed",
    payload: { payout: { entity: { id: "pout_1", status: "processed", utr: "HDFCN0001", notes: { key: "payout:release:h1" } } } },
  });
  const e = await taskdropAccountProvider(KEYS, noCalls).verifyWebhook(raw, headers);
  assert.deepEqual(
    { kind: e?.kind, id: e?.id, ref: e?.payoutRef, key: e?.payoutKey, state: e?.payoutState, utr: e?.utr, note: e?.note },
    { kind: "payout.update", id: "evt_9", ref: "pout_1", key: "payout:release:h1", state: "processed", utr: "HDFCN0001", note: null },
  );
});

test("taskdrop_account webhook: reversed, failed and rejected payouts carry a note; queued is nothing", async () => {
  for (const state of ["reversed", "failed", "rejected"]) {
    const { raw, headers } = await signed({
      event: `payout.${state}`,
      payload: { payout: { entity: { id: "pout_2", status: state, status_details: { description: "Beneficiary bank is offline" } } } },
    });
    const e = await taskdropAccountProvider(KEYS, noCalls).verifyWebhook(raw, headers);
    assert.equal(e?.kind, "payout.update");
    assert.equal(e?.payoutState, state);
    assert.equal(e?.note, "Beneficiary bank is offline");
  }
  const q = await signed({ event: "payout.queued", payload: { payout: { entity: { id: "pout_3" } } } });
  assert.equal((await taskdropAccountProvider(KEYS, noCalls).verifyWebhook(q.raw, q.headers))?.kind, "other");
  const bad = await signed({ event: "payout.processed", payload: {} }, "wrong");
  assert.equal(await taskdropAccountProvider(KEYS, noCalls).verifyWebhook(bad.raw, bad.headers), null);
});

test("taskdrop_account webhook: payment events read the same as Route", async () => {
  const { raw, headers } = await signed({
    event: "payment.captured", payload: { payment: { entity: { id: "pay_1", order_id: "order_1", amount: 103000 } } },
  });
  const ours = await taskdropAccountProvider(KEYS, noCalls).verifyWebhook(raw, headers);
  const route = await razorpayRouteProvider(KEYS, noCalls).verifyWebhook(raw, headers);
  assert.deepEqual(ours, route);
  assert.equal(ours?.kind, "payment.paid");
});

// -------------------------------------------------------------------------------- payouts --

const XCFG = { ...KEYS, accountNumber: "7878780080316316" };
const claim = (over: Partial<PayoutClaim> = {}): PayoutClaim => ({
  payoutId: "aaaaaaaa-0000-0000-0000-000000000001", key: "payout:release:h1", amountMinor: 90000, workerId: USER,
  method: "upi", upi: "asha@okhdfc", accountNumber: null, ifsc: null, holderName: "Asha Rao",
  contactId: null, fundAccountId: null, attempts: 1, ...over,
});

test("payoutClaimFrom: reads the claim, a malformed one is nothing", () => {
  assert.equal(payoutClaimFrom(null), null);
  assert.equal(payoutClaimFrom({ key: "k" }), null);
  const c = payoutClaimFrom({ payout_id: "p1", key: "payout:release:h1", amount_minor: 90000, worker_id: USER, method: "bank",
    account_number: "123456789012", ifsc: "HDFC0001234", holder_name: "Ravi", razorpayx_contact_id: "cont_1", razorpayx_fund_account_id: null });
  assert.equal(c?.method, "bank");
  assert.equal(c?.contactId, "cont_1");
  assert.equal(c?.fundAccountId, null);
});

test("sendPayout: makes the contact and fund account when missing, then a keyed UPI payout", async () => {
  const { f, calls } = fakeFetch({
    "POST /v1/contacts": { id: "cont_1" },
    "POST /v1/fund_accounts": { id: "fa_1" },
    "POST /v1/payouts": { id: "pout_1", status: "processing" },
  });
  const saved: unknown[] = [];
  const r = await sendPayout(XCFG, claim(), f, async (ids) => { saved.push({ ...ids, payoutsSoFar: calls.filter((c) => c.path === "/v1/payouts").length }); });
  assert.deepEqual(r, { ok: true, ref: "pout_1", final: false, utr: null, state: "processing", ids: { contactId: "cont_1", fundAccountId: "fa_1" } });
  assert.deepEqual(saved, [{ contactId: "cont_1", fundAccountId: "fa_1", payoutsSoFar: 0 }], "ids are saved before the payout is sent");
  assert.deepEqual(calls.map((c) => c.path), ["/v1/contacts", "/v1/fund_accounts", "/v1/payouts"]);
  assert.deepEqual(calls[1].body, { contact_id: "cont_1", account_type: "vpa", vpa: { address: "asha@okhdfc" } });
  const payout = calls[2];
  assert.equal(payout.headers["X-Payout-Idempotency"], claim().payoutId);
  assert.match(payoutReference(claim()), /^[A-Za-z0-9_-]{4,36}$/, "the form RazorpayX takes");
  assert.equal(payout.body.reference_id, claim().payoutId);
  assert.equal(payout.body.account_number, "7878780080316316");
  assert.equal(payout.body.fund_account_id, "fa_1");
  assert.equal(payout.body.mode, "UPI");
  assert.equal(payout.body.purpose, "payout");
  assert.equal(payout.body.queue_if_low_balance, true);
  assert.equal(payout.body.amount, 90000);
  assert.ok(String(payout.body.reference_id).length <= 40);
  assert.ok(String(payout.body.narration).length <= 30);
});

test("sendPayout: saved ids are used, nothing made again; a bank payout goes by IMPS", async () => {
  const { f, calls } = fakeFetch({ "POST /v1/payouts": { id: "pout_2", status: "processed", utr: "HDFCN0002" } });
  const r = await sendPayout(XCFG, claim({ method: "bank", upi: null, accountNumber: "123456789012", ifsc: "HDFC0001234", contactId: "cont_1", fundAccountId: "fa_9" }), f);
  assert.deepEqual(r, { ok: true, ref: "pout_2", final: true, utr: "HDFCN0002", state: "processed", ids: null });
  assert.deepEqual(calls.map((c) => c.path), ["/v1/payouts"]);
  assert.equal(calls[0].body.mode, "IMPS");
  assert.equal(calls[0].body.fund_account_id, "fa_9");
});

test("sendPayout: only the fund account is made when the contact exists", async () => {
  const { f, calls } = fakeFetch({ "POST /v1/fund_accounts": { id: "fa_2" }, "POST /v1/payouts": { id: "pout_3", status: "queued" } });
  const r = await sendPayout(XCFG, claim({ method: "bank", upi: null, accountNumber: "123456789012", ifsc: "HDFC0001234", contactId: "cont_7" }), f);
  assert.ok(r.ok && !r.final);
  assert.deepEqual(calls.map((c) => c.path), ["/v1/fund_accounts", "/v1/payouts"]);
  assert.deepEqual(calls[0].body, {
    contact_id: "cont_7", account_type: "bank_account", bank_account: { name: "Asha Rao", ifsc: "HDFC0001234", account_number: "123456789012" },
  });
});

test("sendPayout: no details, or a payout RazorpayX failed at once, is a refusal", async () => {
  const none = await sendPayout(XCFG, claim({ method: null, upi: null }), noCalls);
  assert.equal(none.ok, false);
  const { f } = fakeFetch({ "POST /v1/payouts": { id: "pout_4", status: "rejected", status_details: { description: "Rejected by approver" } } });
  const r = await sendPayout(XCFG, claim({ contactId: "c", fundAccountId: "fa" }), f);
  assert.deepEqual(r, { ok: false, note: "Rejected by approver", ref: "pout_4", ids: null });
});

function fakePayoutDb(claimed: unknown) {
  const calls: { name: string; args?: Record<string, unknown> }[] = [];
  const db: Rpc = {
    rpc(name, args) {
      calls.push({ name, args });
      if (name === "plan_b_claim_payout") return Promise.resolve({ data: claimed, error: null });
      if (name === "plan_b_payout_returned") return Promise.resolve({ data: "failed", error: null });
      if (name === "plan_b_record_payout") return Promise.resolve({ data: args?.p_ok ? (args.p_final ? "sent" : "sending") : "failed", error: null });
      return Promise.resolve({ data: null, error: null });
    },
  };
  return { db, calls };
}

const dbClaim = {
  payout_id: "p1", key: "payout:release:h1", amount_minor: 90000, worker_id: USER, method: "upi", upi: "asha@okhdfc",
  holder_name: "Asha Rao", razorpayx_contact_id: null, razorpayx_fund_account_id: null,
};

test("runPayout: nothing claimed, nothing sent", async () => {
  const { db, calls } = fakePayoutDb(null);
  assert.deepEqual(await runPayout(db, XCFG, "p1", noCalls), { payout: "p1", done: "nothing" });
  assert.deepEqual(calls.map((c) => c.name), ["plan_b_claim_payout"]);
});

test("runPayout: claims, saves the new RazorpayX ids, sends, records", async () => {
  const { db, calls } = fakePayoutDb(dbClaim);
  const { f } = fakeFetch({ "POST /v1/contacts": { id: "cont_1" }, "POST /v1/fund_accounts": { id: "fa_1" }, "POST /v1/payouts": { id: "pout_1", status: "processed", utr: "U1" } });
  const o = await runPayout(db, XCFG, "p1", f);
  assert.deepEqual(o, { payout: "p1", done: "sent", state: "sent" });
  assert.deepEqual(calls.map((c) => c.name), ["plan_b_claim_payout", "plan_b_save_payout_ids", "plan_b_record_payout"]);
  assert.deepEqual(calls[1].args, { p_payout_id: "p1", p_contact_id: "cont_1", p_fund_account_id: "fa_1" });
  assert.deepEqual(calls[2].args, { p_payout_id: "p1", p_ok: true, p_ref: "pout_1", p_utr: "U1", p_note: null, p_final: true });
});

test("runPayout: an unknown outcome records nothing, so the claim runs out and the same key is sent again", async () => {
  const { db, calls } = fakePayoutDb({ ...dbClaim, razorpayx_contact_id: "c", razorpayx_fund_account_id: "fa" });
  const { f } = fakeFetch({}, { throwOn: "POST /v1/payouts" });
  const o = await runPayout(db, XCFG, "p1", f);
  assert.equal(o.done, "unknown");
  assert.deepEqual(calls.map((c) => c.name), ["plan_b_claim_payout"]);
  assert.ok(new UnknownOutcome("x") instanceof Error);
});

test("runPayout: a payout still being sent is recorded as not final; a refusal as failed", async () => {
  const sending = fakePayoutDb({ ...dbClaim, razorpayx_contact_id: "c", razorpayx_fund_account_id: "fa" });
  const a = fakeFetch({ "POST /v1/payouts": { id: "pout_5", status: "processing" } });
  assert.deepEqual(await runPayout(sending.db, XCFG, "p1", a.f), { payout: "p1", done: "sending", state: "sending" });
  assert.equal(sending.calls[1].args?.p_final, false);

  const refused = fakePayoutDb({ ...dbClaim, method: null, upi: null });
  const o = await runPayout(refused.db, XCFG, "p1", noCalls);
  assert.equal(o.done, "refused");
  assert.equal(refused.calls[1].args?.p_ok, false);
  assert.equal(refused.calls[1].args?.p_final, true);
});

// ------------------------------------------------------- one payout is one transfer (migration 426) --

type Sent = { id: string; reference_id: string; status: string; fund_account_id: string; key: string; utr?: string };

/**
 * A pretend RazorpayX that behaves like the real one: one payout per idempotency key, a repeat with another body is
 * refused, and it can be searched by reference. `on` decides what the caller gets back for each POST /v1/payouts.
 */
function razorpayX(on: (attempt: number) => "answer" | "lost" | "no-id" | "refuse" | 409) {
  const payouts: Sent[] = [];
  let attempt = 0;
  const answer = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
  const f = ((url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    if ((init?.method ?? "GET") === "GET") {
      return answer({ items: payouts.filter((p) => p.reference_id === u.searchParams.get("reference_id")) });
    }
    if (u.pathname === "/v1/contacts") return answer({ id: "cont_1" });
    const body = JSON.parse(String(init?.body));
    if (u.pathname === "/v1/fund_accounts") return answer({ id: `fa_${body.vpa?.address ?? body.bank_account?.account_number}` });
    const how = on(++attempt);
    if (how === "refuse") return answer({ error: { description: "Fund account is not active" } }, 400);
    if (how === 409) return answer({ error: { description: "Another request is in progress" } }, 409);
    const key = (init?.headers as Record<string, string>)["X-Payout-Idempotency"];
    const before = payouts.find((p) => p.key === key);
    if (before && before.fund_account_id !== body.fund_account_id) {
      return answer({ error: { description: "Different request body sent with the same idempotency key" } }, 400);
    }
    const p = before ?? { id: `pout_${payouts.length + 1}`, reference_id: body.reference_id, status: "processing", fund_account_id: body.fund_account_id, key };
    if (!before) payouts.push(p);
    if (how === "lost") return Promise.reject(new Error("socket hang up"));
    return answer(how === "no-id" ? {} : p);
  }) as typeof fetch;
  return { f, payouts };
}

const isUnknown = (e: unknown) => e instanceof UnknownOutcome;
const ready = (over: Partial<PayoutClaim> = {}) => claim({ contactId: "cont_1", fundAccountId: "fa_1", ...over });

test("a payout whose answer was lost is found on the next attempt, not sent again", async () => {
  const x = razorpayX(() => "lost");
  await assert.rejects(sendPayout(XCFG, ready(), x.f), isUnknown);
  const again = await sendPayout(XCFG, ready({ attempts: 2 }), x.f);
  assert.ok(again.ok && again.ref === "pout_1");
  assert.equal(x.payouts.length, 1, "one transfer");
});

test("a retry that names another account is still not a second transfer, nor a failure", async () => {
  const x = razorpayX(() => "lost");
  await assert.rejects(sendPayout(XCFG, ready(), x.f), isUnknown);
  const again = await sendPayout(XCFG, ready({ attempts: 2, fundAccountId: "fa_other" }), x.f);
  assert.ok(again.ok && again.ref === "pout_1");
  const first = await sendPayout(XCFG, ready({ fundAccountId: "fa_other" }), x.f);
  assert.ok(first.ok && first.ref === "pout_1", "even when the attempt count is not known");
  assert.equal(x.payouts.length, 1);
});

test("an answer without an id is looked up; with nothing on record it stays unknown", async () => {
  const taken = await sendPayout(XCFG, ready(), razorpayX(() => "no-id").f);
  assert.ok(taken.ok && taken.ref === "pout_1");
  const { f } = fakeFetch({ "POST /v1/payouts": {}, "GET /v1/payouts": { items: [] } });
  await assert.rejects(sendPayout(XCFG, ready(), f), isUnknown);
});

test("refused and nothing on record: failed, with RazorpayX's words", async () => {
  const x = razorpayX(() => "refuse");
  assert.deepEqual(await sendPayout(XCFG, ready(), x.f), { ok: false, note: "Fund account is not active", ref: null, ids: null });
  assert.equal(x.payouts.length, 0);
});

test("a clash, or a look-up that cannot be trusted, is unknown and never failed", async () => {
  await assert.rejects(sendPayout(XCFG, ready(), razorpayX(() => 409).f), isUnknown);
  const refusedWith = (lookup: () => Response) => ((_url: string | URL, init?: RequestInit) =>
    Promise.resolve(init?.method === "POST" ? new Response(JSON.stringify({ error: { description: "No" } }), { status: 400 }) : lookup())) as typeof fetch;
  const someoneElse = () => new Response(JSON.stringify({ items: [{ id: "pout_9", reference_id: "another", status: "processed" }] }));
  for (const lookup of [someoneElse, () => new Response("{}", { status: 401 }), () => new Response("{}"), () => new Response("", { status: 503 })]) {
    await assert.rejects(sendPayout(XCFG, ready(), refusedWith(lookup)), isUnknown);
    await assert.rejects(sendPayout(XCFG, ready({ attempts: 2 }), refusedWith(lookup)), isUnknown);
  }
});

test("runPayout: money sent back is recorded as returned, not as an ordinary failure", async () => {
  const { db, calls } = fakePayoutDb({ ...dbClaim, razorpayx_contact_id: "c", razorpayx_fund_account_id: "fa", attempts: 2 });
  const { f } = fakeFetch({ "GET /v1/payouts": { items: [{ id: "pout_1", reference_id: "p1", status: "reversed", status_details: { description: "Account closed" } }] } });
  assert.equal((await runPayout(db, XCFG, "p1", f)).done, "refused");
  assert.deepEqual(calls[1], { name: "plan_b_payout_returned", args: { p_payout_id: "p1", p_ref: "pout_1", p_note: "Account closed" } });
});

test("runPayout: nothing is sent when the new fund account could not be kept", async () => {
  const { f, calls } = fakeFetch({ "POST /v1/contacts": { id: "cont_1" }, "POST /v1/fund_accounts": { id: "fa_1" } });
  const db: Rpc = { rpc: (name) => Promise.resolve(name === "plan_b_claim_payout" ? { data: dbClaim, error: null } : { data: null, error: { message: "down" } }) };
  await assert.rejects(runPayout(db, XCFG, "p1", f), /plan_b_save_payout_ids/);
  assert.ok(!calls.some((c) => c.path === "/v1/payouts"));
});

test("checkPayout: records an end, leaves the rest alone", async () => {
  const run = async (answer: unknown) => {
    const { db, calls } = fakePayoutDb(null);
    const { f } = fakeFetch({ "GET /v1/payouts/pout_1": answer });
    return { out: await checkPayout(db, XCFG, "p1", "pout_1", f), calls: calls.map((c) => c.name) };
  };
  assert.deepEqual((await run({ id: "pout_1", status: "processed", utr: "U1" })).calls, ["plan_b_record_payout"]);
  assert.deepEqual((await run({ id: "pout_1", status: "cancelled" })).calls, ["plan_b_record_payout"]);
  assert.deepEqual((await run({ id: "pout_1", status: "reversed" })).calls, ["plan_b_payout_returned"]);
  assert.deepEqual((await run({ id: "pout_1", status: "processing" })).calls, []);
  assert.deepEqual((await run({ id: "pout_2", status: "processed" })).calls, [], "another payout's answer is not ours");
  assert.deepEqual((await run({})).calls, []);
});
