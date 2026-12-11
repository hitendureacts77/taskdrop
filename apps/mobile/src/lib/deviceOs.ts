import * as Device from 'expo-device';

/** The phone's operating system name and version (iOS and Android). The website has its own file: deviceOs.web.ts. */
export function deviceOs(): { name: string | null; version: string | null } {
  return { name: Device.osName, version: Device.osVersion };
}
