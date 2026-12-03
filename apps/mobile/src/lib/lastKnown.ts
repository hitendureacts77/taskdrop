import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { parseKnown, serializeKnown } from './lastKnownCore';

/**
 * The last values a screen read (pulse, level, counts), kept on this device so the next first paint shows them at once
 * with a small "updating" dot instead of a blank box (review fix J7). The fresh read replaces them in place.
 * The web reads its copy straight away (localStorage); the app reads AsyncStorage a moment after the first frame.
 */
const mem = new Map<string, string>();

function readNow(key: string): string | null {
  const have = mem.get(key);
  if (have !== undefined) return have;
  if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(key);
      if (raw) mem.set(key, raw);
      return raw;
    } catch {
      return null;
    }
  }
  return null;
}

function write(key: string, raw: string) {
  mem.set(key, raw);
  if (Platform.OS === 'web') {
    try {
      localStorage.setItem(key, raw);
    } catch {
      /* a full or private browser: the value just is not kept */
    }
  } else void AsyncStorage.setItem(key, raw).catch(() => {});
}

/**
 * `fresh`: what the screen has read now (null or undefined while it is still reading). Returns what to show
 * (the fresh value, else the remembered one) and whether it is the remembered one (`updating`).
 */
export function useLastKnown<T>(key: string | null, fresh: T | null | undefined): { value: T | null; updating: boolean } {
  const [stored, setStored] = useState<T | null>(() => (key ? (parseKnown<T>(readNow(key))?.value ?? null) : null));
  const keyRef = useRef(key);
  useEffect(() => {
    keyRef.current = key;
    if (!key) return setStored(null);
    const now = parseKnown<T>(readNow(key))?.value ?? null;
    if (now !== null) return setStored(now);
    if (Platform.OS === 'web') return setStored(null);
    let alive = true;
    void AsyncStorage.getItem(key)
      .then((raw) => {
        if (!alive || !raw) return;
        mem.set(key, raw);
        setStored(parseKnown<T>(raw)?.value ?? null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key]);
  const freshJson = fresh === null || fresh === undefined ? null : JSON.stringify(fresh);
  useEffect(() => {
    if (!key || freshJson === null) return;
    write(key, serializeKnown(JSON.parse(freshJson) as T));
  }, [key, freshJson]);
  if (fresh !== null && fresh !== undefined) return { value: fresh, updating: false };
  return { value: stored, updating: stored !== null };
}
