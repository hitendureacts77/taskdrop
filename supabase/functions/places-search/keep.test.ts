// node --experimental-transform-types --no-warnings --test supabase/functions/places-search/keep.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HOP_MS, MIN_HOP_MS, PlaceMemo, TOTAL_MS, deadlineFrom, hopMs, keepable, normalQuery } from "./keep.ts";

const PLACE = { label: "Madhapur, Hyderabad", lat: 17.45, lng: 78.39 };

test("the time budget: 2.5 s a service, and nothing past 7 s", () => {
  const start = 1_000_000;
  const deadline = deadlineFrom(start);
  assert.equal(deadline - start, TOTAL_MS);
  assert.ok(TOTAL_MS < 8_000, "the app gives up after 8 s");
  assert.equal(hopMs(deadline, start), HOP_MS);
  assert.equal(hopMs(deadline, start + 5_000), 2_000);
  assert.equal(hopMs(deadline, deadline - MIN_HOP_MS), MIN_HOP_MS);
  assert.equal(hopMs(deadline, deadline - MIN_HOP_MS + 1), 0);
  assert.equal(hopMs(deadline, deadline + 100), 0);
});

test("the same words however typed are one question; contact details are never kept", () => {
  assert.equal(normalQuery("  Banjara   HILLS "), "banjara hills");
  assert.ok(keepable("sector 62 noida"));
  assert.ok(keepable("500081"));
  assert.ok(!keepable("9000012345 madhapur"));
  assert.ok(!keepable("90000 12345"));
  assert.ok(!keepable("someone@example.com"));
});

test("an OpenStreetMap answer is reused for a day, for any spelling of the same words", async () => {
  let now = 0;
  const memo = new PlaceMemo(() => now);
  assert.equal(await memo.places("Madhapur"), undefined);
  assert.deepEqual(await memo.keepPlaces("Madhapur", [PLACE]), [PLACE]);
  assert.deepEqual(await memo.places("  madhapur "), [PLACE]);
  assert.equal(await memo.places("Madhapur East"), undefined);
  now = 24 * 60 * 60 * 1000 - 1;
  assert.deepEqual(await memo.places("madhapur"), [PLACE]);
  now += 1;
  assert.equal(await memo.places("madhapur"), undefined);
});

test("Google answers, empty answers and contact-like words are handed back but not kept", async () => {
  const memo = new PlaceMemo();
  const google = [{ ...PLACE, via: "google" }];
  assert.deepEqual(await memo.keepPlaces("kondapur", google), google);
  assert.equal(await memo.places("kondapur"), undefined);
  assert.deepEqual(await memo.keepPlaces("nowhere", []), []);
  assert.equal(await memo.places("nowhere"), undefined);
  await memo.keepPlaces("9000012345", [PLACE]);
  assert.equal(await memo.places("9000012345"), undefined);
});

test("an area name is reused for the same rounded point", async () => {
  const memo = new PlaceMemo();
  assert.equal(await memo.keepArea(17.45, 78.39, null), null);
  assert.equal(await memo.area(17.45, 78.39), undefined);
  await memo.keepArea(17.45, 78.39, "Madhapur");
  assert.equal(await memo.area(17.45, 78.39), "Madhapur");
  assert.equal(await memo.area(17.46, 78.39), undefined);
});

test("the function keeps nothing from Google and waits on no service past the budget", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  // Every outside call is timed by the budget.
  const calls = src.match(/await fetch\(/g)?.length ?? 0;
  const timed = src.match(/signal: AbortSignal\.timeout\((?:ms|hopMs\(deadline\) \|\| MIN_HOP_MS)\)/g)?.length ?? 0;
  assert.equal(calls, 7);
  assert.equal(timed, calls);
  // Only the OpenStreetMap functions hand their answers to the memo.
  for (const name of ["googleBackupSearch", "googleBackupReverse"]) {
    const start = src.indexOf(`async function ${name}(`);
    assert.ok(start > 0, name);
    assert.ok(!src.slice(start, src.indexOf("\n}", start)).includes("memo."), `${name} keeps nothing`);
  }
});
