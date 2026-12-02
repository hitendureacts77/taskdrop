import React, { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Platform, useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { makeTheme, type Theme } from '../theme';
import { parseThemePref, type ThemePref } from '../lib/themePref';
import { focusRingCss, watchKeyboard } from '../lib/focusRing';

const FOCUS_STYLE_ID = 'taskdrop-focus-ring';

/**
 * Spread onto a bordered box that holds an input, so the whole box lights up
 * while the input is focused (web). Native shows no focus ring anyway.
 */
export const ring: object = Platform.OS === 'web' ? { dataSet: { ring: '1' } } : {};

/**
 * On web, react-native-web renders TextInput as a real <input>/<textarea>, so
 * the browser paints its own focus ring — an amber box that has nothing to do
 * with our palette and reads as a mistake next to the green. It is replaced
 * with the brand accent (lib/focusRing.ts): the field itself lights up -- an
 * input with its own border recolours that border, and a container marked with
 * `ring` (a search box, a phone field) gets an edge -- and keyboard users get a
 * ring on every control. No-op on native, which has no such ring.
 *
 * `side` names a RoleTheme's own sheet: it outweighs the app-wide one and goes when that side does.
 */
function useWebFocusRing(accent: string, halo: string, side?: string) {
  const id = side ? `${FOCUS_STYLE_ID}-${side.replace(/\W/g, '')}` : FOCUS_STYLE_ID;
  const root = side ? 'html:root' : 'html';
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    let el = document.getElementById(id) as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement('style');
      el.id = id;
      document.head.appendChild(el);
    }
    el.textContent = focusRingCss(accent, halo, root);
  }, [accent, halo, id, root]);
  useEffect(() => {
    if (!side) return;
    return () => {
      if (typeof document !== 'undefined') document.getElementById(id)?.remove();
    };
  }, [side, id]);
}

type ThemeCtx = {
  theme: Theme;
  pref: ThemePref;
  setPref: (p: ThemePref) => void;
  toggle: () => void;
};

const Ctx = createContext<ThemeCtx | null>(null);

/** Where the Light / Dark / System choice is kept, so it survives closing the app. */
const STORAGE_KEY = 'taskdrop.theme';

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme();
  const [pref, setPrefState] = useState<ThemePref>('system');
  // Set once the person picks a theme this session, so a slow read of the saved
  // value can never override a choice they have just made.
  const chosen = useRef(false);

  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((saved) => {
        if (alive && !chosen.current && saved !== null) setPrefState(parseThemePref(saved));
      })
      .catch(() => {
        /* nothing saved, or storage unavailable: keep System */
      });
    return () => {
      alive = false;
    };
  }, []);

  const setPref = useCallback((p: ThemePref) => {
    chosen.current = true;
    setPrefState(p);
    AsyncStorage.setItem(STORAGE_KEY, p).catch(() => {
      /* the choice still applies for this session */
    });
  }, []);

  const isDark = pref === 'system' ? system === 'dark' : pref === 'dark';
  const theme = useMemo(() => makeTheme(isDark), [isDark]);
  useWebFocusRing(theme.colors.accent, theme.colors.surface);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    return watchKeyboard(document);
  }, []);

  const value = useMemo<ThemeCtx>(
    () => ({
      theme,
      pref,
      setPref,
      toggle: () => setPref(isDark ? 'light' : 'dark'),
    }),
    [theme, pref, isDark, setPref],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/**
 * The Earn side has its own colour: royal blue where the Post side is green.
 * Wrapping the signed-in app in this swaps the accent tokens, so every
 * button, chip, tab, border and focus ring follows the mode -- nothing on the
 * worker side is left green by a screen that forgot to ask.
 */
export const WORKER_ACCENT = {
  light: {
    accent: '#2F5BEA',
    accentDeep: '#2448D8',
    accentSoft: '#EAF0FE',
    accentBorder: '#C5D3FA',
    onAccent: '#FFFFFF',
    hero: '#1E40AF',
    heroFrom: '#4069F2',
    heroMid: '#2F5BEA',
    heroTo: '#1A3BA8',
    btn: '#2F5BEA',
    onBtn: '#FFFFFF',
  },
  dark: {
    accent: '#6B8CFF',
    accentDeep: '#9DB4FF',
    accentSoft: '#172036',
    accentBorder: '#26345A',
    onAccent: '#0B1330',
    hero: '#2547BD',
    heroFrom: '#3A62E8',
    heroMid: '#2547BD',
    heroTo: '#152C7A',
    btn: '#6B8CFF',
    onBtn: '#0B1330',
  },
} as const;

export function RoleTheme({ worker, children }: { worker: boolean; children: React.ReactNode }) {
  const outer = useContext(Ctx);
  if (!outer) throw new Error('RoleTheme must be used inside ThemeProvider');
  const theme = useMemo<Theme>(() => {
    if (!worker) return outer.theme;
    const swap = outer.theme.isDark ? WORKER_ACCENT.dark : WORKER_ACCENT.light;
    return { ...outer.theme, colors: { ...outer.theme.colors, ...swap } };
  }, [outer.theme, worker]);
  const side = useId();
  useWebFocusRing(theme.colors.accent, theme.colors.surface, side);
  const value = useMemo<ThemeCtx>(() => ({ ...outer, theme }), [outer, theme]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/**
 * A person's own colour inside whichever mode you are in: a poster is green and
 * a worker is blue, so a poster's profile stays green while you browse in Earn
 * mode, and a worker's stays blue while you hire. Only the accent tokens change;
 * the tabs and header around the screen keep the mode's colour.
 */
export function PersonTheme({ role, children }: { role: 'poster' | 'worker'; children: React.ReactNode }) {
  const outer = useContext(Ctx);
  if (!outer) throw new Error('PersonTheme must be used inside ThemeProvider');
  const theme = useMemo<Theme>(() => {
    const isDark = outer.theme.isDark;
    if (role === 'worker') {
      return { ...outer.theme, colors: { ...outer.theme.colors, ...(isDark ? WORKER_ACCENT.dark : WORKER_ACCENT.light) } };
    }
    // Posters are the base palette, which the Earn mode has swapped out.
    const base = makeTheme(isDark).colors;
    const keys = Object.keys(WORKER_ACCENT.light) as (keyof typeof WORKER_ACCENT.light)[];
    const green = Object.fromEntries(keys.map((k) => [k, base[k]]));
    return { ...outer.theme, colors: { ...outer.theme.colors, ...green } };
  }, [outer.theme, role]);
  const value = useMemo<ThemeCtx>(() => ({ ...outer, theme }), [outer, theme]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): Theme {
  const c = useContext(Ctx);
  if (!c) throw new Error('useTheme must be used inside ThemeProvider');
  return c.theme;
}

export function useThemeControls() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useThemeControls must be used inside ThemeProvider');
  return c;
}
