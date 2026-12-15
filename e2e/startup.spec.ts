import { expect, test } from "@playwright/test";

test("a stalled guest preference read offers a retry and then opens sign-in", async ({ page }) => {
  // Stay on the local build. Opening the sign-in form needs no backend calls.
  await page.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === "localhost" || host === "127.0.0.1" ? route.continue() : route.abort();
  });
  await page.addInitScript(() => {
    // AsyncStorage resolves a promise with this value. Stall just its first guest read,
    // leaving the session store untouched and restoring normal reads before the retry.
    const read = Storage.prototype.getItem;
    Object.defineProperty(Storage.prototype, "getItem", {
      value(this: Storage, key: string) {
        if (this === window.localStorage && key === "taskdrop.guest.v1") {
          Storage.prototype.getItem = read;
          return new Promise<never>(() => {});
        }
        return read.call(this, key);
      },
    });
  });

  await page.goto("/");
  await expect(page.getByText("TaskDrop is taking longer than usual to open.")).toBeVisible({ timeout: 35_000 });
  const retry = page.getByRole("button", { name: "Try again", exact: true });
  await retry.click();
  await expect(page.getByRole("button", { name: /^(Look around first|Continue as guest)$/ }).first()).toBeVisible();
  await expect(retry).toHaveCount(0);
});
