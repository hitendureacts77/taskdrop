/**
 * The sign-up notice, as data: the consent page (components/ConsentGate.tsx) and Account & settings, Privacy & data show the
 * same words. When a line here changes in a meaningful way, change NOTICE_VERSION in the same commit: everyone is then
 * asked again, and the stored answer (consent_records, migration 442) says which version they saw.
 */
export const NOTICE_VERSION = '2026-12-23';

export const NOTICE_POINTS: readonly { data: string; why: string }[] = [
  { data: 'Mobile number, or your Google or Apple name and email', why: 'to sign you in' },
  { data: 'Date of birth', why: 'to check you are 18 or over. Never shown to others' },
  { data: 'Profile: name, username, photo, bio, skills, languages', why: 'to show you to other users' },
  { data: 'Tasks, offers, chats, photos and reviews', why: 'to run each task and settle problems' },
  { data: 'Device type, app version and IP address', why: 'to run the app and stop abuse' },
];

export const AGREE_DATA = 'I agree to TaskDrop using my data as described above';
export const AGREE_TERMS = 'I have read and accept the Terms';

export type ConsentNotice = 'signup' | 'terms' | 'crash_reports' | 'payout_details';
export type ConsentAnswer = { version: string; choice: 'agreed' | 'refused' | 'withdrawn'; at: string };
export type Consents = Partial<Record<ConsentNotice, ConsentAnswer>>;

/** Whether this account has agreed to the notice as it reads today. */
export function agreedToNotice(c: Consents | null | undefined, version: string = NOTICE_VERSION): boolean {
  return (['signup', 'terms'] as const).every((n) => c?.[n]?.choice === 'agreed' && c[n]?.version === version);
}

/** What to store for the crash report switch: turning off something this device had turned on is a withdrawal. */
export function crashChoice(on: boolean, lastSent: string | null): 'agreed' | 'refused' | 'withdrawn' {
  if (on) return 'agreed';
  return lastSent === 'agreed' || lastSent === 'withdrawn' ? 'withdrawn' : 'refused';
}
