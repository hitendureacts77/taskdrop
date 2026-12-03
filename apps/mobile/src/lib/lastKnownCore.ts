// Pure parts of the "last known values" cache (review fix J7), so node tests can import them.

/** The longest a remembered value may be shown as "updating" before it is dropped: a week. */
export const KNOWN_MAX_AGE_MS = 7 * 86_400_000;

export type Known<T> = { at: number; value: T };

export const knownKey = (who: string | null, name: string) => `td.known.${who ?? 'guest'}.${name}`;

export function serializeKnown<T>(value: T, now: number = Date.now()): string {
  return JSON.stringify({ at: now, value } satisfies Known<T>);
}

/** The remembered value, or null when it is missing, broken or older than a week. */
export function parseKnown<T>(raw: string | null | undefined, now: number = Date.now()): Known<T> | null {
  if (!raw) return null;
  try {
    const k = JSON.parse(raw) as Known<T>;
    if (!k || typeof k.at !== 'number' || k.value === undefined || k.value === null) return null;
    if (now - k.at > KNOWN_MAX_AGE_MS || k.at > now + 60_000) return null;
    return k;
  } catch {
    return null;
  }
}
