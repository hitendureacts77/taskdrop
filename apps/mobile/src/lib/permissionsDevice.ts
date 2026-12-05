import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { Platform } from 'react-native';
import { locationPermission } from './location';
import { askForPush, pushPermission } from './push';
import { askMic, micPermission } from './speech';
import {
  PERMISSION_ORDER,
  PERMISSIONS_ASKED_KEY,
  permissionsToAsk,
  type PermissionKind,
  type PermissionState,
} from './permissionsAsk';

/** Whether this device already answered the first-open sheet. An unreadable store counts as answered. */
export async function loadPermissionsAsked(): Promise<boolean> {
  // Automated browsers (Playwright sets navigator.webdriver) never see the sheet, so e2e tests that open the app
  // fresh are not blocked; `taskdrop.permissions.force` = '1' brings it back for a test of the sheet itself.
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.webdriver) {
    try {
      if (globalThis.localStorage?.getItem('taskdrop.permissions.force') !== '1') return true;
    } catch {
      return true;
    }
  }
  try {
    return (await AsyncStorage.getItem(PERMISSIONS_ASKED_KEY)) === '1';
  } catch {
    return true;
  }
}

export async function savePermissionsAsked(): Promise<void> {
  try {
    await AsyncStorage.setItem(PERMISSIONS_ASKED_KEY, '1');
  } catch {
    /* not remembered: the sheet shows once more next start, which is harmless */
  }
}

async function locationState(): Promise<PermissionState> {
  try {
    const p = await locationPermission();
    if (p.granted) return 'granted';
    return p.canAskAgain ? 'ask' : 'denied';
  } catch {
    return 'unsupported';
  }
}

/** What the system says about each permission now, without asking anything. */
export async function readPermissionStates(): Promise<Record<PermissionKind, PermissionState>> {
  const [location, microphone, notifications] = await Promise.all([
    locationState(),
    micPermission().catch((): PermissionState => 'unsupported'),
    pushPermission().catch((): PermissionState => 'unsupported'),
  ]);
  return { location, microphone, notifications };
}

export async function permissionsStillToAsk(): Promise<PermissionKind[]> {
  return permissionsToAsk(await readPermissionStates());
}

/** Raise the system prompts one after another. Each is isolated: one failing never stops the next. */
export async function askPermissions(kinds: readonly PermissionKind[]): Promise<void> {
  for (const k of PERMISSION_ORDER) {
    if (!kinds.includes(k)) continue;
    try {
      if (k === 'location') await Location.requestForegroundPermissionsAsync();
      else if (k === 'microphone') await askMic();
      else await askForPush();
    } catch {
      /* declined or unavailable: the in-context asks stay as the fallback */
    }
  }
}
