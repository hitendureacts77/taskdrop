/** node --experimental-transform-types --no-warnings --test supabase/functions/api/workMatch.test.ts */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type LearnedSkill, type MatchTask, catalogNorm, learnedWeight, rankWorkForYou, whyOf } from "./workMatch.ts";

const NOW = new Date("2026-12-02T10:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

const task = (id: string, o: Partial<MatchTask> = {}): MatchTask => ({
  id, title: "Something", description: "", category: null, skills: [], created_at: daysAgo(1), ...o,
});
const learned = (o: Partial<LearnedSkill> = {}): LearnedSkill => ({
  category_key: "repair maintenance", category: "Repairs & Maintenance", skill: "Repairs", jobs_done: 3,
  last_done_at: daysAgo(5), hidden: false, ...o,
});

test("catalogNorm matches the database key (migration 226)", () => {
  assert.equal(catalogNorm("Repairs & Maintenance"), "repair maintenance");
  assert.equal(catalogNorm("Errands & Delivery"), "errand delivery");
  assert.equal(catalogNorm("Local Checks & Info"), "local check info");
  assert.equal(catalogNorm("  Admin and Data   Entry "), "admin data entry");
  assert.equal(catalogNorm("Glass"), "glass"); // "ss" is not a plural
  assert.equal(catalogNorm(null), "");
});

test("more jobs weigh more, and an old last job weighs less but never under half", () => {
  assert.equal(learnedWeight(1, daysAgo(1), NOW), 1);
  assert.ok(learnedWeight(3, daysAgo(1), NOW) > learnedWeight(1, daysAgo(1), NOW));
  assert.equal(learnedWeight(8, daysAgo(1), NOW), 4);
  assert.ok(learnedWeight(3, daysAgo(200), NOW) < learnedWeight(3, daysAgo(10), NOW));
  assert.equal(learnedWeight(1, daysAgo(900), NOW), 0.5);
  assert.equal(learnedWeight(1, "not a date", NOW), 0.5);
});

test("a post in a category the worker finished jobs in ranks first and says why", () => {
  const out = rankWorkForYou(
    [task("other", { title: "Walk my dog" }), task("fix", { title: "Fix the door hinge", category: "Repairs & Maintenance" })],
    [],
    [learned()],
    NOW,
  );
  assert.deepEqual(out.map((t) => t.id), ["fix", "other"]);
  assert.equal(out[0].match_why, "You did 3 Repairs jobs");
  assert.equal(out[0].match?.kind, "learned");
  assert.equal(out[1].match, null);
  assert.equal(out[1].match_why, null);
});

test("one job reads as 'a job before'; a category with no skill tag uses the category", () => {
  assert.equal(whyOf({ kind: "learned", label: "Repairs", jobs: 1 }), "You did a Repairs job before");
  const out = rankWorkForYou(
    [task("biz", { category: "Business & Consulting" })],
    [],
    [learned({ category_key: "business consulting", category: "Business & Consulting", skill: null, jobs_done: 2 })],
    NOW,
  );
  assert.equal(out[0].match_why, "You did 2 Business & Consulting jobs");
});

test("chosen skills still match, from the start of a word, whatever the case", () => {
  const out = rankWorkForYou(
    [task("a", { title: "Need someone for house CLEANING" }), task("b", { title: "Unclean pipes" })],
    ["clean"],
    [],
    NOW,
  );
  assert.equal(out[0].id, "a");
  assert.equal(out[0].match_why, "Matches your skill: clean");
  assert.equal(out[1].match, null);
});

test("a learned skill with many recent jobs beats a single chosen-skill hit", () => {
  const out = rankWorkForYou(
    [
      task("paint", { title: "Paint a room", created_at: daysAgo(0) }),
      task("fix", { title: "Fix a tap", category: "Repairs & Maintenance", created_at: daysAgo(3) }),
    ],
    ["Paint"],
    [learned({ jobs_done: 4 })],
    NOW,
  );
  assert.deepEqual(out.map((t) => t.id), ["fix", "paint"]);
});

test("the learned skill tag in the text counts at half weight when the category differs", () => {
  const out = rankWorkForYou(
    [task("txt", { title: "Repairs needed on my bike", category: "Other" }), task("none", { title: "Bake a cake" })],
    [],
    [learned({ jobs_done: 1 })],
    NOW,
  );
  assert.equal(out[0].id, "txt");
  assert.equal(out[0].match?.kind, "learned");
});

test("hidden learned skills are ignored", () => {
  const out = rankWorkForYou([task("fix", { category: "Repairs & Maintenance" })], [], [learned({ hidden: true })], NOW);
  assert.equal(out[0].match, null);
});

test("ties go newest first, and onlyMatches drops the rest", () => {
  const list = [
    task("old", { category: "Repairs & Maintenance", created_at: daysAgo(9) }),
    task("new", { category: "Repairs & Maintenance", created_at: daysAgo(1) }),
    task("miss", { title: "Bake" }),
  ];
  assert.deepEqual(rankWorkForYou(list, [], [learned()], NOW).map((t) => t.id), ["new", "old", "miss"]);
  assert.deepEqual(rankWorkForYou(list, [], [learned()], NOW, { onlyMatches: true }).map((t) => t.id), ["new", "old"]);
});

test("the strongest reason wins when a post matches several", () => {
  const out = rankWorkForYou(
    [task("fix", { title: "Painting and repairs", category: "Repairs & Maintenance" })],
    ["Painting"],
    [learned({ jobs_done: 5 })],
    NOW,
  );
  assert.equal(out[0].match_why, "You did 5 Repairs jobs");
});
