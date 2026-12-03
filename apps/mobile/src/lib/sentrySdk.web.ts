/**
 * Website: the Sentry SDK is its own script, fetched after the first screen is up (speed review: Sentry
 * late-load). `import type` costs nothing; only the dynamic import below pulls the SDK in.
 */
export type SentrySdk = typeof import('@sentry/react-native');

let sdk: SentrySdk | null = null;
let loading: Promise<SentrySdk> | null = null;

/** The SDK once it has loaded, else null. */
export function getSentry(): SentrySdk | null {
  return sdk;
}

export function loadSentry(): Promise<SentrySdk> {
  loading ??= import('@sentry/react-native').then((m) => (sdk = m));
  return loading;
}

/** Runs `run` when the browser is idle after the first paint (at most ~3 s later). */
export function afterFirstPaint(run: () => void): void {
  const w = globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(run, { timeout: 3000 });
  else setTimeout(run, 1500);
}
