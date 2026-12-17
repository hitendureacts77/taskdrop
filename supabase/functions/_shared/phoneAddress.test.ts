import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isPlaceholderAddress, ownEmail, phoneAddress, phoneAddressForms } from "./phoneAddress.ts";

test("a new phone account gets the reserved name; both forms are read, the current one first", () => {
  assert.equal(phoneAddress("9990000001"), "p9990000001@phone.taskdrop.invalid");
  assert.deepEqual(phoneAddressForms("9990000001"), ["p9990000001@phone.taskdrop.invalid", "p9990000001@phone.taskdrop.app"]);
});

test("the database builds the same address", () => {
  const sql = readFileSync(new URL("../../migrations/20261217120000_410_phone_sign_in_address.sql", import.meta.url), "utf8");
  const [, domain] = /select 'p' \|\| p_digits \|\| '(@[a-z.]+)'/.exec(sql) ?? [];
  assert.equal(domain, phoneAddress("").slice(1));
});

test("placeholders are never given out as a person's email", () => {
  for (const e of [...phoneAddressForms("9990000001"), "P9990000001@Phone.TaskDrop.App", "deleted-x@deleted.taskdrop.invalid"]) {
    assert.equal(isPlaceholderAddress(e), true, e);
    assert.equal(ownEmail(e), null, e);
  }
  for (const e of ["someone@gmail.com", "help@taskdrop.in", "x@nottaskdrop.app", "x@taskdrop.app.example.com"]) {
    assert.equal(isPlaceholderAddress(e), false, e);
    assert.equal(ownEmail(e), e);
  }
  for (const e of [null, undefined, ""]) assert.equal(ownEmail(e), null);
});
