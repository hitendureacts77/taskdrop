/**
 * "I am 18 or older", asked once before guest mode (H68, owner decision 25: the Terms are 18+ only).
 *
 * Signing up asks for a birth date and the server decides. A guest has no account, so this is one tap, kept on the
 * device: only that it was tapped, nothing about the person. Signing in or out does not clear it. A device that has
 * seen an under-18 birth date (lib/ageLock.ts) is refused instead of asked.
 *
 * Pure and storage-agnostic, so it is tested in Node (guestAdult.test.ts); lib/guest.ts wires it to AsyncStorage.
 */

export const GUEST_ADULT_KEY = 'taskdrop.guest.adult.v1';

/** The two calls it needs; AsyncStorage has both. */
export type GuestAdultStore = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};

export type GuestDoor = 'in' | 'ask' | 'refused';

/** What "Look around first" does: the age lock always wins, then a device that has answered goes straight in. */
export function guestDoor(a: { locked: boolean; confirmed: boolean }): GuestDoor {
  if (a.locked) return 'refused';
  return a.confirmed ? 'in' : 'ask';
}

export function createGuestAdult(store: GuestAdultStore) {
  return {
    /** Whether this device has answered. Unreadable storage counts as not yet, so it asks. */
    async confirmed(): Promise<boolean> {
      try {
        return (await store.getItem(GUEST_ADULT_KEY)) === '1';
      } catch {
        return false;
      }
    },
    /** Remember the answer. Never throws: if it is not kept, the next visit asks again. */
    async confirm(): Promise<void> {
      try {
        await store.setItem(GUEST_ADULT_KEY, '1');
      } catch {
        // Storage refused (private window).
      }
    },
  };
}
