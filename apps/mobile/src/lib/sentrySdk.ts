import * as SentryNative from '@sentry/react-native';

/**
 * Phones: the Sentry SDK is part of the app and ready at once. (The website has its own file,
 * sentrySdk.web.ts, which loads the SDK after the first screen so it is not in the first download.)
 */
export type SentrySdk = typeof SentryNative;

export function getSentry(): SentrySdk | null {
  return SentryNative;
}

export function loadSentry(): Promise<SentrySdk> {
  return Promise.resolve(SentryNative);
}

/** Phones start Sentry straight away. */
export function afterFirstPaint(run: () => void): void {
  run();
}
