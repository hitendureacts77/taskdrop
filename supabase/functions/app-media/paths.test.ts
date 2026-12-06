import test from "node:test";
import assert from "node:assert/strict";
import { appMediaPath, KEEP_MS, SIGNED_SECONDS } from "./paths.ts";

test("app-media serves only the onboarding demo files, by exact name", () => {
  assert.equal(appMediaPath("/functions/v1/app-media/onboarding/demo-hire-v2.mp4"), "onboarding/demo-hire-v2.mp4");
  assert.equal(appMediaPath("/app-media/onboarding/demo-map-v12.jpg"), "onboarding/demo-map-v12.jpg");
  for (const bad of [
    "/functions/v1/app-media/",
    "/functions/v1/app-media/onboarding/../task-media/x.mp4",
    "/functions/v1/app-media/onboarding%2F..%2Fsecret.mp4",
    "/functions/v1/app-media/onboarding/demo-hire-v2.mp4.exe",
    "/functions/v1/app-media/other/demo-hire-v2.mp4",
    "/functions/v1/app-media/onboarding/demo-other-v2.mp4",
    "/functions/v1/app-media/%E0%A4%A",
    "/functions/v1/other/onboarding/demo-hire-v2.mp4",
  ]) {
    assert.equal(appMediaPath(bad), null, bad);
  }
});

test("a link stops working within an hour and is never handed out with under 10 minutes left", () => {
  assert.ok(SIGNED_SECONDS <= 3600);
  assert.ok(SIGNED_SECONDS * 1000 - KEEP_MS >= 10 * 60 * 1000);
});
