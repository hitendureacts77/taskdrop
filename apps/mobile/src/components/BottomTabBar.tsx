import { useEffect, useState } from 'react';
import { View, Pressable, Text as RNText } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../providers/ThemeProvider';
import { useNav, type ScreenName } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { fontFamilyFor } from '../theme';
import { useAuth } from '../providers/AuthProvider';
import { countNeedsAttention } from '../data/api';
import { linkTo } from '../lib/webLink';
import { pathForEntry } from '../navigation/webAddress';

/** The bar's height above the bottom safe area, as Android's own (the floating pill sits above it). */
export const TAB_BAR_HEIGHT = 80;

// The Android app's tab icons (Material, outlined; Apache 2.0), so the website's bar looks the same.
const ICONS = {
  home: 'M12 5.69l5 4.5V18h-2v-6H9v6H7v-7.81l5-4.5M12 3L2 12h3v8h6v-6h2v6h6v-8h3L12 3z',
  map: 'M20.5 3l-.16.03L15 5.1 9 3 3.36 4.9c-.21.07-.36.25-.36.48V20.5c0 .28.22.5.5.5l.16-.03L9 18.9l6 2.1 5.64-1.9c.21-.07.36-.25.36-.48V3.5c0-.28-.22-.5-.5-.5zM10 5.47l4 1.4v11.66l-4-1.4V5.47zm-5 .99l3-1.01v11.7l-3 1.16V6.46zm14 11.08l-3 1.01V6.86l3-1.16v11.84z',
  assignment: 'M19 3h-4.18C14.4 1.84 13.3 1 12 1s-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-7-.25c.41 0 .75.34.75.75s-.34.75-.75.75-.75-.34-.75-.75.34-.75.75-.75zM19 19H5V5h14v14zM7 7h10v2H7zm0 4h10v2H7zm0 4h7v2H7z',
  wallet: 'M21 7.28V5c0-1.1-.9-2-2-2H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2v-2.28c.59-.35 1-.98 1-1.72V9c0-.74-.41-1.37-1-1.72zM20 9v6h-7V9h7zM5 19V5h14v2h-6c-1.1 0-2 .9-2 2v6c0 1.1.9 2 2 2h6v2H5zm11-5.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3z',
  person: 'M12 5.9a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2m0 9c2.970 0 6.100 1.460 6.100 2.100v1.100H5.900V17c0-.640 3.130-2.100 6.100-2.100M12 4C9.790 4 8 5.790 8 8s1.790 4 4 4 4-1.790 4-4-1.790-4-4-4zm0 9c-2.670 0-8 1.340-8 4v3h16v-3c0-2.660-5.330-4-8-4z',
} as const;

/** 5-tab bar: Home · Explore · My Tasks (My Work) · Wallet · Profile. Web phones; it mirrors the app's native bar. */
export function BottomTabBar() {
  const t = useTheme();
  const { screen, go } = useNav();
  const { mode } = useMode();
  const { userId } = useAuth();
  const insets = useSafeAreaInsets();

  // How many things are actually waiting on this person. Re-read whenever they
  // move around the app, which is the moment the answer can have changed.
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    if (!userId) {
      // A guest after a sign-out must not keep the last account's badge.
      setWaiting(0);
      return;
    }
    let alive = true;
    countNeedsAttention(userId, mode === 'worker' ? 'worker' : 'poster')
      .then((n) => alive && setWaiting(n))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, mode, screen]);


  const tabs: Array<{ key: ScreenName; icon: keyof typeof ICONS; label: string }> = [
    { key: 'home', icon: 'home', label: 'Home' },
    // Earn calls this tab Find work, as the phone's native tabs already do.
    { key: 'explore', icon: 'map', label: mode === 'worker' ? 'Find work' : 'Explore' },
    { key: 'myTasks', icon: 'assignment', label: mode === 'worker' ? 'My Work' : 'My Tasks' },
    { key: 'wallet', icon: 'wallet', label: 'Wallet' },
    { key: 'profile', icon: 'person', label: 'Profile' },
  ];

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        height: TAB_BAR_HEIGHT + insets.bottom,
        backgroundColor: t.colors.surface,
        paddingTop: 12,
        paddingBottom: insets.bottom,
      }}
    >
      {tabs.map((tab) => {
        const active = screen === tab.key;
        const color = active ? t.colors.accentDeep : t.colors.muted;
        return (
          <Pressable
            key={tab.key}
            {...linkTo(pathForEntry(tab.key, {}, mode), () => go(tab.key, {}, { tab: true }))}
            {...(active ? ({ 'aria-current': 'page' } as object) : null)}
            accessibilityRole="tab"
            accessibilityLabel={
              tab.key === 'myTasks' && waiting > 0
                ? `${tab.label}, ${waiting} needing attention`
                : tab.label
            }
            accessibilityState={{ selected: active }}
            style={({ pressed }) => ({
              alignItems: 'center',
              flex: 1,
              gap: 4,
              minHeight: 52,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <View
              style={{
                width: 64,
                height: 32,
                borderRadius: 16,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: active ? t.colors.accentSoft : 'transparent',
              }}
            >
              <Svg width={24} height={24} viewBox="0 0 24 24">
                <Path d={ICONS[tab.icon]} fill={color} />
              </Svg>
              {tab.key === 'myTasks' && waiting > 0 && (
                <View
                  style={{
                    position: 'absolute',
                    top: 1,
                    left: 34,
                    minWidth: 16,
                    height: 16,
                    borderRadius: 999,
                    paddingHorizontal: 4,
                    backgroundColor: t.colors.signalFill,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <RNText style={{ fontSize: 11, color: '#FFFFFF', fontFamily: fontFamilyFor('600') }}>
                    {waiting > 9 ? '9+' : waiting}
                  </RNText>
                </View>
              )}
            </View>
            <RNText style={{ fontSize: 11, lineHeight: 16, color, fontFamily: fontFamilyFor(active ? '700' : '600') }} numberOfLines={1}>
              {tab.label}
            </RNText>
          </Pressable>
        );
      })}
    </View>
  );
}
