import type { Cookie } from "@playwright/test";

/**
 * "How TaskDrop works" (the demo videos) opens by itself once for each person on Home: the guest, and each account's
 * first visit on a device (lib/walkthrough.ts, walkSeenKey). Tests that are not about it start from FRESH_BROWSER: a
 * signed-out browser whose guest has already seen it. An account's own mark is written the first time
 * closeStagingCard (helpers.ts) closes it, and the sign-ins saved by auth.setup.ts carry it. A test about the demo
 * itself starts from NEW_DEVICE. (Imports only types, so helpers.ts and the config can both use it.)
 */
export const WALK_SEEN_PREFIX = "taskdrop.walk.seen.v3.";
export const GUEST_WALK_SEEN = `${WALK_SEEN_PREFIX}guest`;

type State = { cookies: Cookie[]; origins: { origin: string; localStorage: { name: string; value: string }[] }[] };

export const FRESH_BROWSER: State = {
  cookies: [],
  origins: [{ origin: `http://localhost:${Number(process.env.E2E_PORT || 8099)}`, localStorage: [{ name: GUEST_WALK_SEEN, value: "1" }] }],
};

/** A brand-new device: nothing stored, the demo has never played. */
export const NEW_DEVICE: State = { cookies: [], origins: [] };
