import AsyncStorage from '@react-native-async-storage/async-storage';
import { callApi } from '../lib/gateway';
import { appPlatform, appVersion } from '../lib/appInfo';
import type { Consent } from '../lib/consent';
import { NOTICE_VERSION, agreedToNotice, crashChoice, type ConsentNotice, type Consents } from '../lib/privacyNotice';
import { callMoney } from './api/payments';

/** Privacy choices (migration 442): the stored consents, a copy of my data, my nominee, removing payout details. */

const OK_KEY = (userId: string) => `taskdrop.noticeOk.${userId}`;
const CRASH_KEY = (userId: string) => `taskdrop.crashSent.${userId}`;

export const myConsents = () => callApi<Consents>('myConsents');

export async function recordConsent(notices: ConsentNotice[], choice: 'agreed' | 'refused' | 'withdrawn'): Promise<Consents> {
  return callApi<Consents>('recordConsent', { notices, version: NOTICE_VERSION, choice, channel: appPlatform ?? 'web', appVersion });
}

/** Whether this account still has to see the sign-up notice. A yes is remembered on the device. Throws when the server cannot be asked. */
export async function noticeAgreed(userId: string): Promise<boolean> {
  if ((await AsyncStorage.getItem(OK_KEY(userId)).catch(() => null)) === NOTICE_VERSION) return true;
  if (!agreedToNotice(await myConsents())) return false;
  await AsyncStorage.setItem(OK_KEY(userId), NOTICE_VERSION).catch(() => {});
  return true;
}

export async function agreeToNotice(userId: string): Promise<void> {
  await recordConsent(['signup', 'terms'], 'agreed');
  await AsyncStorage.setItem(OK_KEY(userId), NOTICE_VERSION).catch(() => {});
}

/** Stores this device's crash report choice on the account, once per change. Quiet: the choice already holds on the device. */
export async function syncCrashChoice(userId: string, consent: Consent): Promise<void> {
  try {
    const last = await AsyncStorage.getItem(CRASH_KEY(userId));
    const choice = crashChoice(consent.analytics, last);
    if (choice === last) return;
    await recordConsent(['crash_reports'], choice);
    await AsyncStorage.setItem(CRASH_KEY(userId), choice);
  } catch {
    /* tried again at the next start */
  }
}

export const myDataCopy = () => callApi<Record<string, unknown>>('myDataCopy');

export type Nominee = { name: string; contact: string; relation: string | null };
export const myNominee = () => callApi<Nominee | null>('myNominee');
export const setMyNominee = (n: Nominee | null) =>
  callApi<null>('setMyNominee', n ? { name: n.name, contact: n.contact, relation: n.relation ?? '' } : { name: '' });

/** Needs a sign-in from the last 15 minutes; the server says so in plain words when it is older. */
export async function removePayoutDetails(): Promise<void> {
  await callMoney<{ ok?: boolean }>({ action: 'payout-remove' }, 'Could not remove your details. Nothing was changed. Please try again.');
  await recordConsent(['payout_details'], 'withdrawn').catch(() => {});
}
