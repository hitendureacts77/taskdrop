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

/**
 * Pages a signed-out visitor can open straight from a shared link (the same list as OPEN_TO_ALL in
 * navigation/webAddress.ts, minus the legal and help pages): a task, a person's profile and the ideas board.
 * They get the one-tap question before the page. Terms, Privacy, Support and the other public pages, the sign-in
 * pages, the download page and payment returns are not here, so they never ask.
 */
export const SHARED_LINK_SCREENS: readonly string[] = ['taskDetail', 'publicProfile', 'ideas'];

/**
 * What a shared link does for this visitor. Signed-in people and guests are never asked here; a page outside
 * SHARED_LINK_SCREENS is never asked. Like guestDoor, the age lock wins ('refused'), then a device that has
 * answered goes straight in.
 */
export function sharedLinkDoor(a: { screen: string; signedIn: boolean; guest: boolean; locked: boolean; confirmed: boolean }): GuestDoor {
  if (a.signedIn || a.guest || !SHARED_LINK_SCREENS.includes(a.screen)) return 'in';
  return guestDoor(a);
}
