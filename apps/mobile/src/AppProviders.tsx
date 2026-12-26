import { useCallback, useState, type ReactNode } from 'react';
import { RetryStartup, StartupWait } from './components/StartupWait';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { FontDisplay, useFonts } from 'expo-font';
// One path per weight: the package's front door pulls all 14 files into every build and update.
import { PlusJakartaSans_400Regular } from '@expo-google-fonts/plus-jakarta-sans/400Regular';
import { PlusJakartaSans_500Medium } from '@expo-google-fonts/plus-jakarta-sans/500Medium';
import { PlusJakartaSans_600SemiBold } from '@expo-google-fonts/plus-jakarta-sans/600SemiBold';
import { PlusJakartaSans_700Bold } from '@expo-google-fonts/plus-jakarta-sans/700Bold';
import { PlusJakartaSans_800ExtraBold } from '@expo-google-fonts/plus-jakarta-sans/800ExtraBold';
import { ThemeProvider, useTheme } from './providers/ThemeProvider';
import { ModeProvider } from './providers/ModeProvider';
import { AppStateProvider } from './providers/AppStateProvider';
import { AuthProvider } from './providers/AuthProvider';
import { SyncProvider } from './providers/SyncProvider';
import { useNav } from './providers/NavProvider';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppGate } from './components/AppGate';
import { PushBridge } from './components/PushBridge';
import { SessionWatch } from './components/SessionWatch';
import { UsernameGate } from './components/UsernameGate';
import { NewPasswordPrompt } from './components/NewPasswordPrompt';
import { GuestAgeGate } from './components/GuestAgeGate';
import { PresenceBeat } from './components/PresenceBeat';
import { HomeWidgets } from './widgets/HomeWidgets';
import { refreshAppConfig } from './lib/appConfig';
import { appCheckHeaders } from './lib/appCheck';
// Loaded at start on purpose (inline requires would put it off to the first server call): it hears who is
// signed in, so that is known before the first read (lib/freshness.ts).
import './lib/gateway';

// Ask for the admin panel's switches as the script loads, instead of when AppGate mounts (P2-48: on a slow
// link that was 4.4 s in). AppGate's own start-up call joins this one, or finds its answer still fresh.
void refreshAppConfig();

// Android: get the App Check token ready now. The first server call otherwise waits for it (up to 3 s).
if (process.env.EXPO_OS === 'android') void appCheckHeaders();

const FONTS = {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
};
// The website draws in the system face straight away and swaps each weight in as its file lands.
const FONT_SOURCES =
  process.env.EXPO_OS === 'web'
    ? Object.fromEntries(Object.entries(FONTS).map(([name, uri]) => [name, { uri, display: FontDisplay.SWAP }]))
    : FONTS;

/**
 * Phones wait for the font files (they are inside the app, so this is short): Android would not redraw text
 * already on screen in the new face. This sits inside the providers, so the saved sign-in is read at the same
 * time and not after. The website never waits. If loading fails, the system face is used.
 */
function FontGate({ children }: { children: ReactNode }) {
  const [fontsLoaded, fontError] = useFonts(FONT_SOURCES);
  if (process.env.EXPO_OS !== 'web' && !fontsLoaded && !fontError) {
    return <StartupWait />;
  }
  return <>{children}</>;
}

/**
 * Wraps the current screen. A crash inside it shows the "try again" page, and
 * moving to another screen tries again on its own, so one broken screen never
 * takes the whole app down with it.
 */
export function ScreenBoundary({ home, children }: { home: 'home' | 'splash'; children: ReactNode }) {
  const { screen, reset } = useNav();
  return (
    <ErrorBoundary resetKey={screen} onHome={() => reset(home)}>
      {children}
    </ErrorBoundary>
  );
}

/** Status bar icons follow the app's own theme (light/dark/system), not the phone's. */
export function ThemedStatusBar() {
  const t = useTheme();
  return <StatusBar style={t.isDark ? 'light' : 'dark'} />;
}

/** No UI of their own: if one throws, the screen carries on without it. */
export function Background() {
  return (
    <ErrorBoundary silent>
      <PushBridge />
      <SessionWatch />
      <UsernameGate />
      <NewPasswordPrompt />
      <GuestAgeGate />
      <PresenceBeat />
      {/* Android home-screen widgets: kept current while the app is open, and their taps opened. */}
      <HomeWidgets />
    </ErrorBoundary>
  );
}

/**
 * Fonts and every provider the app needs, shared by the web entry (App.tsx)
 * and the native tabs layout (app/_layout.tsx). Navigation sits below this.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((previous) => previous + 1), []);
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <RetryStartup.Provider value={retry}>
          <AuthProvider key={attempt}>
            <ModeProvider initial="worker">
              <AppStateProvider>
                <SyncProvider>
                  <FontGate>
                    {/* Maintenance, "update the app" and the announcement banner, from the admin panel. */}
                    <AppGate>{children}</AppGate>
                  </FontGate>
                </SyncProvider>
              </AppStateProvider>
            </ModeProvider>
          </AuthProvider>
        </RetryStartup.Provider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
