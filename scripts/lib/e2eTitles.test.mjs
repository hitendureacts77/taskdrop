import assert from "node:assert/strict";
import test from "node:test";
import { TEST_TITLE_PREFIXES, titlePatterns } from "./e2eTitles.mjs";

test("the cleanup matches the e2e, flow, CSP and Cloudflare test posts by their start", () => {
  assert.deepEqual(titlePatterns(), ["[e2e%", "[flow-13%", "CSP check test%", "Cloudflare staging check%"]);
  assert.equal(TEST_TITLE_PREFIXES.length, 4);
});

test("special characters in a prefix are escaped", () => {
  assert.deepEqual(titlePatterns(["a_b%"]), ["a\\_b\\%%"]);
});
