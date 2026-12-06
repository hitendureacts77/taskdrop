import AsyncStorage from '@react-native-async-storage/async-storage';
import { DEMO_SEEN_KEY, type DemoSide } from './demoVideos';

export { intentForSide, type DemoSide } from './demoVideos';

/**
 * The one choice in onboarding (plan task 1.33): "I want to hire" or "I want to earn", made before the demo videos and
 * before sign-in. It replaces the "What brings you to TaskDrop?" step: setup reads it to save the person's intent and
 * to open Home on that side. Kept on the device only; nothing is sent until the account exists.
 */
const SIDE_KEY = 'taskdrop.demo.side.v1';

export async function saveDemoSide(side: DemoSide): Promise<void> {
  try {
    await AsyncStorage.setItem(SIDE_KEY, side);
  } catch {
    // Not remembered: setup falls back to "both", which is what it saved before this step existed.
  }
}

export async function loadDemoSide(): Promise<DemoSide | null> {
  try {
    const v = await AsyncStorage.getItem(SIDE_KEY);
    return v === 'hire' || v === 'earn' ? v : null;
  } catch {
    return null;
  }
}

/** Whether this device has played the demo (the splash opens it once per install, before sign-in). */
export async function loadDemoSeen(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(DEMO_SEEN_KEY)) === '1';
  } catch {
    // Unreadable: treat as seen, so a broken store can never trap anyone in the demo.
    return true;
  }
}

export async function saveDemoSeen(): Promise<void> {
  try {
    await AsyncStorage.setItem(DEMO_SEEN_KEY, '1');
  } catch {
    // Not remembered: the demo opens once more next start, which is harmless.
  }
}
