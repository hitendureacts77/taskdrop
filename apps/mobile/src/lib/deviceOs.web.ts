/**
 * Website: appInfo.osVersion() reads the browser's user agent and never asks for the device, so expo-device
 * (and its user-agent parser, about 24 KB) stays out of the website's first script (task 2.29).
 */
export function deviceOs(): { name: string | null; version: string | null } {
  return { name: null, version: null };
}
