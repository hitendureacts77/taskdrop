import React, { useEffect, useRef } from 'react';
import {
  Platform,
  View,
  Text as RNText,
  Pressable,
  Modal,
  Animated,
  KeyboardAvoidingView,
  type ViewInstance,
} from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Icon } from '../Icon';
import { tx } from '../primitives';
import { desktopUi } from '../../theme';
import { useLayout } from '../../lib/layout';
import { useKeyboardClearance } from '../../lib/useKeyboardClearance';
import { KeyboardScrollView } from '../KeyboardScrollView';

/** A modal sheet that rises from the bottom, like DateTimeSheet's. */
export function BottomSheet({
  visible,
  onClose,
  title,
  subtitle,
  children,
  footer,
  maxHeight = '88%',
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxHeight?: `${number}%`;
}) {
  const t = useTheme();
  const { desktop, tablet, nativeWide } = useLayout();
  const dialog = desktop || tablet || nativeWide;
  const rise = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!visible) {
      rise.setValue(0);
      return;
    }
    // Phone: a spring rise from the bottom edge (SYS-Motion "sheet", 380 ms).
    // Wider screens: a centred dialog that scales and fades in.
    const anim = dialog
      ? Animated.timing(rise, { toValue: 1, duration: 260, useNativeDriver: Platform.OS !== 'web' })
      : Animated.spring(rise, { toValue: 1, useNativeDriver: Platform.OS !== 'web', friction: 10, tension: 68 });
    anim.start();
    return () => anim.stop();
  }, [visible, rise, dialog]);
  // A sheet with a text box is lifted by whatever the keyboard still covers (plan task 1.8).
  const panelRef = useRef<ViewInstance>(null);
  const panelLift = useKeyboardClearance(panelRef);
  const sheetY = rise.interpolate({ inputRange: [0, 1], outputRange: [dialog ? 12 : 520, 0] });
  const sheetScale = rise.interpolate({ inputRange: [0, 1], outputRange: [dialog ? 0.94 : 1, 1] });

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior="padding"
      >
        <Animated.View
          style={{
            flex: 1,
            justifyContent: dialog ? 'center' : 'flex-end',
            alignItems: dialog ? 'center' : 'stretch',
            backgroundColor: 'rgba(8,10,12,0.5)',
            opacity: rise,
          }}
        >
          <Pressable
            accessibilityRole="button"
            style={dialog ? { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 } : { flex: 1 }}
            onPress={onClose}
            accessibilityLabel="Close"
          />
          <Animated.View
            ref={panelRef}
            style={{
              backgroundColor: t.colors.bg,
              borderTopLeftRadius: 28,
              borderTopRightRadius: 28,
              ...(dialog ? { borderRadius: desktop ? desktopUi.radius.hero : 28, width: 560, maxWidth: '92%' as const } : null),
              paddingBottom: 20,
              marginBottom: panelLift,
              maxHeight,
              shadowColor: '#000',
              shadowOpacity: 0.25,
              shadowRadius: 30,
              shadowOffset: { width: 0, height: -6 },
              elevation: 16,
              transform: [{ translateY: sheetY }, { scale: sheetScale }],
            }}
          >
            {dialog ? (
              <View style={{ height: 10 }} />
            ) : (
              <View style={{ paddingTop: 12, alignItems: 'center' }}>
                <View style={{ width: 40, height: 4, borderRadius: 999, backgroundColor: t.colors.line }} />
              </View>
            )}
            {title ? (
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 20, paddingTop: 14 }}>
                <View style={{ flex: 1 }}>
                  <RNText style={desktop ? tx('700', desktopUi.type.section.fontSize, t.colors.ink, { letterSpacing: -0.4 }) : tx('800', 21, t.colors.ink, { letterSpacing: -0.5 })}>{title}</RNText>
                  {subtitle ? (
                    <RNText style={tx('400', 13, t.colors.muted, { marginTop: 4, lineHeight: 19 })}>{subtitle}</RNText>
                  ) : null}
                </View>
                <Pressable
                  onPress={onClose}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  style={({ pressed }) => ({
                    width: 34,
                    height: 34,
                    borderRadius: 999,
                    backgroundColor: t.colors.surface2,
                    alignItems: 'center',
                    justifyContent: 'center',
                    transform: [{ scale: pressed ? 0.92 : 1 }],
                  })}
                >
                  <Icon name="close" size={17} color={t.colors.text} />
                </Pressable>
              </View>
            ) : null}
            <KeyboardScrollView showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 14, paddingBottom: 6 }}
              keyboardShouldPersistTaps="handled"
            >
              {children}
            </KeyboardScrollView>
            {footer ? <View style={{ paddingHorizontal: 20, paddingTop: 10 }}>{footer}</View> : null}
          </Animated.View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
