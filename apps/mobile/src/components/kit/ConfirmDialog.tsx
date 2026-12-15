import React, { useEffect, useRef } from 'react';
import { Platform, View, Text as RNText, Pressable, Modal, Animated, ActivityIndicator, Keyboard } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Icon, type IconName } from '../Icon';
import { desktopButtonBox, hoverLighten, tx, type PressState } from '../primitives';
import { desktopUi } from '../../theme';
import { useLayout } from '../../lib/layout';
import type { Point } from '../../lib/consequences';
import { PointList } from './PointList';

/**
 * "Are you sure?" -- for the taps that cannot be taken back (closing a task,
 * releasing money). A centred card rather than a sheet, so it reads as a
 * question that has to be answered, not a menu.
 */
export function ConfirmDialog({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel = 'Go back',
  danger = false,
  busy = false,
  icon = 'shield',
  points,
  extra,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  title: string;
  message?: string;
  /** What happens if they go on: two to four short lines from lib/consequences. */
  points?: readonly Point[];
  /** Anything extra under the message, above the buttons (a help row, a link). */
  extra?: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  icon?: IconName;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useTheme();
  const pop = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!visible) {
      pop.setValue(0);
      return;
    }
    const anim = Animated.spring(pop, { toValue: 1, useNativeDriver: Platform.OS !== 'web', friction: 8, tension: 110 });
    anim.start();
    return () => anim.stop();
  }, [visible, pop]);
  const scale = pop.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] });
  // The question is centred, so an open keyboard would cover its buttons on a short phone (plan task 1.8).
  useEffect(() => {
    if (visible) Keyboard.dismiss();
  }, [visible]);
  const tone = danger ? t.colors.signalDeep : t.colors.btn;
  const toneIcon = danger ? t.colors.signal : t.colors.accent;
  const onTone = danger ? t.colors.onSignal : t.colors.onBtn;
  const toneSoft = danger ? t.colors.signalSoft : t.colors.accentSoft;
  const { desktop } = useLayout();
  const box = desktop ? desktopButtonBox('lg') : null;
  const buttonText = desktop ? desktopUi.button.lg.fontSize : 14;

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={busy ? () => {} : onCancel} statusBarTranslucent>
      <Animated.View
        style={{ flex: 1, backgroundColor: 'rgba(8,10,12,0.5)', justifyContent: 'center', alignItems: 'center', padding: 28, opacity: pop }}
      >
        <Pressable accessibilityRole="button" accessibilityLabel="Close" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }} onPress={busy ? undefined : onCancel} />
        <Animated.View
          accessibilityRole="alert"
          style={{
            backgroundColor: t.colors.bg,
            borderRadius: desktop ? desktopUi.radius.hero : 26,
            padding: desktop ? 24 : 22,
            width: '100%',
            maxWidth: 440,
            transform: [{ scale }],
            shadowColor: '#000',
            shadowOpacity: 0.25,
            shadowRadius: 24,
            shadowOffset: { width: 0, height: 10 },
            elevation: 12,
          }}
        >
          <View
            style={{ width: 52, height: 52, borderRadius: 17, backgroundColor: toneSoft, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name={icon} size={24} color={toneIcon} strokeWidth={2} />
          </View>
          <RNText style={tx(desktop ? '700' : '800', desktop ? desktopUi.type.cardTitle.fontSize : 19, t.colors.ink, { marginTop: 14, letterSpacing: -0.3 })}>{title}</RNText>
          {message ? <RNText style={tx('400', desktop ? 15 : 14, t.colors.text, { marginTop: 8, lineHeight: desktop ? 22 : 21 })}>{message}</RNText> : null}
          {points?.length ? <PointList points={points} style={{ marginTop: 14 }} /> : null}
          {extra}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 22 }}>
            <Pressable
              onPress={onCancel}
              disabled={busy}
              accessibilityRole="button"
              style={({ pressed, hovered }: PressState) => ({
                flex: 1,
                minHeight: 50,
                paddingVertical: 14,
                paddingHorizontal: 14,
                borderRadius: 999,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: 1.5,
                borderColor: t.colors.line,
                transform: [{ scale: pressed ? 0.97 : 1 }],
                ...box,
                ...(desktop ? { borderWidth: 1, backgroundColor: hovered ? t.colors.surface2 : t.colors.surface } : null),
              })}
            >
              <RNText style={tx('700', buttonText, t.colors.ink, { textAlign: 'center' })}>{cancelLabel}</RNText>
            </Pressable>
            <Pressable
              onPress={onConfirm}
              disabled={busy}
              accessibilityRole="button"
              style={({ pressed, hovered }: PressState) => ({
                flex: 1.3,
                minHeight: 50,
                paddingVertical: 14,
                paddingHorizontal: 14,
                borderRadius: 999,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: tone,
                opacity: busy ? 0.7 : 1,
                transform: [{ scale: pressed ? 0.97 : 1 }],
                ...box,
                ...(desktop && hovered && !busy ? hoverLighten : null),
              })}
            >
              {busy ? (
                <ActivityIndicator color={onTone} />
              ) : (
                <RNText style={tx(desktop ? '700' : '800', buttonText, onTone, { textAlign: 'center' })}>{confirmLabel}</RNText>
              )}
            </Pressable>
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}
