// Paging of the "My" lists and Saved (full app review F17 / C15).
import assert from "node:assert/strict";
import { test } from "node:test";
import { OpError } from "./core.ts";
import { LIST_CAP, PAGE, pageRange, partOf, pastTaskCounts, pastWorkCount, wholeCrews } from "./lists.ts";

test("no arguments means the whole list; a page is 30 from the offset", () => {
  assert.equal(partOf({}), "all");
  assert.equal(partOf({ part: "past" }), "past");
  assert.throws(() => partOf({ part: "some" }), OpError);
  assert.deepEqual(pageRange({}), [0, PAGE - 1]);
  assert.deepEqual(pageRange({ limit: 10, offset: 20 }), [20, 29]);
  assert.deepEqual(pageRange({ limit: 100_000 }), [0, LIST_CAP - 1]);
});

test("a page never shows part of a crew", async () => {
  const page = [
    { id: "a", crew_id: null, created_at: "2026-10-03" },
    { id: "b1", crew_id: "c", created_at: "2026-10-02" },
  ];
  let asked: string[] = [];
  const out = await wholeCrews(page, (ids) => {
    asked = ids;
    return Promise.resolve({
      data: [{ id: "b1", crew_id: "c", created_at: "2026-10-02" }, { id: "b2", crew_id: "c", created_at: "2026-10-02" }],
      error: null,
    });
  });
  assert.deepEqual(asked, ["c"]);
  assert.deepEqual(out.map((t) => t.id), ["a", "b1", "b2"]);
  // No crew in the page: nothing more is asked. A failed read leaves the page as it was.
  const solo = [page[0]!];
  assert.equal(await wholeCrews(solo, () => assert.fail("asked")), solo);
  assert.equal(await wholeCrews(page, () => Promise.resolve({ data: null, error: { message: "x" } })), page);
});

test("history tabs count cards, a crew once and only when none of its slots is still going", () => {
  const rows = [
    { status: "COMPLETED", crew_id: null },
    { status: "AUTO_COMPLETED", crew_id: null },
    { status: "CANCELLED", crew_id: null },
    { status: "CANCELLED", crew_id: "done" },
    { status: "COMPLETED", crew_id: "done" },
    { status: "CANCELLED", crew_id: "shut" },
    { status: "COMPLETED", crew_id: "live" },
  ];
  assert.deepEqual(pastTaskCounts(rows, new Set(["live"])), { completed: 3, closed: 2 });
});

test("a finished task the customer moved to Closed counts under Closed, and back again when the flag clears", () => {
  const at = "2026-12-05T10:00:00Z";
  const rows = [
    { status: "COMPLETED", crew_id: null, poster_closed_at: at },
    { status: "AUTO_COMPLETED", crew_id: null, poster_closed_at: null },
    { status: "COMPLETED", crew_id: "moved", poster_closed_at: at },
    { status: "COMPLETED", crew_id: "moved", poster_closed_at: at },
    { status: "COMPLETED", crew_id: "half", poster_closed_at: at },
    { status: "COMPLETED", crew_id: "half", poster_closed_at: null },
  ];
  assert.deepEqual(pastTaskCounts(rows, new Set()), { completed: 2, closed: 2 });
  assert.deepEqual(pastTaskCounts(rows.map((r) => ({ ...r, poster_closed_at: null })), new Set()), { completed: 4, closed: 0 });
});

test("the worker's closed count is hires that are over plus offers no hire came from", () => {
  const hires = [{ task_id: "1", status: "released" }, { task_id: "2", status: "started" }, { task_id: "3", status: "refunded" }];
  assert.equal(pastWorkCount(hires, [{ task_id: "1" }, { task_id: "2" }, { task_id: "9" }]), 3);
});

test("plan 1.36: a hire that ended with the offer still in is under Offers, not Closed", () => {
  const ended = (is_locked: boolean, status = "OPEN") => [{ task_id: "1", status: "refunded", bids: { is_locked }, tasks: { status } }];
  assert.equal(pastWorkCount(ended(false), []), 0);
  assert.equal(pastWorkCount(ended(true), []), 1);
  assert.equal(pastWorkCount(ended(false, "LOCKED"), []), 1);
});
