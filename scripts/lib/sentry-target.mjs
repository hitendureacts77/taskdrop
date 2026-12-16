// Which Sentry organisation the website's source maps go to (plan task 2.24). A map only helps in the place the errors
// are sent to, so the choice follows the report address (DSN) the build carries, never a separate switch:
//
//   address in the EU (...ingest.de.sentry.io)   taskdrop-eu / taskdrop, SENTRY_AUTH_TOKEN_TASKDROP_EU   (staging)
//   any other address, or none                   hitendu / taskdrop, as before                           (production)
//
// A token belongs to one organisation: the EU upload never uses the old organisation's token, or the reverse.
// Tested by scripts/sentry-target.test.mjs.

/** True when the address sends to Sentry's EU servers. */
export const isEuDsn = (dsn) => /^https:\/\/[^@/\s]+@o\d+\.ingest\.de\.sentry\.io\/\d+$/.test(String(dsn ?? '').trim());

/** { org, project, tokenName, token }: where to upload, the variable the token must come from, and the token ("" when not set). */
export function sentryUploadTarget(env) {
  if (isEuDsn(env.EXPO_PUBLIC_SENTRY_DSN)) {
    return { org: 'taskdrop-eu', project: 'taskdrop', tokenName: 'SENTRY_AUTH_TOKEN_TASKDROP_EU', token: env.SENTRY_AUTH_TOKEN_TASKDROP_EU || '' };
  }
  // The token was created under the second name (Vercel, GitHub); the plain name is accepted too.
  return { org: 'hitendu', project: 'taskdrop', tokenName: 'SENTRY_AUTH_TOKEN_TASKDROP_USERAPP', token: env.SENTRY_AUTH_TOKEN || env.SENTRY_AUTH_TOKEN_TASKDROP_USERAPP || '' };
}
