/**
 * First-open "Allow these so TaskDrop works well" sheet (plan task 1.31 row G). Pure rules, no React and no
 * react-native imports, so `node --test` can run them.
 *
 * The in-context asks (My location, Speak, notification settings) stay as the fallback for "Not now".
 */

export type PermissionKind = 'location' | 'microphone' | 'notifications';
/** 'ask' = not decided yet and can be asked; 'unsupported' = this platform/browser cannot do it. */
export type PermissionState = 'granted' | 'denied' | 'ask' | 'unsupported';

/** The order the system prompts appear in. */
export const PERMISSION_ORDER: readonly PermissionKind[] = ['location', 'microphone', 'notifications'];

/** Where the device remembers the sheet was answered (one per device, not per account). */
export const PERMISSIONS_ASKED_KEY = 'taskdrop.permissions.asked.v1';

export const PERMISSION_COPY: Record<PermissionKind, { label: string; why: string }> = {
  location: { label: 'Location', why: 'see tasks and workers near you' },
  microphone: { label: 'Microphone', why: 'say your task instead of typing' },
  notifications: { label: 'Notifications', why: 'know when you get an offer or a message' },
};

export const PERMISSIONS_SHEET_COPY = {
  title: 'Allow these so TaskDrop works well',
  allow: 'Allow',
  notNow: 'Not now',
} as const;

/** Which permissions the sheet still has to ask, in prompt order: only the ones that can still be asked. */
export function permissionsToAsk(states: Partial<Record<PermissionKind, PermissionState>>): PermissionKind[] {
  return PERMISSION_ORDER.filter((k) => states[k] === 'ask');
}

/**
 * Whether the sheet shows: someone is in the app (signed in or guest), this device has not answered it, and there is
 * at least one permission left to ask. `asked` is null until the device store has been read.
 */
export function shouldShowPermissionsSheet(a: {
  entered: boolean;
  asked: boolean | null;
  toAsk: readonly PermissionKind[];
}): boolean {
  return a.entered && a.asked === false && a.toAsk.length > 0;
}

/**
 * Whether the walkthrough has to wait for the sheet: it waits while the sheet could still show or is open, and never
 * when the device has answered it or there is nothing to ask (`toAsk` is null until the states have been read).
 */
export function permissionsSheetBlocksWalkthrough(a: { asked: boolean | null; toAsk: readonly PermissionKind[] | null }): boolean {
  if (a.asked === null || a.toAsk === null) return true;
  return a.asked === false && a.toAsk.length > 0;
}
