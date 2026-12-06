/**
 * Which files app-media serves, kept apart from index.ts so the unit test can run it. Only the onboarding demo
 * videos and their pictures, by exact name pattern: no folders, no "..", nothing a user uploaded.
 */

/** A signed link lasts at most an hour (the same limit as every Storage link, scripts/check-private-files.mjs). */
export const SIGNED_SECONDS = 60 * 60;
/** One link is handed out again for 50 minutes, so it always has at least 10 minutes left when the player opens it. */
export const KEEP_MS = 50 * 60 * 1000;

const ALLOWED = /^onboarding\/demo-(hire|earn|map)-v\d{1,3}\.(mp4|jpg)$/;

/** The file asked for, from the request path (…/app-media/<file>), or null if it is not one this serves. */
export function appMediaPath(pathname: string): string | null {
  const at = pathname.indexOf("/app-media/");
  if (at < 0) return null;
  let file: string;
  try {
    file = decodeURIComponent(pathname.slice(at + "/app-media/".length));
  } catch {
    return null;
  }
  return ALLOWED.test(file) ? file : null;
}
