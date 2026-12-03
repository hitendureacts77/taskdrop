// app-config's ETag (full app review F19).
import assert from "node:assert/strict";
import { test } from "node:test";
import { etagOf, sameTag } from "./etag.ts";

test("the same answer gives the same tag, another answer another one", async () => {
  const a = await etagOf(JSON.stringify({ maintenance: false }));
  assert.equal(a, await etagOf(JSON.stringify({ maintenance: false })));
  assert.notEqual(a, await etagOf(JSON.stringify({ maintenance: true })));
  assert.match(a, /^W\/"[0-9a-f]{32}"$/);
});

test("If-None-Match matches its own tag, in a list, weak or strong, and nothing else", async () => {
  const tag = await etagOf("x");
  assert.ok(sameTag(tag, tag));
  assert.ok(sameTag(`"other", ${tag.slice(2)}`, tag));
  assert.ok(sameTag("*", tag));
  assert.ok(!sameTag(null, tag));
  assert.ok(!sameTag("", tag));
  assert.ok(!sameTag(await etagOf("y"), tag));
});
