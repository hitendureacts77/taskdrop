/**
 * WhatsApp sign-in (plan S.6): the pure decisions behind the waiting screen, so they can be tested without a phone.
 * The screen (AccessScreen) owns the timers and the network; this file only answers "what now?".
 */
import type { WhatsAppStatus } from '../providers/AuthProvider';

/** How often the waiting screen asks the server whether the message arrived. */
export const WA_POLL_MS = 2500;

/** What the screen should do after one answer from the server. */
export type WaStep =
  | { kind: 'keep-waiting' }
  | { kind: 'expired'; message: string }
  | { kind: 'ask-birth'; phoneLast4: string | null }
  | { kind: 'signed-in'; isNew: boolean };

export const WA_EXPIRED_MESSAGE = 'That took too long. Try again.';

export function nextWaStep(s: WhatsAppStatus): WaStep {
  switch (s.status) {
    case 'expired':
      return { kind: 'expired', message: WA_EXPIRED_MESSAGE };
    case 'needsAccount':
      return { kind: 'ask-birth', phoneLast4: s.phoneLast4 };
    case 'signedIn':
      return { kind: 'signed-in', isNew: s.isNew };
    default:
      return { kind: 'keep-waiting' };
  }
}

/** Polling runs only while the waiting stage is open, a check is not already in flight, and the screen is still here. */
export function shouldPoll(o: { stageOpen: boolean; inFlight: boolean; mounted: boolean }): boolean {
  return o.stageOpen && !o.inFlight && o.mounted;
}

/** The masked number shown on the birth-date step, e.g. "+91 ••••••4321". Only the last four digits ever reach the app. */
export function maskedMobile(last4: string | null): string {
  return last4 && /^[0-9]{4}$/.test(last4) ? `+91 ${'•'.repeat(6)}${last4}` : '+91 your number';
}
