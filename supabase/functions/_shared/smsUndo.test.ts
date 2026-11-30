// node --experimental-strip-types --test supabase/functions/_shared/smsUndo.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { FAILED_SEND_PAUSE_SEC, undoFailedSend } from "./smsUndo.ts";

const now = Date.parse("2026-11-30T10:00:00.000Z");
const COOLDOWN = 60;

test("F4: a failed send gives back its count and leaves only a short pause", () => {
  const prior = {
    code: "111111",
    expires_at: new Date(now + 5 * 60_000).toISOString(),
    sends_in_window: 2,
    window_started_at: new Date(now - 10 * 60_000).toISOString(),
    last_sent_at: new Date(now - 5 * 60_000).toISOString(),
  };
  const undo = undoFailedSend(prior, true, now, COOLDOWN);
  // The send had written 3; back to 2.
  assert.equal(undo.sends_in_window, 2);
  // The earlier code that did arrive still works.
  assert.equal(undo.code, "111111");
  assert.equal(undo.expires_at, prior.expires_at);
  // Wait left = cooldown - (now - last_sent_at) = the short pause, not 60 s.
  const left = COOLDOWN - (now - Date.parse(undo.last_sent_at)) / 1000;
  assert.equal(left, FAILED_SEND_PAUSE_SEC);
  assert.ok(FAILED_SEND_PAUSE_SEC > 0 && FAILED_SEND_PAUSE_SEC < COOLDOWN);
});

test("F4: the first send ever failing leaves a zero count and no code to restore", () => {
  const undo = undoFailedSend(null, false, now, COOLDOWN);
  assert.equal(undo.sends_in_window, 0);
  assert.equal(undo.code, undefined);
  assert.equal(undo.expires_at, undefined);
});

test("F4: an old window that was replaced by the failed send counts as zero", () => {
  const prior = {
    code: "222222",
    expires_at: new Date(now - 50 * 60_000).toISOString(),
    sends_in_window: 5,
    window_started_at: new Date(now - 2 * 60 * 60_000).toISOString(),
    last_sent_at: new Date(now - 60 * 60_000).toISOString(),
  };
  const undo = undoFailedSend(prior, false, now, COOLDOWN);
  assert.equal(undo.sends_in_window, 0);
  // An expired code is not brought back.
  assert.equal(undo.code, undefined);
});

test("F4: the pause never lets the next try start before now", () => {
  const undo = undoFailedSend(null, false, now, 5);
  assert.ok(Date.parse(undo.last_sent_at) <= now);
});
