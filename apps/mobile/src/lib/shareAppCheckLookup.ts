/** Share a web App Check lookup across concurrent gateway calls. Firebase puts
 * the provider into a day-long backoff after a 403/404. Re-entering getToken
 * during that backoff logs a warning per request without making a new exchange.
 * Recheck after a minute in case the SDK has obtained a token in the meantime.
 * Never store a token here or extend a timeout past the existing caller budget.
 */
export function shareAppCheckLookup<T>(lookup: () => Promise<T>, now = Date.now) {
  let pending: Promise<T | null> | undefined;
  let retryAt = 0;
  return () => {
    if (now() < retryAt) return Promise.resolve(null);
    pending ??= Promise.resolve().then(lookup).catch((error: unknown) => {
      const { code, customData } = (error ?? {}) as { code?: string; customData?: { httpStatus?: number } };
      const status = customData?.httpStatus;
      if ((code === 'appCheck/initial-throttle' || code === 'appCheck/throttled') &&
          (status === 403 || status === 404)) {
        retryAt = now() + 60_000;
      }
      throw error;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}
