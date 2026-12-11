import { useCallback, useEffect, useState } from 'react';
import { View, Text as RNText } from 'react-native';
import { useAuth } from '../providers/AuthProvider';
import { useTheme } from '../providers/ThemeProvider';
import { useMode } from '../providers/ModeProvider';
import { Icon, type IconName } from './Icon';
import { BottomSheet } from './kit';
import { Pressy, tx } from './primitives';
import {
  PERMISSION_COPY,
  PERMISSION_ORDER,
  PERMISSIONS_SHEET_COPY,
  shouldShowPermissionsSheet,
  type PermissionKind,
} from '../lib/permissionsAsk';
import { askPermissions, loadPermissionsAsked, permissionsStillToAsk, savePermissionsAsked } from '../lib/permissionsDevice';

const ICONS: Record<PermissionKind, IconName> = { location: 'pin', microphone: 'mic', notifications: 'bell' };

/**
 * The one-time first-open sheet (plan task 1.31 row G, owner 5 Dec): asks location, microphone and notifications
 * together, with one line each on why, before the walkthrough (WalkthroughHost waits for it). Shown once per device,
 * to guests and signed-in people. "Allow" raises the system prompts in order from the tap; either button closes the
 * sheet for good. The in-context asks (My location, Speak, notification settings) remain the fallback.
 */
export function PermissionsSheet() {
  const { userId, guest } = useAuth();
  const entered = Boolean(userId) || guest;
  const t = useTheme();
  const { mode } = useMode();
  const [asked, setAsked] = useState<boolean | null>(null);
  const [toAsk, setToAsk] = useState<PermissionKind[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!entered) return;
    let live = true;
    void (async () => {
      const done = await loadPermissionsAsked();
      const list = done ? [] : await permissionsStillToAsk();
      if (!live) return;
      setToAsk(list);
      setAsked(done);
      // Nothing left to ask: remember it, so it never comes up later when something changes.
      if (!done && list.length === 0) void savePermissionsAsked();
    })();
    return () => {
      live = false;
    };
  }, [entered]);

  const visible = shouldShowPermissionsSheet({ entered, asked, toAsk });
  const close = useCallback(() => {
    setAsked(true);
    void savePermissionsAsked();
  }, []);

  const allow = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    const list = toAsk;
    try {
      await askPermissions(list);
    } finally {
      setBusy(false);
      close();
    }
  }, [busy, toAsk, close]);

  // Earn wears the blue, Hire the jade (white text only on the deep shades).
  const earn = mode === 'worker';
  const hue = earn ? t.colors.purpleDeep : t.colors.accentDeep;
  const soft = earn ? t.colors.purpleSoft : t.colors.accentSoft;

  return (
    <BottomSheet visible={visible} onClose={close}>
      <View style={{ gap: 12 }} testID="permissions-sheet">
        <RNText accessibilityRole="header" style={tx('800', 20, t.colors.ink, { letterSpacing: -0.3 })}>
          {PERMISSIONS_SHEET_COPY.title}
        </RNText>
        {PERMISSION_ORDER.filter((k) => toAsk.includes(k)).map((k) => (
          <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: soft, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={ICONS[k]} size={18} color={hue} />
            </View>
            <View style={{ flex: 1 }}>
              <RNText style={tx('700', 15, t.colors.ink)}>{PERMISSION_COPY[k].label}</RNText>
              <RNText style={tx('500', 13, t.colors.muted, { lineHeight: 19 })}>{PERMISSION_COPY[k].why}</RNText>
            </View>
          </View>
        ))}
        <Pressy
          onPress={() => { void allow(); }}
          label={PERMISSIONS_SHEET_COPY.allow}
          style={{ marginTop: 4, minHeight: 52, borderRadius: 999, backgroundColor: hue, alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.7 : 1 }}
        >
          <RNText style={tx('700', 15, t.colors.onAccent)}>{PERMISSIONS_SHEET_COPY.allow}</RNText>
        </Pressy>
        <Pressy onPress={close} label={PERMISSIONS_SHEET_COPY.notNow} style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
          <RNText style={tx('600', 14, t.colors.muted)}>{PERMISSIONS_SHEET_COPY.notNow}</RNText>
        </Pressy>
      </View>
    </BottomSheet>
  );
}
