/** node --experimental-transform-types --no-warnings --test supabase/functions/api/needs.test.ts */
import assert from "node:assert/strict";
import { test } from "node:test";
import { posterNeedCount, workerNeedCount, type NeedTask } from "./needs.ts";

const NOW = Date.parse("2026-12-02T12:00:00Z");
const task = (o: Partial<NeedTask>): NeedTask => ({ id: "t", status: "OPEN", funded_at: null, due_at: null, due_lapsed_at: null, ...o });

test("poster: review, pay to start, offers and a passed date each count once", () => {
  const tasks = [
    task({ id: "a", status: "WORK_DONE" }),
    task({ id: "b", status: "LOCKED", funded_at: null }), // hired, not paid: was missing from the badge
    task({ id: "c", status: "LOCKED", funded_at: "2026-12-01T00:00:00Z" }), // paid: the worker's move
    task({ id: "d", status: "OPEN" }), // has offers
    task({ id: "e", status: "OPEN", due_at: "2026-12-01T00:00:00Z" }), // date passed, no offers
    task({ id: "f", status: "OPEN", due_at: "2026-12-05T00:00:00Z" }), // waiting for offers: nothing to do
    task({ id: "g", status: "OPEN", due_lapsed_at: "2026-11-30T00:00:00Z" }), // date already cleared by the server
    task({ id: "h", status: "TASK_STARTED" }),
  ];
  assert.equal(posterNeedCount(tasks, (id) => id === "d", NOW), 5);
});

test("poster: an open post with offers and a passed date counts once", () => {
  assert.equal(posterNeedCount([task({ id: "d", due_at: "2026-12-01T00:00:00Z" })], () => true, NOW), 1);
});

test("poster: an ended Hunt is not a date to move", () => {
  const ended = "2026-12-01T00:00:00Z";
  assert.equal(posterNeedCount([task({ due_at: ended, hunt_until: ended })], () => false, NOW), 0);
});

test("worker: an unpaid job is not counted, a paid one and one under way are", () => {
  const jobs = [
    { task_id: "a", status: "assigned", tasks: { status: "LOCKED", funded_at: null } }, // waiting on payment: not theirs
    { task_id: "b", status: "assigned", tasks: { status: "LOCKED", funded_at: "2026-12-01T00:00:00Z" } }, // swipe to start
    { task_id: "c", status: "started", tasks: { status: "TASK_STARTED" } }, // finish and send proof
    { task_id: "d", status: "started", tasks: { status: "OVERDUE" } },
    { task_id: "e", status: "started", tasks: { status: "WORK_DONE" } }, // waiting on the customer
  ];
  assert.equal(workerNeedCount(jobs, []), 3);
});

test("worker: waiting offers are one line, and only on open tasks they are not hired on", () => {
  const bids = [
    { task_id: "x", tasks: { status: "OPEN" } },
    { task_id: "y", tasks: { status: "OPEN" } },
  ];
  assert.equal(workerNeedCount([], bids), 1);
  assert.equal(workerNeedCount([], [{ task_id: "z", tasks: { status: "LOCKED" } }]), 0);
  assert.equal(workerNeedCount([{ task_id: "x", status: "assigned", tasks: { status: "OPEN" } }], [{ task_id: "x", tasks: { status: "OPEN" } }]), 0);
});

test("plan 1.36: changes asked for count, a reported job does not, and a missing UPI is the worker's to add", () => {
  const job = (id: string, status: string) => ({ task_id: id, status: status === "LOCKED" ? "assigned" : "started", tasks: { status, funded_at: null } });
  assert.equal(workerNeedCount([job("r", "REVISION_REQUESTED"), job("d", "DISPUTED"), job("w", "WORK_DONE")], []), 1);
  const unpaid = [job("a", "LOCKED"), job("b", "LOCKED"), job("c", "LOCKED")];
  const money = { a: { payee: "missing" }, b: { payee: "checking" }, c: { payee: "ready" } };
  assert.equal(workerNeedCount(unpaid, [], money), 1);
  const tasks = ["a", "b", "c", "e"].map((id) => task({ id, status: "LOCKED" }));
  // Only c is the customer's to pay: e is an accepted invite whose payment is being collected.
  assert.equal(posterNeedCount(tasks, () => false, NOW, { ...money, e: { payee: "ready", by_invite: true } }), 1);
});
