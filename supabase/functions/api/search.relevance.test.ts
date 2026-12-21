// Smart search follow-ups (plan 1.19 row T): relevance when no exact helper exists, and catalog phrases as synonyms.
import assert from "node:assert/strict";
import test from "node:test";
import { catalogSynonyms, conceptOfTerm, fitOf, nearLine, postConcepts, relevantOnly, setCatalogPhrases, termKey, understand } from "./search.ts";
import { orderRanked } from "./reads.ts";

// The open service posts on staging when "fix my tap" showed a cleaner (29 Nov): no plumber among them.
const cleaner = { id: "c", title: "I will deep clean kitchens and bathrooms", category: "Home Services", description: null, loc_lat: null, loc_lng: null };
const electric = { id: "e", title: "I will do electrical work: fans, lights, switches", category: "Repairs & Maintenance", description: null, loc_lat: null, loc_lng: null };
const handyman = { id: "h", title: "Handyman: drilling, wall mounting, small fixes", category: "Repairs & Maintenance", description: null, loc_lat: null, loc_lng: null };
const plumber = { id: "p", title: "Plumber for leaking taps and blocked drains", category: "Repairs & Maintenance", description: null, loc_lat: null, loc_lng: null };
const plain = { id: "x", title: "Quick help needed this evening", category: null, description: "Water everywhere under the kitchen tap", loc_lat: null, loc_lng: null };

test("post kinds come from title and category, else the description", () => {
  assert.deepEqual(postConcepts(cleaner), ["cleaning"]);
  assert.deepEqual(postConcepts(electric), ["electrical"]);
  assert.deepEqual(postConcepts(plumber), ["plumbing"]);
  assert.deepEqual(postConcepts(plain), ["plumbing"]);
  assert.deepEqual(postConcepts({ title: "Something odd", category: null, description: null }), []);
});

test("fix my tap: a cleaner is off, a handyman or electrician is near, a plumber matches", () => {
  const u = understand("fix my tap");
  assert.equal(fitOf(cleaner, u), "off");
  assert.equal(fitOf(handyman, u), "near");
  assert.equal(fitOf(electric, u), "near");
  assert.equal(fitOf(plumber, u), "match");
  assert.equal(nearLine(handyman, u), "Not plumbing, but close: handyman");
});

test("a search that names no kind of work filters nothing", () => {
  const u = understand("something odd");
  assert.equal(u.chips.length, 0);
  assert.equal(fitOf(cleaner, u), "open");
  assert.equal(relevantOnly([cleaner, electric], u).length, 2);
});

test("orderRanked: the cleaner never shows; a close kind ranks under a real match even with a higher score", () => {
  const u = understand("fix my tap");
  // The cleaner scored best on staging (it holds "bathroom", a plumbing word too).
  const ranked = { u, ids: [{ id: "c", score: 0.9 }, { id: "h", score: 0.8 }, { id: "e", score: 0.7 }, { id: "p", score: 0.2 }] };
  const out = orderRanked([cleaner, handyman, electric, plumber], ranked, null);
  assert.deepEqual(out.map((t) => t.id), ["p", "h", "e"]);
  assert.match(String(out[1].match_why), /^Not plumbing, but close: handyman/);
  // With no plumber at all, the top result is the closest related kind and says so plainly.
  const none = orderRanked([cleaner, handyman, electric], ranked, null);
  assert.equal(none[0].id, "h");
  assert.equal(none[0].match_why, "Not plumbing, but close: handyman");
  assert.ok(!none.some((t) => t.id === "c"));
});

test("a post about two kinds still matches either", () => {
  const u = understand("fix my tap");
  assert.equal(fitOf({ title: "Bathroom cleaning and tap repair", category: null }, u), "match");
});

test("termKey matches the database's catalog_norm", () => {
  assert.equal(termKey("Repairs & Maintenance"), "repair maintenance");
  assert.equal(termKey("Events & Planning"), "event planning");
  assert.equal(termKey("  Data   entry "), "data entry");
});

test("catalog terms map to one kind of work, broad ones to none", () => {
  assert.equal(conceptOfTerm("Repairs"), "handyman");
  assert.equal(conceptOfTerm("Cleaning"), "cleaning");
  assert.equal(conceptOfTerm("Tutoring & Education"), "tutor");
  assert.equal(conceptOfTerm("Plumbing"), "plumbing");
  assert.equal(conceptOfTerm("Repairs & Maintenance"), null);
  assert.equal(conceptOfTerm("Local intel"), null);
});

test("catalog phrases add only words the built-in list does not place", () => {
  const map = catalogSynonyms([
    { phrase: "mistri", label: "Repairs", status: "live" },
    { phrase: "mobile repair", label: "Repairs", status: "live" }, // already Phone repair: left alone
    { phrase: "fixing taps", label: "Repairs", status: "live" }, // already Plumbing: left alone
    { phrase: "jhadu pocha", label: "Cleaning", status: "live" }, // already Cleaning
    { phrase: "kitchen help", label: "Cooking", status: "hidden" }, // hidden term: ignored
    { phrase: "odd jobs", label: "Errands", status: "live" },
    { phrase: "plumbing", label: "Repairs & Maintenance", status: "live" }, // broad category: ignored
  ]);
  assert.deepEqual(Object.fromEntries(map), { handyman: ["mistri"], errands: ["odd jobs"] });
});

test("with catalog phrases loaded, a search finds the kind they belong to", () => {
  try {
    assert.equal(understand("need a mistri").chips.length, 0);
    setCatalogPhrases([{ phrase: "mistri", label: "Repairs", status: "live" }, { phrase: "odd jobs", label: "Errands", status: "live" }]);
    assert.deepEqual(understand("need a mistri").chips.map((c) => c.id), ["handyman"]);
    assert.deepEqual(understand("odd jobs today").chips.map((c) => c.id), ["errands"]);
    // The built-in reading is unchanged.
    assert.deepEqual(understand("fix my tap").chips.map((c) => c.id), ["plumbing"]);
  } finally {
    setCatalogPhrases([]);
  }
  assert.equal(understand("need a mistri").chips.length, 0);
});

// Plan 1.42 item 7: a title with every word comes first, and the same post twice shows once.
test("orderRanked: a title holding every word beats a higher meaning score, and a repeat shows once", () => {
  const u = understand("mount TV");
  const tyre = { id: "t", poster_id: "a", title: "Tyre puncture repair at my gate", category: null, description: null, loc_lat: null, loc_lng: null };
  const tv = { id: "v", poster_id: "b", title: "Mount a 55-inch TV on the wall", category: null, description: null, loc_lat: null, loc_lng: null };
  const tv2 = { ...tv, id: "v2" };
  const ranked = { u, ids: [{ id: "t", score: 0.7 }, { id: "v", score: 0.5 }, { id: "v2", score: 0.4 }] };
  const out = orderRanked([tyre, tv, tv2], ranked, null);
  assert.deepEqual(out.map((t) => t.id), ["v", "t"]);
});

test("plan 1.42: small words never count as a match, and a puppy is pet care", () => {
  const u = understand("look after my puppy while travelling");
  assert.deepEqual(u.words, ["puppy", "travelling"]);
  assert.deepEqual(u.chips.map((c) => c.id), ["pet"]);
});
