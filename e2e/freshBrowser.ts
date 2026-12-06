import type { Cookie } from "@playwright/test";

/**
 * Since plan 1.33 the onboarding demo videos open once per device (before sign-in on phone widths, on Home for anyone
 * on the first visit) unless localStorage holds this key. Tests that are not about the demo start from FRESH_BROWSER:
 * a signed-out browser that has already played it, so the demo does not cover the screen. A test about the demo
 * itself starts from NEW_DEVICE. (Imports only types, so helpers.ts and the config can both use it.)
 */
export const DEMO_SEEN_KEY = "taskdrop.demo.seen.v1";

type State = { cookies: Cookie[]; origins: { origin: string; localStorage: { name: string; value: string }[] }[] };

export const FRESH_BROWSER: State = {
  cookies: [],
  origins: [{ origin: `http://localhost:${Number(process.env.E2E_PORT || 8099)}`, localStorage: [{ name: DEMO_SEEN_KEY, value: "1" }] }],
};

/** A brand-new device: nothing stored, the demo has never played. */
export const NEW_DEVICE: State = { cookies: [], origins: [] };
