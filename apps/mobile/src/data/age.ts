import AsyncStorage from '@react-native-async-storage/async-storage';
import { isoDay } from '@taskdrop/rules';
import { callApi } from '../lib/gateway';
import { supabase } from '../lib/supabase';
import { createAgeLock } from '../lib/ageLock';

/**
 * The age check (migration 082). Every account answers "When were you born?"
 * once; the server records it and turns away anyone under MIN_SIGNUP_AGE.
 *
 * A pass is remembered on the device per account, so a signed-in launch does
 * not wait on the network to know it may show the app. A turn-away is
 * remembered on the device too, for good (owner, 3 Dec 2026, the way
 * Instagram/Facebook do it; lib/ageLock.ts): the birth step on this device then
 * shows the refusal and a way to contact support, never a date field. The
 * server refuses the same number or email on any device (migration 308).
 * Only support can put a wrong birth date right (migration 335): the account
 * then passes on the server, so the device's lock no longer matters to it.
 */

/** The under-18 lock on this device (AsyncStorage; localStorage on the web). */
export const ageLock = createAgeLock(AsyncStorage);

export type AgeStatus = 'ok' | 'needed';

const OK_KEY = (userId: string) => `taskdrop.ageOk.${userId}`;

const listeners = new Set<(userId: string, status: AgeStatus) => void>();

/** Hear about an account passing the check (AccessScreen records it mid-sign-up). */
export function onAgeStatus(fn: (userId: string, status: AgeStatus) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

async function rememberOk(userId: string): Promise<void> {
  await AsyncStorage.setItem(OK_KEY(userId), '1').catch(() => {});
  listeners.forEach((fn) => fn(userId, 'ok'));
}

/** Whether this account still has to answer. Throws when the server cannot be asked. */
export async function ageStatus(userId: string): Promise<AgeStatus> {
  if (await AsyncStorage.getItem(OK_KEY(userId)).catch(() => null)) return 'ok';
  if (await callApi<boolean>('ageStatus')) {
    await rememberOk(userId);
    return 'ok';
  }
  // Support may have corrected the birth date before this account existed. No answer here only means "ask".
  if (await callApi<boolean>('useAgeFix').catch(() => false)) {
    await rememberOk(userId);
    return 'ok';
  }
  return 'needed';
}

/**
 * "Support fixed my birth date" on a locked device made this account a moment ago. 'blocked' means support did not:
 * the server has deleted the new account again, and the caller should sign out.
 */
export async function claimSupportFix(): Promise<'ok' | 'blocked'> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('Sign in first');
  if (!(await callApi<boolean>('useAgeFix', { closeUnused: true }))) return 'blocked';
  await rememberOk(auth.user.id);
  return 'ok';
}

/**
 * Record the signed-in person's date of birth. 'blocked' means they are under
 * the minimum: the server has already deleted or suspended the account, and
 * the caller should sign out.
 */
export async function recordBirthDate(birth: Date): Promise<'ok' | 'blocked'> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('Sign in first');
  const data = await callApi<string>('recordBirthDate', { birthDate: isoDay(birth) });
  if (data === 'ok') {
    await rememberOk(auth.user.id);
    return 'ok';
  }
  await ageLock.lock();
  return 'blocked';
}
