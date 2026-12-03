import type { SupabaseClient, User } from "jsr:@supabase/supabase-js@2.116.0";
import { STANDING_REFUSAL, mustRefuse, standingOf } from "./standing.ts";
import { TOO_FAST, withinRate } from "./rateLimit.ts";
import { logServer } from "./monitoring.ts";
import { refuse, type RefusalBody } from "./refusal.ts";
import { subOf } from "./tokenSub.ts";

/**
 * Who is calling a money function, and whether they may (full app review F3, 3 Dec 2026).
 *
 * The money functions used to ask four things one after another before any work: the auth service (who is this),
 * the account's standing, the per-person speed limit, then the admin switches. These now go out together:
 *   - the gateway has already checked the token's signature (verify_jwt = true for every caller of this), so the
 *     person's id can be read from the token at once and the standing and speed-limit reads started with it;
 *   - the auth service is still asked (getUser), in parallel, because it is what refuses a token whose session was
 *     ended ("sign out everywhere"); its answer decides, and nothing here acts on the early id alone.
 * A speed-limit hit counted for a token the auth service then refuses is only ever that same person's own budget.
 */

export type CallerOk = { user: User };
export type CallerRefused = { refusal: RefusalBody; status: number };

export const SIGNED_OUT = "Your session has expired. Please sign in again.";

export async function checkCaller(
  admin: SupabaseClient,
  req: Request,
  fn: string,
  rate: { bucket: string; perMinute: number },
): Promise<CallerOk | CallerRefused> {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const early = subOf(jwt);
  // The public key alone (no person) or something that is not a token: nobody, and nothing is read for it.
  if (!early) return { refusal: refuse(SIGNED_OUT, "UNAUTHENTICATED"), status: 401 };

  const [auth, standing, within] = await Promise.all([
    admin.auth.getUser(jwt).catch(() => ({ data: { user: null }, error: new Error("auth unreachable") })),
    standingOf(admin, early),
    withinRate(admin, early, rate.bucket, rate.perMinute, (m) => void logServer("warn", fn, "rate limiter unavailable", { error: m })),
  ]);
  const user = auth.data?.user ?? null;
  if (auth.error || !user || user.id !== early) return { refusal: refuse(SIGNED_OUT, "UNAUTHENTICATED"), status: 401 };
  if (mustRefuse(standing)) {
    await logServer("warn", fn, "refused: " + standing + " account", { user_id: user.id });
    return { refusal: refuse(STANDING_REFUSAL, "UNAUTHENTICATED"), status: 401 };
  }
  if (!within) return { refusal: refuse(TOO_FAST, "RATE_LIMITED", { retryable: true }), status: 429 };
  return { user };
}
