/**
 * The under-18 lock on this device (owner, 3 Dec 2026: "do it the way Instagram/Facebook do").
 *
 * Once a birth date under MIN_SIGNUP_AGE is typed here, or the server turns an account away, the
 * phone or browser remembers it, and every later "When were you born?" on it shows the refusal
 * instead of a date field. Typing an older date is never a way back: that is an appeal to support
 * (and, on the server, migration 308 refuses the same number or email on any device).
 *
 * Only the fact and the day it happened are kept: never the birth date, the number or the account.
 * Sign-out does not clear it. Pure and storage-agnostic, so it is tested in Node (ageLock.test.ts);
 * data/age.ts wires it to AsyncStorage (localStorage on the web).
 */

export const AGE_LOCK_KEY = 'taskdrop.ageLock';

/** The two calls the lock needs; AsyncStorage has both. */
export type AgeLockStore = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};

/** What is written: a version and when. Nothing about the person. */
export function lockRecord(now: Date): string {
  return JSON.stringify({ v: 1, at: now.toISOString() });
}

/** Any value at the key counts as locked, even one this version cannot read (it fails closed). */
export function isLockRecord(raw: string | null | undefined): boolean {
  return typeof raw === 'string' && raw.length > 0;
}

export type BirthStep = 'locked' | 'under' | 'ok';

/**
 * What the birth step does with a typed date: a locked device refuses it whatever it says, a date
 * under the minimum refuses it (and locks), and anything else may go on to the server.
 */
export function birthStep(locked: boolean, age: number, minAge: number): BirthStep {
  if (locked) return 'locked';
  return age < minAge ? 'under' : 'ok';
}

export function createAgeLock(store: AgeLockStore, now: () => Date = () => new Date()) {
  return {
    /** Whether this device has seen an under-age answer. Unreadable storage counts as not locked. */
    async isLocked(): Promise<boolean> {
      try {
        return isLockRecord(await store.getItem(AGE_LOCK_KEY));
      } catch {
        return false;
      }
    },
    /** Remember an under-age answer on this device. Never throws. */
    async lock(): Promise<void> {
      try {
        await store.setItem(AGE_LOCK_KEY, lockRecord(now()));
      } catch {
        // Storage refused (private window): the server still refuses the account itself.
      }
    },
  };
}

export type AgeLock = ReturnType<typeof createAgeLock>;
